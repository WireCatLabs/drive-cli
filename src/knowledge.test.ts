import { IMPORTED_DOCUMENT_QUERY, listQuery, openStore, proposalRegistry } from "@wirecat/cli-core"
import { describe, expect, it } from "vitest"
import { openIndex } from "./store.js"
import { content, file, fixture } from "./testing.js"

const setup = async () => {
  const f = fixture()
  const index = await openIndex(f.env)
  if (!index.knowledge) throw new Error("missing shared knowledge")
  const principal = "synthetic-principal"
  const metadata = {
    ...file("doc-a"),
    owners: [
      { id: "owner-user", name: "Owner Sample" },
      { email: "Editor@EXAMPLE.invalid", name: "Editor Sample" },
    ],
    lastModifiedBy: { email: "last@example.invalid", name: "Last Editor" },
  }
  const ref = await index.save(principal, content(metadata), "hash-one")
  return { ...f, index, k: index.knowledge, ref, principal, metadata }
}
describe("shared document knowledge", () => {
  it("preserves owner tags, notes and links on reimport and marks memories stale only on content changes", async () => {
    const f = await setup()
    try {
      expect(await f.k.tags(f.principal, f.ref, "add", ["budget", "review"])).toEqual(["budget", "review"])
      const note = await f.k.addNote(f.principal, f.ref, "Check the budget", "Review")
      const link = await f.k.addLink(f.principal, f.ref, { to: note.ref, kind: "related-to", by: "owner" })
      const memory = await f.k.addMemory(f.principal, f.ref, {
        author: "owner",
        body: "Budget decision",
        scope: "work",
        kind: "summary",
      })
      expect(memory).toMatchObject({ subject: f.ref, evidence: [f.ref], status: "proposed", scope: "work" })
      await f.k.memory(f.principal, f.ref, memory.ref, "confirm", "owner")
      await f.index.save(f.principal, content({ ...f.metadata, name: "Renamed" }), "hash-one")
      expect((await f.k.memory(f.principal, f.ref, memory.ref)).status).toBe("confirmed")
      expect(await f.k.tags(f.principal, f.ref, "list")).toEqual(["budget", "review"])
      expect((await f.k.links(f.principal, f.ref)).some((item) => item.id === link.id)).toBe(true)
      expect(await f.k.tags(f.principal, f.ref, "list", [], { tag: "review" })).toEqual(["review"])
      expect(await f.k.links(f.principal, f.ref, { id: link.id })).toEqual([link])
      expect(await f.k.people(f.principal, f.ref, { role: "owner" })).toMatchObject({
        items: [
          { remote_id: "owner-user", role: "owner" },
          { remote_id: "email:editor@example.invalid", role: "owner" },
        ],
      })
      expect(await f.k.people(f.principal, f.ref, { remote_id: "missing" })).toMatchObject({ items: [] })
      expect((await f.k.note(f.principal, f.ref, note.ref)).title).toBe("Review")
      await f.index.save(f.principal, content(f.metadata, "Revised decision"), "hash-two")
      expect((await f.k.memory(f.principal, f.ref, memory.ref)).status).toBe("stale")
      await f.k.tags(f.principal, f.ref, "remove", ["review"])
      await f.k.removeLink(f.principal, f.ref, link.id, "owner")
      expect(await f.k.tags(f.principal, f.ref, "list")).toEqual(["budget"])
      await expect(f.k.removeLink(f.principal, f.ref, link.id, "owner")).rejects.toThrow("attached")
    } finally {
      await f.index.close()
    }
  })
  it("finds a document's memories that rank below 200 other documents' matches", async () => {
    const f = await setup()
    try {
      const other = await f.index.save(f.principal, content(file("doc-b")), "hash")
      const memory = { body: "Budget review", scope: "work", kind: "summary", author: "owner" } as const
      for (let index = 0; index < 200; index += 1) await f.k.addMemory(f.principal, other, memory)
      const mine = await f.k.addMemory(f.principal, f.ref, memory)
      expect(await f.k.searchMemories(f.principal, f.ref, "budget")).toEqual({
        items: [expect.objectContaining({ ref: mine.ref })],
        hasMore: false,
      })
    } finally {
      await f.index.close()
    }
  })
  it("scopes documents, notes and memories to their source and guards stale note edits", async () => {
    const f = await setup()
    try {
      const other = await f.index.save(f.principal, content(file("doc-b")), "hash")
      const note = await f.k.addNote(f.principal, f.ref, "Memo about budget")
      const edited = await f.k.editNote(f.principal, f.ref, note.ref, "Updated memo", note.revision)
      expect(edited.revision).toBeGreaterThan(note.revision)
      await expect(f.k.editNote(f.principal, f.ref, note.ref, "Stale edit", note.revision)).rejects.toThrow()
      await expect(f.k.note(f.principal, other, note.ref)).rejects.toThrow("attached")
      await expect(f.k.tags("other-account", f.ref, "list")).rejects.toThrow("account")
      const memory = await f.k.addMemory(f.principal, f.ref, {
        author: "owner",
        body: "Updated budget",
        kind: "summary",
        scope: "personal",
      })
      await expect(f.k.memory(f.principal, other, memory.ref)).rejects.toThrow("attached")
      await expect(
        f.k.addMemory(f.principal, other, {
          author: "owner",
          body: "Wrong source",
          kind: "summary",
          scope: "personal",
          supersedes: memory.ref,
        }),
      ).rejects.toThrow("attached")
      expect((await f.k.memories(f.principal, f.ref, { scope: "work" })).items).toEqual([])
      expect(await f.k.searchMemories(f.principal, f.ref, "budget", "personal")).toMatchObject({
        items: [{ ref: memory.ref }],
      })
      await f.k.memory(f.principal, f.ref, memory.ref, "stale", "owner")
      const replacement = await f.k.addMemory(f.principal, f.ref, {
        author: "owner",
        body: "Corrected budget",
        kind: "summary",
        scope: "personal",
        supersedes: memory.ref,
      })
      expect(replacement.supersedes).toBe(memory.ref)
      await f.k.memory(f.principal, f.ref, replacement.ref, "confirm", "owner")
      expect((await f.k.memory(f.principal, f.ref, memory.ref)).status).toBe("superseded")
      await f.k.removeNote(f.principal, f.ref, note.ref)
      await expect(f.k.note(f.principal, f.ref, note.ref)).rejects.toThrow("attached")
    } finally {
      await f.index.close()
    }
  })
  it("records observed contributors and permits explicit identity linking without matching by names", async () => {
    const f = await setup()
    const store = await openStore({ path: f.env.MESSAGING_STORE, env: f.env, command: "drive" })
    try {
      const key = { provider: "synthetic-messenger", account: "synthetic-account" }
      await store.accounts.saveAccount(key, { name: "Synthetic" })
      await store.people.savePeople(key, [{ id: "external-editor", name: "Editor Sample" }])
      const person = await store.people.personOf({ provider: key.provider, id: "external-editor" })
      if (!person) throw new Error("missing fixture person")
      const otherRef = await f.index.save("second-google-account", content({ ...f.metadata, id: "doc-b" }), "hash")
      const observed = (await f.k.people(f.principal, f.ref)) as {
        items: { remote_id: string; person: { uid: string } }[]
      }
      const editor = observed.items.find((item) => item.remote_id === "email:editor@example.invalid")
      expect(editor?.person.uid).not.toBe(person.uid)
      expect(
        (await f.k.linkPerson(f.principal, f.ref, "email:editor@example.invalid", `person:${person.uid}`)).uid,
      ).toBe(person.uid)
      const linked = async (principal: string) =>
        (
          await f.k.documents(principal, listQuery(`person:${person.uid}`, IMPORTED_DOCUMENT_QUERY, "documents list"), {
            limit: 10,
            offset: 0,
          })
        ).items.map((note) => note.ref)
      expect(await linked(f.principal)).toEqual([f.ref])
      expect(await linked("second-google-account")).toEqual([otherRef])
      await expect(f.k.linkPerson(f.principal, f.ref, "unknown-user", `person:${person.uid}`)).rejects.toThrow(
        "observed",
      )
      await expect(f.k.linkPerson(f.principal, f.ref, "owner-user", "note:1")).rejects.toThrow("person reference")
      await expect(f.k.linkPerson(f.principal, f.ref, "owner-user", "person:unknown")).rejects.toThrow("identity")
      const context = (await f.k.context(f.principal, f.ref)) as {
        links: { role: string; provenance: string; confirmed: boolean }[]
      }
      expect(context.links).toHaveLength(2)
      for (const link of context.links)
        expect(link).toMatchObject({ role: "owner", provenance: "google-drive:files.get", confirmed: false })
      const relations = await store.knowledge.listRelations({ about: f.ref, includeEnded: true })
      expect(relations.items.map(({ standing }) => standing)).toEqual(["reported", "reported"])
      const owner = await store.people.personOf({ provider: "google-drive", id: "owner-user" })
      const [ownerLink] = await store.notes.links({ from: f.ref, to: `person:${owner?.uid}`, role: "owner" })
      expect(ownerLink?.evidence).toMatch(/^Google Drive lists this person as the document's owner/)
    } finally {
      await store.close()
      await f.index.close()
    }
  })
  it("sends an owner and a last editor to no review, replaces an older build's links, and asks about a deduced memory", async () => {
    const f = await setup()
    const store = await openStore({ path: f.env.MESSAGING_STORE, env: f.env, command: "drive" })
    const registry = proposalRegistry(store)
    const waiting = async () => (await registry.list({ limit: 50, offset: 0 })).items
    try {
      expect(await waiting()).toEqual([])
      expect((await store.knowledge.listRelations({ standing: "proposed" })).items).toEqual([])
      expect(await store.notes.links({ from: f.ref, role: "last-editor" })).toEqual([])
      expect(await f.k.people(f.principal, f.ref, { role: "last-editor" })).toMatchObject({
        items: [{ email: "last@example.invalid", role: "last-editor" }],
      })

      const owner = await store.people.personOf({ provider: "google-drive", id: "owner-user" })
      await store.notes.replaceFileLinks(f.ref.slice("document:".length), [
        { kind: "related-to", to: `person:${owner?.uid}`, role: "last-editor", provenance: "older", confirmed: false },
      ])
      expect((await store.knowledge.listRelations({ standing: "proposed" })).items).toHaveLength(1)
      await f.index.save(f.principal, content(f.metadata), "hash-one")
      expect((await store.knowledge.listRelations({ standing: "proposed" })).items).toEqual([])
      expect(await store.notes.links({ from: f.ref, role: "last-editor" })).toEqual([])

      const memory = await f.k.addMemory(f.principal, f.ref, {
        author: { bot: "reader", model: "synthetic" },
        body: "The budget assumes the March launch holds",
        scope: "work",
        kind: "summary",
      })
      expect(await waiting()).toMatchObject([{ id: memory.ref, kind: "memory", status: "proposed" }])
    } finally {
      await store.close()
      await f.index.close()
    }
  })
  it("links a shared drive's file, which has no owner, to its last editor, also after a manual link", async () => {
    const f = await setup()
    const store = await openStore({ path: f.env.MESSAGING_STORE, env: f.env, command: "drive" })
    try {
      const shared = {
        ...file("doc-shared"),
        driveId: "shared-drive",
        owners: [],
        lastModifiedBy: { id: "shared-editor", name: "Shared Editor" },
      }
      const ref = await f.index.save(f.principal, content(shared), "hash-shared")
      const editor = await store.people.personOf({ provider: "google-drive", id: "shared-editor" })
      expect(editor).toBeDefined()
      const [link] = await store.notes.links({ from: ref, role: "last-editor" })
      expect(link).toMatchObject({
        to: `person:${editor?.uid}`,
        provenance: "google-drive:files.get",
        confirmed: false,
      })
      expect(link?.evidence).toMatch(/^Google Drive lists this person as the document's last editor/)
      const relations = await store.knowledge.listRelations({ about: ref, includeEnded: true })
      expect(relations.items.map(({ standing }) => standing)).toEqual(["reported"])
      const byPerson = async (uid: string | undefined) =>
        (
          await f.k.documents(f.principal, listQuery(`person:${uid}`, IMPORTED_DOCUMENT_QUERY, "documents list"), {
            limit: 10,
            offset: 0,
          })
        ).items.map((note) => note.ref)
      expect(await byPerson(editor?.uid)).toEqual([ref])

      const key = { provider: "synthetic-messenger", account: "synthetic-account" }
      await store.accounts.saveAccount(key, { name: "Synthetic" })
      await store.people.savePeople(key, [{ id: "known-colleague", name: "Known Colleague" }])
      const colleague = await store.people.personOf({ provider: key.provider, id: "known-colleague" })
      await f.k.linkPerson(f.principal, ref, "shared-editor", `person:${colleague?.uid}`)
      const relinked = await store.notes.links({ from: ref, role: "last-editor" })
      expect(relinked.map((one) => one.to)).toEqual([`person:${colleague?.uid}`])
      expect(await byPerson(colleague?.uid)).toEqual([ref])
    } finally {
      await store.close()
      await f.index.close()
    }
  })
  it("makes an owner the same person as the mail contact of their exact address", async () => {
    const f = await setup()
    const store = await openStore({ path: f.env.MESSAGING_STORE, env: f.env, command: "drive" })
    try {
      const editor = await store.people.personOf({ provider: "google-drive", id: "email:editor@example.invalid" })
      const mail = await store.people.personOf({ provider: "email", id: "editor@example.invalid" })
      expect(mail?.uid).toBe(editor?.uid)
      const owner = await store.people.personOf({ provider: "google-drive", id: "owner-user" })
      expect(owner?.identities.map((one) => one.provider)).toEqual(["google-drive"])
    } finally {
      await store.close()
      await f.index.close()
    }
  })

  it("stales source-backed memories on scope removal and refuses removed documents", async () => {
    const f = await setup()
    const store = await openStore({ path: f.env.MESSAGING_STORE, env: f.env, command: "drive" })
    try {
      const memory = await f.k.addMemory(f.principal, f.ref, {
        author: "owner",
        body: "Source summary",
        kind: "summary",
        scope: "work",
      })
      await f.index.remove(f.principal, "doc-a")
      expect((await store.memories.get(memory.ref)).status).toBe("stale")
      await expect(f.k.context(f.principal, f.ref)).rejects.toThrow("account")
    } finally {
      await store.close()
      await f.index.close()
    }
  })
  it("keeps facts on their document: the owner's accepted at once, an extraction's proposed", async () => {
    const f = await setup()
    try {
      const owned = await f.k.addFact(f.principal, f.ref, {
        by: "owner",
        statement: "The budget was approved",
        type: "decision",
      })
      expect(owned).toMatchObject({ type: "decision", status: "accepted", subject: f.ref, evidence: [f.ref] })
      const drawn = await f.k.addFact(f.principal, f.ref, {
        statement: "Alice Example owns the budget",
        type: "fact",
        scope: "work",
        by: { bot: "drive-memory", model: "example-model" },
      })
      expect(drawn).toMatchObject({ status: "proposed", model: "example-model", scope: "work" })
      expect(
        (await f.k.facts(f.principal, f.ref, { status: "proposed" })).items.map((fact: { ref: string }) => fact.ref),
      ).toEqual([drawn.ref])
      expect((await f.k.fact(f.principal, f.ref, drawn.ref, "confirm", "owner")).status).toBe("accepted")
      await expect(
        f.k.addMemory(f.principal, f.ref, { author: "owner", body: "A fact", kind: "fact" as never, scope: "work" }),
      ).rejects.toThrow("summary, digest, preference")
    } finally {
      await f.index.close()
    }
  })
  it("replaces decisions on acceptance and reverses them without changing other documents", async () => {
    const f = await setup()
    try {
      const old = await f.k.addFact(f.principal, f.ref, {
        by: "owner",
        statement: "Use the April budget",
        type: "decision",
      })
      const proposed = await f.k.addFact(f.principal, f.ref, {
        statement: "Use the May budget",
        type: "decision",
        supersedes: old.ref,
        occurredAt: "2026-05-01T12:00:00Z",
        by: { bot: "drive-memory", model: "example-model" },
      })
      expect(proposed).toMatchObject({ status: "proposed", supersedes: old.ref })
      expect((await f.k.fact(f.principal, f.ref, old.ref)).status).toBe("accepted")
      await expect(f.k.fact(f.principal, f.ref, proposed.ref, "reverse", "owner")).rejects.toThrow()
      expect((await f.k.fact(f.principal, f.ref, proposed.ref, "confirm", "owner")).status).toBe("accepted")
      expect((await f.k.fact(f.principal, f.ref, old.ref)).status).toBe("superseded")
      const replacement = await f.k.addFact(f.principal, f.ref, {
        by: "owner",
        statement: "Pause the budget",
        type: "decision",
        supersedes: proposed.ref,
      })
      expect(replacement).toMatchObject({ status: "accepted", supersedes: proposed.ref })
      expect((await f.k.fact(f.principal, f.ref, proposed.ref)).status).toBe("superseded")
      const other = await f.index.save(f.principal, content(file("doc-b")), "hash")
      await expect(f.k.fact(f.principal, other, replacement.ref, "reverse", "owner")).rejects.toThrow("attached")
      await expect(f.k.fact("other-account", f.ref, replacement.ref, "reverse", "owner")).rejects.toThrow("account")
      await expect(
        f.k.addFact(f.principal, other, {
          by: "owner",
          statement: "Wrong source",
          type: "decision",
          supersedes: replacement.ref,
        }),
      ).rejects.toThrow("attached")
      await expect(
        f.k.addFact("other-account", f.ref, {
          by: "owner",
          statement: "Wrong account",
          type: "decision",
          supersedes: replacement.ref,
        }),
      ).rejects.toThrow("account")
      expect((await f.k.facts(f.principal, other)).items).toEqual([])
      expect((await f.k.fact(f.principal, f.ref, replacement.ref)).status).toBe("accepted")
      expect((await f.k.fact(f.principal, f.ref, replacement.ref, "reverse", "owner")).status).toBe("reversed")
      const ordinary = await f.k.addFact(f.principal, f.ref, {
        by: "owner",
        statement: "Budget discussed",
        type: "fact",
      })
      await expect(f.k.fact(f.principal, f.ref, ordinary.ref, "reverse", "owner")).rejects.toThrow()
      const corrected = await f.k.addFact(f.principal, f.ref, {
        by: "owner",
        statement: "Budget corrected",
        type: "fact",
        supersedes: ordinary.ref,
      })
      expect(corrected).toMatchObject({ supersedes: ordinary.ref })
      expect((await f.k.facts(f.principal, f.ref)).items).toHaveLength(5)
    } finally {
      await f.index.close()
    }
  })
})
