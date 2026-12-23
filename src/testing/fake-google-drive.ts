import { DOC, FOLDER } from "../model.js"

interface Entry {
  id: string
  name: string
  mimeType: string
  parents: string[]
  version: string
  modifiedTime: string
  createdTime: string
  text: string
}

interface Request {
  url: string | URL
  params?: Record<string, string>
}

const AT = "2026-10-01T00:00:00.000Z"
const PAGE = 2

/** Google's client throws a refusal with the response on it. */
const refusal = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { error: { errors: [{ reason: status === 404 ? "notFound" : "forbidden" }] } } },
  })

/** A synthetic Google Drive as the official client's `request`: folders, Docs and text files, and the change feed. */
export const fakeGoogleDrive = () => {
  const entries = new Map<string, Entry>()
  const denied = new Map<string, number>()
  const feed: { fileId: string; removed: boolean }[] = []

  const put = (id: string, parent: string, mimeType: string, text = "") => {
    const version = String(Number(entries.get(id)?.version ?? 0) + 1)
    entries.set(id, {
      id,
      name: `${id}.txt`,
      mimeType,
      parents: parent ? [parent] : [],
      version,
      modifiedTime: AT,
      createdTime: AT,
      text,
    })
    feed.push({ fileId: id, removed: false })
  }
  const shown = ({ text: _text, ...entry }: Entry) => ({ ...entry, capabilities: { canDownload: true } })
  const entryOf = (id: string) => {
    const status = denied.get(id)
    if (status) throw refusal(status)
    const entry = entries.get(id)
    if (!entry) throw refusal(404)
    return entry
  }

  const answer = ({ url, params = {} }: Request): unknown => {
    const { host, pathname } = new URL(url)
    const parts = pathname.split("/").map(decodeURIComponent)
    if (host === "docs.googleapis.com") {
      const { text } = entryOf(parts.at(-1) ?? "")
      const body = { content: [{ paragraph: { elements: [{ textRun: { content: text } }] } }] }
      return { tabs: [{ tabProperties: { tabId: "t1", title: "Main" }, documentTab: { body } }] }
    }
    if (pathname.endsWith("/about")) return { user: { permissionId: "synthetic-principal" } }
    if (pathname.endsWith("/changes/startPageToken")) return { startPageToken: String(feed.length) }
    if (pathname.endsWith("/changes")) {
      const changes = feed.slice(Number(params.pageToken)).map((change) => {
        const entry = entries.get(change.fileId)
        return { ...change, ...(entry ? { file: shown(entry) } : {}) }
      })
      return { changes, newStartPageToken: String(feed.length) }
    }
    if (pathname.endsWith("/files")) {
      const parent = /^'(.+)' in parents$/.exec(params.q ?? "")?.[1]
      if (!parent) throw new Error(`the fake has no search for ${params.q}`)
      const files = [...entries.values()].filter((entry) => entry.parents.includes(parent)).map(shown)
      const from = Number(params.pageToken ?? 0)
      return {
        files: files.slice(from, from + PAGE),
        ...(from + PAGE < files.length ? { nextPageToken: String(from + PAGE) } : {}),
      }
    }
    if (pathname.endsWith("/export")) return entryOf(parts.at(-2) ?? "").text
    const entry = entryOf(parts.at(-1) ?? "")
    return params.alt === "media" ? entry.text : shown(entry)
  }

  const request = async (options: Request & { responseType?: string }) => {
    const data = answer(options)
    return {
      data: options.responseType === "arraybuffer" ? new TextEncoder().encode(String(data)).buffer : data,
      status: 200,
      headers: {},
      config: options,
    }
  }

  put("root", "", FOLDER)
  put("plan", "root", DOC, "quarterly budget for the test team")
  put("notes", "root", "text/plain", "notes from the planning review")
  put("deep", "root", FOLDER)
  put("review", "deep", "text/plain", "a review of the plan")
  return {
    request,
    put,
    remove: (id: string) => {
      entries.delete(id)
      feed.push({ fileId: id, removed: true })
    },
    deny: (id: string, status: number) => denied.set(id, status),
  }
}
