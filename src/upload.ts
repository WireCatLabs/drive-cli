import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { open } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { CliError, wallClock } from "@wirecat/cli-base"
import { parseRetryAfter } from "@wirecat/cli-base/http"
import { googleError } from "./errors.js"

/** Google's resumable upload: https://developers.google.com/workspace/drive/api/guides/manage-uploads */
const START = "https://www.googleapis.com/upload/drive/v3/files"
const FIELDS = "id,name,size,md5Checksum,mimeType,parents"
const QUANTUM = 256 * 1024
export const CHUNK_BYTES = 32 * QUANTUM

export interface UploadResponse {
  status: number
  header(name: string): string | undefined
  data: unknown
}
export type UploadRequest = (request: {
  url: string
  method: "POST" | "PUT" | "PATCH"
  headers: Record<string, string>
  body?: Buffer | string
}) => Promise<UploadResponse>

export interface UploadInput {
  path: string
  name?: string
  parent?: string
  mime?: string
  /** An existing file whose content the upload replaces; its name, folder and id stay. */
  fileId?: string
  /** Where the session URI waits between runs, so an interrupted upload continues instead of starting again. */
  stateDir: string
  request: UploadRequest
  chunkBytes?: number
  retries?: number
  sleep?: (ms: number) => Promise<void>
}
export interface UploadedFile {
  id: string
  name: string
  size: number
  md5: string
  parents: string[]
  mime_type: string
  resumed: boolean
}

interface Checkpoint {
  session_uri: string
  path: string
  size: number
  modified_ms: number
  saved_at: string
}

const md5Of = (path: string): Promise<string> =>
  new Promise((done, fail) => {
    const hash = createHash("md5")
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", fail)
      .on("end", () => done(hash.digest("hex")))
  })

/** The next byte Google wants: `Range: bytes=0-42` means 0..42 arrived; no Range means nothing did. */
const nextByte = (response: UploadResponse): number => {
  const range = /bytes=0-(\d+)/.exec(response.header("range") ?? "")
  return range ? Number(range[1]) + 1 : 0
}

/** Google keeps a session for a week, then answers 404 or 410. */
const SESSION_MS = 7 * 24 * 60 * 60 * 1000
const MAX_WAIT_MS = 120_000
const expired = (response: UploadResponse | undefined) => response?.status === 404 || response?.status === 410
const done = (status: number) => status === 200 || status === 201

