import { documentSourceContract } from "@wirecat/cli-core/testing"
import { OAuth2Client } from "google-auth-library"
import { describe, it } from "vitest"
import { googleSource } from "./google.js"
import { DOC, type FileMetadata, FOLDER } from "./model.js"
import { sync } from "./sync.js"
import { fakeGoogleDrive } from "./testing/fake-google-drive.js"
import { fixture } from "./testing.js"

const sourceOf = (google: ReturnType<typeof fakeGoogleDrive>) => {
  const auth = new OAuth2Client("fixture-client")
  Object.defineProperty(auth, "request", { value: google.request })
  return googleSource(auth)
}

describe("documentSourceContract over the Google client and drive's own sync", () => {
  for (const one of documentSourceContract<FileMetadata>(() => {
    const google = fakeGoogleDrive()
    const { env, index, stored } = fixture()
    return {
      source: sourceOf(google),
      root: "root",
      isFolder: (file) => file.mime === FOLDER,
      missing: "nobody",
      change: async () => google.put("added", "root", DOC, "a new budget"),
      remove: async () => {
        google.remove("notes")
        return "notes"
      },
      addNested: async () => {
        google.put("nested", "deep", "text/plain", "deep in the tree")
        return { file: "nested", folder: "deep" }
      },
      faults: {
        deny: (status) => {
          google.deny("notes", status)
          return "notes"
        },
        sameToken: () => sourceOf(google),
        sync: async ({ wrap, signal, budget, deadline, now }) => {
          const run = { ...(budget ? { budget } : {}), ...(deadline ? { deadline } : {}), ...(now ? { now } : {}) }
          const source = wrap(sourceOf(google)) as ReturnType<typeof sourceOf>
          const result = await sync(source, index, env, "default", 1_000, signal, false, run)
          return { result, saved: [...stored.keys()] }
        },
      },
    }
  }))
    it(one.name, () => one.run())
})
