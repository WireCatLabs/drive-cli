import { CliError } from "@wirecat/cli-base"
import type { LinkInput, MessageStore, PersonRecord } from "@wirecat/cli-core"
import {
  factItem,
  memoryItem,
  type DocumentKnowledge as SharedDocumentKnowledge,
  documentKnowledge as sharedKnowledge,
} from "@wirecat/cli-core/documents"
import type { FileMetadata, GoogleUser } from "./model.js"
export interface DocumentKnowledge extends SharedDocumentKnowledge {
  context(principal: string, ref: string): Promise<unknown>
  people(principal: string, ref: string, filter?: { remote_id?: string; role?: string }): Promise<unknown>
  linkPerson(principal: string, ref: string, googleId: string, personRef: string): Promise<PersonRecord>
}
export const googleUserId = (user: GoogleUser): string | undefined =>
  user.id || (user.email ? `email:${user.email.trim().toLowerCase()}` : undefined)

export const documentKnowledge = (
  store: MessageStore,
  folder: (principal: string) => Promise<string | undefined>,
): DocumentKnowledge => {
  const shared = sharedKnowledge(store, folder)
  const document = shared.document
  const port: DocumentKnowledge = {
    ...shared,
    context: async (principal, ref) => {
      const note = await document(principal, ref)
      return {
        document: note,
        tags: await store.notes.noteTags(ref),
        links: await store.notes.links({ from: ref }),
        notes: await store.notes.notes({ source: "internal", about: ref, limit: 100 }),
        memories: (await store.memories.list({ subject: ref, limit: 100 })).items.map(memoryItem),
        facts: (await store.facts.list({ subject: ref, limit: 100 })).items.map(factItem),
        people: await port.people(principal, ref),
      }
    },
    people: async (principal, ref, filter = {}) => {
      const note = await document(principal, ref)
      const metadata = note.frontMatter as { owners?: GoogleUser[]; lastModifiedBy?: GoogleUser }
      const contributors = [
        ...(metadata.owners ?? []).map((user) => ({ ...user, role: "owner" })),
        ...(metadata.lastModifiedBy ? [{ ...metadata.lastModifiedBy, role: "last-editor" }] : []),
      ].filter(
        (user) =>
          (filter.role === undefined || user.role === filter.role) &&
          (filter.remote_id === undefined || googleUserId(user) === filter.remote_id),
      )
      return {
        items: await Promise.all(
          contributors.map(async (user) => {
            const id = googleUserId(user)
            const person = id ? await store.people.personOf({ provider: "google-drive", id }) : undefined
            return {
              ...user,
              remote_id: id ?? null,
              provider: "google-drive",
              person: person ? { ref: `person:${person.uid}`, ...person } : null,
            }
          }),
        ),
        coverage: "owners and last editor supplied by Google; not a complete list of historical editors",
      }
    },
    linkPerson: async (principal, ref, googleId, personRef) => {
      const note = await document(principal, ref)
      const metadata = note.frontMatter as { owners?: GoogleUser[]; lastModifiedBy?: GoogleUser }
      const users = [...(metadata.owners ?? []), ...(metadata.lastModifiedBy ? [metadata.lastModifiedBy] : [])]
      if (!users.some((user) => googleUserId(user) === googleId))
        throw new CliError("not_found", "Google identity was not observed on this document")
      if (!personRef.startsWith("person:")) throw new CliError("validation_error", "target must be a person reference")
      const person = await store.people.personByUid(personRef.slice(7))
      if (!person?.identities[0]) throw new CliError("not_found", "target person has no known identity")
      const linked = await store.people.linkIdentities(
        person.identities[0],
        { provider: "google-drive", id: googleId },
        {
          method: "manual",
          by: "drive",
        },
      )
      // Identity decisions leave already-imported file links pointing at the former person.
      // Refresh observed Google roles without touching the owner's relationships or names.
      for (const sourceFolder of await store.notes.documentsAccounts()) {
        if (sourceFolder.account?.provider !== "google-drive") continue
        const principal = sourceFolder.account.account
        for (let offset = 0; offset <= 10000; offset += 500) {
          const page = await store.notes.notes({ folderId: sourceFolder.id, source: "file", limit: 500, offset })
          for (const source of page.items) {
            const data = source.frontMatter as {
              source?: string
              fileId?: string
              owners?: GoogleUser[]
              lastModifiedBy?: GoogleUser | null
              sourceVersion?: string
              modifiedAt?: string
            }
            if (data?.source !== "google-drive" || !data.fileId) continue
            const named = [...(data.owners ?? []), ...(data.lastModifiedBy ? [data.lastModifiedBy] : [])]
            if (!named.some((user) => googleUserId(user) === googleId)) continue
            await saveContributors(
              store,
              principal,
              {
                id: data.fileId,
                owners: data.owners,
                ...(data.lastModifiedBy ? { lastModifiedBy: data.lastModifiedBy } : {}),
                version: data.sourceVersion,
                modifiedAt: data.modifiedAt,
              },
              source.id,
              false,
            )
          }
          if (!page.hasMore) break
          if (offset === 10000)
            throw new CliError("provider_error", "identity linked; document relationship refresh exceeded its bound")
        }
      }
      return linked
    },
  }
  return port
}

const ROLE_WORDS = { owner: "owner", "last-editor": "last editor" } as const

/** Shown as the link's reason, so words, never the raw Drive record. */
const evidenceOf = (role: keyof typeof ROLE_WORDS, metadata: Pick<FileMetadata, "version" | "modifiedAt">) =>
  [
    `Google Drive lists this person as the document's ${ROLE_WORDS[role]}`,
    metadata.version && `version ${metadata.version}`,
    metadata.modifiedAt && `changed ${metadata.modifiedAt.slice(0, 10)}`,
  ]
    .filter(Boolean)
    .join(", ")

const identifiedAs = (users: readonly GoogleUser[], role: keyof typeof ROLE_WORDS) =>
  users.flatMap((user) => {
    const id = googleUserId(user)
    return id ? [{ id, user, role }] : []
  })

/**
 * The owner's ruling (#352): the last editor of a file with an owner is not worth a link. A file on a shared drive has
 * no owner, and an owner with neither an id nor an email is no one to link, so for a file with no owner it can link,
 * the last editor is the one person Drive names, and only there it is linked.
 */
export const saveContributors = async (
  store: MessageStore,
  principal: string,
  metadata: Pick<FileMetadata, "id" | "owners" | "lastModifiedBy" | "version" | "modifiedAt">,
  documentId: string,
  register = true,
) => {
  const key = { provider: "google-drive", account: principal }
  const owners = identifiedAs(metadata.owners ?? [], "owner")
  const identified =
    owners.length > 0 || !metadata.lastModifiedBy ? owners : identifiedAs([metadata.lastModifiedBy], "last-editor")
  if (register && identified.length) {
    await store.accounts.saveAccount(key, { name: "Google Drive" })
    await store.people.savePeople(
      key,
      identified.map(({ id, user }) => ({ id, name: user.name ?? user.email ?? null, email: user.email ?? null })),
    )
  }
  const links: Omit<LinkInput, "from" | "origin">[] = []
  for (const { id, role } of identified) {
    const person = await store.people.personOf({ provider: "google-drive", id })
    if (person)
      links.push({
        kind: "related-to",
        to: `person:${person.uid}`,
        role,
        evidence: evidenceOf(role, metadata),
        provenance: "google-drive:files.get",
        // Google's word, not the owner's: the store files it as the account's report, never in his memory or review.
        confirmed: false,
      })
  }
  await store.notes.replaceFileLinks(documentId, links)
}
