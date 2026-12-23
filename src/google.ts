import { docs } from "@googleapis/docs"
import { drive, type drive_v3 } from "@googleapis/drive"
import { CliError } from "@wirecat/cli-base"
import { attachmentMaxBytes, type Engine, extractText, MAX_TEXT_CHARS, sizeText } from "@wirecat/cli-core/documents"
import type { OAuth2Client } from "google-auth-library"
import { documentTabs } from "./documents.js"
import { googleError } from "./errors.js"
import { DOC, type FileMetadata, type GoogleSource, type GoogleUser, SHEET, type TabText } from "./model.js"
import { MAX_ENTRIES, plainText, supported, tooManyEntries, XLSX } from "./supported.js"

export { MAX_ENTRIES, supported, tooManyEntries } from "./supported.js"

const FIELDS = "*"
export const userOf = (user: drive_v3.Schema$User): GoogleUser => ({
  ...(user.permissionId ? { id: user.permissionId } : {}),
  ...(user.emailAddress ? { email: user.emailAddress } : {}),
  ...(user.displayName ? { name: user.displayName } : {}),
})
const MAX_PAGES = 1000
export const metadataOf = (file: drive_v3.Schema$File): FileMetadata => {
  if (!file.id || !file.mimeType || file.name === undefined || file.name === null)
    throw new CliError("invalid_response", "Google returned incomplete file metadata")
  return {
    providerMetadata: file,
    id: file.id,
    name: file.name,
    mime: file.mimeType,
    parents: file.parents ?? [],
    url: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`,
    trashed: file.trashed ?? false,
    canDownload: file.capabilities?.canDownload !== false,
    ...(file.size ? { size: Number(file.size) } : {}),
    ...(file.version ? { version: file.version } : {}),
    ...(file.modifiedTime ? { modifiedAt: file.modifiedTime } : {}),
    ...(file.createdTime ? { createdAt: file.createdTime } : {}),
    ...(file.description ? { description: file.description } : {}),
    ...(file.driveId ? { driveId: file.driveId } : {}),
    ...(file.owners ? { owners: file.owners.map(userOf) } : {}),
    ...(file.lastModifyingUser ? { lastModifiedBy: userOf(file.lastModifyingUser) } : {}),
  }
}

const ENGINE_LABEL: Record<Engine, string> = {
  unpdf: "PDF",
  "word-extractor": "Word (.doc)",
  "@napi-rs/canvas": "scanned PDF",
  "defuddle/node": "web page",
  linkedom: "HTML",
}

const sheetTabs = (text: string): TabText[] =>
  text
    .split(/^# (.*)$/m)
    .slice(1)
    .flatMap((part, index, parts) =>
      index % 2 ? [] : [{ id: part, title: part, text: (parts[index + 1] ?? "").trim() }],
    )

export const readFile = async (bytes: Uint8Array, file: FileMetadata, mime: string): Promise<string> => {
  const read = await extractText(
    bytes,
    { kind: "document", name: file.name, mime, path: file.name },
    (name) => import(name),
  )
  // A truncated read is caught by the caller's length limit, which names the setting to raise.
  if (read.status === "extracted") return read.text
  if (read.status === "needs-agent")
    throw new CliError(
      "validation_error",
      "file has no text layer (a scan or images only); a sync reads it with OCR unless read_scans is off",
      { reason: "document.needs-ocr" },
    )
  const reason =
    read.status === "engine-missing"
      ? `${ENGINE_LABEL[read.engine]} files need the package ${read.engine} installed next to drive; then run drive <profile> sync --rescan`
      : read.status === "unreadable"
        ? mime.startsWith("text/")
          ? "the encoding of this text could not be recognised; save it as UTF-8"
          : "file could not be read as text; it may be damaged or protected"
        : read.status === "unsupported"
          ? "file contents do not match its type"
          : `file is too large for the document readers (over ${sizeText(attachmentMaxBytes())}, or over ${MAX_TEXT_CHARS} characters of text)`
  throw new CliError("validation_error", reason)
}

export const googleSource = (auth: OAuth2Client): GoogleSource => {
  const api = drive({ version: "v3", auth })
  const documents = docs({ version: "v1", auth })
  const safe = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (error) {
      throw googleError(error)
    }
  }
  // The default `user` corpus: files the account created, opened or had shared with it directly, per Google's docs.
  const listed = (q: string, what: string, fix: string) =>
    safe(async () => {
      const files: FileMetadata[] = []
      const seen = new Set<string>()
      let pageToken: string | undefined
      for (let page = 0; page < MAX_PAGES; page++) {
        const { data } = await api.files.list(
          {
            q,
            fields: `nextPageToken,incompleteSearch,files(${FIELDS})`,
            pageSize: 1000,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
            ...(pageToken ? { pageToken } : {}),
          },
          { timeout: 30000 },
        )
        if (data.incompleteSearch)
          throw new CliError("provider_error", `Google ${what} was incomplete; sync state was preserved`)
        for (const file of data.files ?? []) files.push(metadataOf(file))
        if (files.length > MAX_ENTRIES) throw tooManyEntries(what, fix)
        if (!data.nextPageToken) return files
        if (seen.has(data.nextPageToken)) throw new CliError("invalid_response", "Google repeated a folder page token")
        seen.add(data.nextPageToken)
        pageToken = data.nextPageToken
      }
      throw new CliError("provider_error", `${what} pagination exceeded its bound; sync state was preserved`)
    })
  const metadata = (id: string) =>
    safe(async () =>
      metadataOf(
        (await api.files.get({ fileId: id, fields: FIELDS, supportsAllDrives: true }, { timeout: 30000 })).data,
      ),
    )
  return {
    metadata,
    identity: () =>
      safe(async () => {
        const id = (await api.about.get({ fields: "user(permissionId)" }, { timeout: 30000 })).data.user?.permissionId
        if (!id) throw new CliError("invalid_response", "Google did not identify the signed-in account")
        return id
      }),
    children: (id) =>
      // Trashed rows too: a full walk removes one as deleted, while a file it does not find keeps its text.
      listed(`'${id}' in parents`, "folder listing", "choose smaller folders with `folders remove` and `folders add`"),
    search: (q) => listed(q, "transcript search", "set more specific `transcript_words`"),
    startToken: () =>
      safe(async () => {
        const token = (await api.changes.getStartPageToken({ supportsAllDrives: true }, { timeout: 30000 })).data
          .startPageToken
        if (!token) throw new CliError("invalid_response", "Google returned no change-feed token")
        return token
      }),
    changes: (token) =>
      safe(async () => {
        const items: Awaited<ReturnType<GoogleSource["changes"]>>["items"] = []
        const seen = new Set<string>()
        let pageToken = token
        for (let page = 0; page < MAX_PAGES; page++) {
          if (seen.has(pageToken)) throw new CliError("invalid_response", "Google repeated a change-feed page token")
          seen.add(pageToken)
          const { data } = await api.changes.list(
            {
              pageToken,
              pageSize: 1000,
              includeRemoved: true,
              includeCorpusRemovals: true,
              supportsAllDrives: true,
              includeItemsFromAllDrives: true,
              fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FIELDS}))`,
            },
            { timeout: 30000 },
          )
          for (const change of data.changes ?? []) {
            if (!change.fileId) continue
            items.push({
              id: change.fileId,
              removed: change.removed ?? false,
              ...(change.file ? { file: metadataOf(change.file) } : {}),
            })
          }
          if (items.length > MAX_ENTRIES)
            throw new CliError(
              "provider_error",
              `Google lists more than ${MAX_ENTRIES} changes since the last sync, the most one sync reads; ` +
                `run \`sync --rescan\` once to read the chosen folders instead, then plain \`sync\` until it is complete`,
              { reason: "listing.too-large" },
            )
          if (data.nextPageToken) {
            pageToken = data.nextPageToken
            continue
          }
          if (!data.newStartPageToken)
            throw new CliError("invalid_response", "Google returned no final change-feed token")
          return { items, cursor: data.newStartPageToken }
        }
        throw new CliError("provider_error", "change-feed pagination exceeded its bound; sync state was preserved")
      }),
    bytes: (id) =>
      safe(async () => {
        const data = (
          await api.files.get(
            { fileId: id, alt: "media", supportsAllDrives: true },
            { responseType: "arraybuffer", timeout: 120000 },
          )
        ).data as unknown as ArrayBuffer
        return new Uint8Array(data)
      }),
    content: (id, maxChars = MAX_TEXT_CHARS) =>
      safe(async () => {
        const before = await metadata(id)
        if (!before.canDownload) throw new CliError("permission_error", "downloads are restricted for this source")
        if (!supported(before))
          throw new CliError("validation_error", "this source type is not supported for text ingestion")
        const max = attachmentMaxBytes()
        if ((before.size ?? 0) > max)
          throw new CliError(
            "validation_error",
            `file is larger than ${sizeText(max)}; it was not downloaded. Configure MESSAGING_ATTACHMENT_MAX_MIB`,
          )
        let markdown: string
        let text: string
        let tabs: TabText[] = []
        let raw: unknown
        if (before.mime === DOC) {
          raw = (
            await documents.documents.get(
              { documentId: id, includeTabsContent: true, suggestionsViewMode: "PREVIEW_WITHOUT_SUGGESTIONS" },
              { timeout: 30000 },
            )
          ).data
          tabs = documentTabs(raw as import("@googleapis/docs").docs_v1.Schema$Document)
          if (tabs.length === 0) throw new CliError("invalid_response", "Google returned no document tabs")
          const exported = (
            await api.files.export({ fileId: id, mimeType: "text/markdown" }, { responseType: "text", timeout: 30000 })
          ).data
          if (typeof exported !== "string")
            throw new CliError("invalid_response", "Google returned a non-text Markdown export")
          markdown = exported
          // Search covers all tabs independently of the native export's tab-flattening behaviour.
          text = tabs.map((tab) => `${tab.title ? `# ${tab.title}\n\n` : ""}${tab.text}`).join("\n\n")
        } else {
          const mime = before.mime === SHEET ? XLSX : before.mime
          const bytes = (before.mime === SHEET
            ? await api.files.export({ fileId: id, mimeType: XLSX }, { responseType: "arraybuffer", timeout: 120000 })
            : await api.files.get(
                { fileId: id, alt: "media", supportsAllDrives: true },
                { responseType: "arraybuffer", timeout: 120000 },
              )
          ).data as unknown as ArrayBuffer
          // Read as it is, whatever document its name or type says it is.
          const plain = before.mime !== SHEET && plainText(before)
          text = plain
            ? await readFile(new Uint8Array(bytes), { ...before, name: "plain.txt" }, "text/plain")
            : await readFile(new Uint8Array(bytes), before, mime)
          if (mime === XLSX) {
            tabs = sheetTabs(text)
          }
          markdown = text
        }
        if (Buffer.byteLength(markdown) > max)
          throw new CliError("validation_error", `document text is over ${sizeText(max)}; it was not imported`)
        // >= so text the reader cut off at exactly its cap is never stored as complete.
        if (text.length >= maxChars)
          throw new CliError(
            "validation_error",
            maxChars >= MAX_TEXT_CHARS
              ? `text reaches ${MAX_TEXT_CHARS} characters, the most the document readers return; it was not imported`
              : `text reaches the ${maxChars}-character limit; raise it with drive <profile> config set max_text_chars <n>`,
            { reason: "document.too-long", text_limit: maxChars },
          )
        const after = await metadata(id)
        if (after.version !== before.version || after.modifiedAt !== before.modifiedAt)
          throw new CliError("provider_error", "document changed during export; retry sync", {
            reason: "source.changed",
            retryable: true,
          })
        const result = { metadata: after, markdown, text: text.replace(/\r\n?/g, "\n"), tabs, ...(raw ? { raw } : {}) }
        if (Buffer.byteLength(JSON.stringify(result)) > max)
          throw new CliError("validation_error", `document snapshot is over ${sizeText(max)}; it was not imported`)
        return result
      }),
  }
}
