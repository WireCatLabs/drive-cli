import { captureStreams, memoryKeyring } from "@wirecat/cli-base"
import type { MessageStore } from "@wirecat/cli-core"
import { Command } from "commander"
import { describe, expect, it, vi } from "vitest"
import { installKnowledgeCommands } from "./commands/knowledge.js"
import { documentKnowledge } from "./knowledge.js"
import { callTool, mcpClient } from "./testing/mcp.js"
import { commandResult, testProgram as createProgram, fixture } from "./testing.js"

const ref = "document:1"
const none = { items: [], hasMore: false }
const stubStore = () => {
  const store = {
    notes: { resolveNote: vi.fn(async () => ({ source: "file", folderId: "folder-1", deletedAt: null })) },
    facts: { list: vi.fn(async () => none) },
    memories: { list: vi.fn(async () => none), find: vi.fn(async () => none) },
  }
  return store
}
const commands = (store: ReturnType<typeof stubStore>) => {
  const knowledge = documentKnowledge(store as unknown as MessageStore, async () => "folder-1")
  const program = new Command().exitOverride()
  program.command("documents")
  const bodies: unknown[] = []
  installKnowledgeCommands(program, {
    document: () => {
      throw new Error("not used")
    },
    run: (_input, fn) => fn(knowledge, "synthetic-principal", ref),
    output: (body) => bodies.push(body),
    author: () => "owner",
    decider: () => "owner",
    complete: () => {
      throw new Error("not used")
    },
  })
  return { run: (...args: string[]) => program.parseAsync(args, { from: "user" }), bodies }
}

describe("document knowledge lists filter in the store's query", () => {
  it("hands facts list kind: and status: to the store's WHERE, beside the document", async () => {
    const store = stubStore()
    await commands(store).run("facts", "list", "DOC", "kind:decision", "status:proposed")
    expect(store.facts.list).toHaveBeenCalledWith({ type: "decision", status: "proposed", limit: 50, subject: ref })
  })
  it("hands memories list kind:, status: and scope: to the store's WHERE", async () => {
    const store = stubStore()
    await commands(store).run("memories", "list", "DOC", "scope:work", "kind:preference", "status:confirmed")
    expect(store.memories.list).toHaveBeenCalledWith({
      kind: "preference",
      status: "confirmed",
      scope: "work",
      limit: 50,
      subject: ref,
    })
  })
  it("searches memories by the words and the scope: term for the document in one store query", async () => {
    const store = stubStore()
    await commands(store).run("memories", "search", "DOC", "async", "reviews", "scope:work")
    expect(store.memories.find).toHaveBeenCalledWith(
      expect.objectContaining({ root: expect.anything(), subject: ref, scope: "work", limit: 200 }),
    )
    await commands(store).run("memories", "search", "DOC", "reviews")
    expect(store.memories.find).toHaveBeenLastCalledWith(expect.not.objectContaining({ scope: expect.anything() }))
    expect(store.memories.find).toHaveBeenLastCalledWith(
      expect.objectContaining({ root: expect.anything(), subject: ref, limit: 200 }),
    )
  })
  it("refuses the removed filter flags and unknown fields before the store is asked", async () => {
    const store = stubStore()
    const { run } = commands(store)
    for (const args of [
      ["facts", "list", "DOC", "--status", "proposed"],
      ["facts", "list", "DOC", "--type", "decision"],
      ["facts", "list", "DOC", "type:decision"],
      ["memories", "list", "DOC", "--scope", "work"],
      ["memories", "list", "DOC", "--kind", "preference"],
      ["memories", "search", "DOC", "reviews", "--scope", "work"],
      ["memories", "search", "DOC", "scope:work"],
    ])
      await expect(run(...args), args.join(" ")).rejects.toMatchObject({
        code: expect.stringMatching(/^(validation_error|commander\.unknownOption)$/),
      })
    expect(store.facts.list).not.toHaveBeenCalled()
    expect(store.memories.list).not.toHaveBeenCalled()
    expect(store.memories.find).not.toHaveBeenCalled()
  })
})

describe("api list", () => {
  const list = async (...args: string[]) => {
    const streams = captureStreams()
    await createProgram({ env: fixture().env, streams }).parseAsync(["api", "list", ...args, "--json"], {
      from: "user",
    })
    return commandResult(streams.stdout.join(""))
  }
  it("keeps one service's methods with service:, and refuses --service", async () => {
    const all = await list()
    const docs = await list("service:docs")
    expect(docs.items.length).toBeGreaterThan(0)
    expect(docs.items.length).toBeLessThan(all.items.length)
    expect(docs.items.every((method: { name: string }) => method.name.startsWith("docs."))).toBe(true)
    await expect(list("--service", "docs")).rejects.toMatchObject({
      code: "validation_error",
      message: expect.stringContaining("--service"),
    })
    await expect(list("service:unknown-service")).rejects.toMatchObject({ code: "validation_error" })
  })
})

describe("MCP list tools", () => {
  it("take the query as one string, as the CLI list takes it after its arguments", async () => {
    const f = fixture()
    const { client, close } = await mcpClient({ env: f.env, keyring: memoryKeyring() })
    try {
      for (const command of ["facts list", "memories list", "memories search", "catalog list"]) {
        const found = await client.callTool({ name: "drive_tools_search", arguments: { query: command } })
        const tool = (
          found.structuredContent as { items: { command: string; arguments: { properties: object } }[] }
        ).items.find((one) => one.command === command)
        const query = ((tool?.arguments.properties ?? {}) as Record<string, { anyOf: { type: string }[] }>).query
        expect(
          query?.anyOf.map((one) => one.type),
          command,
        ).toContain("string")
      }
      const answer = await callTool(client, "drive_read", "catalog list", { query: "kind:nonsense" })
      expect(answer.structuredContent.error).toMatchObject({
        code: "validation_error",
        message: expect.stringContaining("kind"),
      })
    } finally {
      await close()
    }
  })
})
