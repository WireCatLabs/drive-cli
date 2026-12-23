import { readFileSync } from "node:fs"
import { CliError } from "@wirecat/cli-base"
import type { LocalDocument } from "@wirecat/cli-core/documents"

/**
 * A mirrored file's text, its byte-order mark included. Google's edits are written back into the file as UTF-8, so a
 * file in another encoding is refused before anything is sent.
 */
export const mirroredText = (file: LocalDocument): string => {
  const bytes = readFileSync(file.absolute)
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new CliError(
      "validation_error",
      "the file is not UTF-8 text, so it was not synced; save it as UTF-8 and sync again (in Excel: CSV UTF-8)",
    )
  }
}