export const uploadFile = async (input: UploadInput): Promise<UploadedFile> => {
  const path = resolve(input.path)
  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(path)
  } catch {
    throw new CliError("validation_error", "the file to upload could not be read", { reason: "file.unreadable" })
  }
  if (!stat.isFile())
    throw new CliError("validation_error", "upload takes one file, not a folder", { reason: "file.not-a-file" })
  const size = stat.size
  const name = input.name ?? basename(path)
  const replacing = input.fileId
  const chunk = input.chunkBytes ?? CHUNK_BYTES
  if (chunk % QUANTUM !== 0) throw new CliError("validation_error", "a chunk must be a multiple of 256 KiB")
  const sleep = input.sleep ?? ((ms: number) => new Promise((wake) => setTimeout(wake, ms)))
  const key = createHash("sha256")
    .update(JSON.stringify([path, size, stat.mtimeMs, name, input.parent ?? "", ...(replacing ? [replacing] : [])]))
    .digest("hex")
    .slice(0, 24)
  const checkpointPath = join(input.stateDir, "uploads", `${key}.json`)
  const readCheckpoint = (): Checkpoint | undefined => {
    try {
      return JSON.parse(readFileSync(checkpointPath, "utf8")) as Checkpoint
    } catch {
      return undefined
    }
  }
  const saveCheckpoint = (sessionUri: string) => {
    mkdirSync(join(input.stateDir, "uploads"), { recursive: true, mode: 0o700 })
    const checkpoint: Checkpoint = {
      session_uri: sessionUri,
      path,
      size,
      modified_ms: stat.mtimeMs,
      saved_at: new Date().toISOString(),
    }
    writeFileSync(checkpointPath, JSON.stringify(checkpoint), { mode: 0o600 })
  }
  const clearCheckpoint = () => rmSync(checkpointPath, { force: true })

  const start = async (): Promise<string> => {
    const metadata = JSON.stringify(replacing ? {} : { name, ...(input.parent ? { parents: [input.parent] } : {}) })
    const response = await input.request({
      url: `${START}${replacing ? `/${replacing}` : ""}?uploadType=resumable&supportsAllDrives=true&fields=${FIELDS}`,
      method: replacing ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": input.mime ?? "application/octet-stream",
        "X-Upload-Content-Length": String(size),
      },
      body: metadata,
    })
    const location = response.header("location")
    if (!done(response.status) || !location)
      throw new CliError("provider_error", `Google refused to start the upload (HTTP ${response.status})`, {
        reason: "upload.start-refused",
      })
    saveCheckpoint(location)
    return location
  }
  let failures = 0
  /** Waits before the next try after no answer, a 5xx or a rate limit; anything else, or one failure too many, ends the run. */
  const pause = async (response: UploadResponse | undefined) => {
    const refusal = response && response.status < 500 ? googleError({ status: response.status, response }) : undefined
    if (refusal?.code === "authentication_error") throw refusal
    if (refusal && refusal.code !== "rate_limited")
      throw new CliError("provider_error", `Google refused part of the upload (HTTP ${response?.status})`, {
        reason: "upload.refused",
      })
    const asked = parseRetryAfter(response?.header("retry-after"), wallClock) ?? 0
    failures++
    if (failures > (input.retries ?? 5) || asked > MAX_WAIT_MS)
      throw new CliError(
        refusal ? "rate_limited" : "provider_error",
        "the upload kept failing; run it again to continue where it stopped",
        { reason: "upload.interrupted", retryable: true, ...(asked ? { retry_after_ms: asked } : {}) },
      )
    await sleep(Math.max(Math.min(1000 * 2 ** failures, 30000), asked))
  }
  /**
   * An empty PUT asks how much of the file Google already holds. No answer to it says nothing about the session:
   * starting over then would send the file twice, and create it twice when only the last answer was lost.
   */
  const status = async (url: string): Promise<UploadResponse> => {
    for (;;) {
      const answer = await input
        .request({ url, method: "PUT", headers: { "Content-Range": `bytes */${size}` } })
        .catch(() => {
          // No answer is a failed try: `pause` counts it, and ends the upload after too many.
          return undefined
        })
      if (answer && (done(answer.status) || answer.status === 308 || expired(answer))) return answer
      await pause(answer)
    }
  }

  let session = ""
  let offset = 0
  let resumed = false
  let finished: UploadResponse | undefined
  const saved = readCheckpoint()
  const answer =
    saved && Date.now() - Date.parse(saved.saved_at) < SESSION_MS ? await status(saved.session_uri) : undefined
  if (saved && answer && !expired(answer)) {
    session = saved.session_uri
    resumed = true
    if (done(answer.status)) finished = answer
    else offset = nextByte(answer)
  } else {
    clearCheckpoint()
    session = await start()
  }

  const handle = await open(path, "r")
  try {
    while (!finished) {
      const end = Math.min(offset + chunk, size)
      const body = Buffer.alloc(end - offset)
      if (body.length) await handle.read(body, 0, body.length, offset)
      const range = size === 0 ? `bytes */0` : `bytes ${offset}-${end - 1}/${size}`
      const headers = { "Content-Length": String(body.length), "Content-Range": range }
      let response = await input.request({ url: session, method: "PUT", headers, body }).catch(() => {
        // No answer is a failed try: `pause` counts it, and Google is asked what it holds before the next one.
        return undefined
      })
      if (response?.status === 308) failures = 0
      else if (!response || (!done(response.status) && !expired(response))) {
        // Google may hold more than was confirmed, so ask before sending again.
        await pause(response)
        response = await status(session)
      }
      if (expired(response)) {
        clearCheckpoint()
        throw new CliError("provider_error", "Google expired the upload session; run the upload again to start over", {
          reason: "upload.session-expired",
          retryable: true,
        })
      }
      if (done(response.status)) finished = response
      else offset = nextByte(response)
    }
  } finally {
    await handle.close()
  }
  clearCheckpoint()
  const file = finished.data as {
    id?: string
    name?: string
    size?: string
    md5Checksum?: string
    mimeType?: string
    parents?: string[]
  }
  const local = await md5Of(path)
  if (file.md5Checksum && file.md5Checksum !== local)
    throw new CliError(
      "provider_error",
      `uploaded file ${file.id} differs from the local file (MD5); upload it again`,
      {
        reason: "upload.checksum-mismatch",
        file_id: file.id,
      },
    )
  return {
    id: String(file.id),
    name: file.name ?? name,
    size: Number(file.size ?? size),
    md5: file.md5Checksum ?? local,
    parents: file.parents ?? [],
    mime_type: file.mimeType ?? input.mime ?? "application/octet-stream",
    resumed,
  }
}
