import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { markdownBlocks } from "@wirecat/cli-core/documents"
import { describe, expect, it } from "vitest"
import { UNREADABLE } from "./documents.js"
import { editRequests, insertRequests, prepareDoc, readDoc, representable, wouldDelete } from "./mirror-docs.js"

const paragraph = (start: number, text: string, extra: Record<string, unknown> = {}, style: object = {}) => ({
  startIndex: start,
  endIndex: start + text.length,
  paragraph: {
    elements: [{ startIndex: start, endIndex: start + text.length, textRun: { content: text, textStyle: style } }],
    paragraphStyle: { namedStyleType: "NORMAL_TEXT" },
    ...extra,
  },
})

/** Shaped like Google's documents.get answer for a Doc the writer made (see cli-testing drive-push). */
const document = {
  revisionId: "rev-1",
  lists: {
    bullets: { listProperties: { nestingLevels: [{ glyphSymbol: "●" }, { glyphSymbol: "○" }] } },
    checks: { listProperties: { nestingLevels: [{ glyphType: "GLYPH_TYPE_UNSPECIFIED" }] } },
    numbers: { listProperties: { nestingLevels: [{ glyphType: "DECIMAL" }] } },
  },
  body: {
    content: [
      { startIndex: 0, endIndex: 1, sectionBreak: {} },
      paragraph(1, "Plan\n", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
      paragraph(6, "call\n", { bullet: { listId: "checks" } }),
      paragraph(11, "write\n", { bullet: { listId: "checks" } }, { strikethrough: true }),
      paragraph(17, "one\n", { bullet: { listId: "bullets" } }),
      paragraph(21, "nested\n", { bullet: { listId: "bullets", nestingLevel: 1 } }),
      paragraph(28, "first\n", { bullet: { listId: "numbers" } }),
      paragraph(
        34,
        "x = 1\n",
        {
          paragraphStyle: { namedStyleType: "NORMAL_TEXT", shading: { backgroundColor: { color: { rgbColor: {} } } } },
        },
        { weightedFontFamily: { fontFamily: "Roboto Mono" } },
      ),
      paragraph(40, "\n"),
    ],
  },
}

describe("readDoc", () => {
  it("reads native formatting back into blocks, with ticks from the export or a full strike", () => {
    const read = readDoc(document, [true, false])
    expect(read.placed.map((item) => item.block)).toEqual([
      { kind: "heading", level: 1, inlines: [{ text: "Plan" }] },
      { kind: "item", list: "check", depth: 0, checked: true, inlines: [{ text: "call" }] },
      { kind: "item", list: "check", depth: 0, checked: true, inlines: [{ text: "write" }] },
      { kind: "item", list: "bullet", depth: 0, inlines: [{ text: "one" }] },
      { kind: "item", list: "bullet", depth: 1, inlines: [{ text: "nested" }] },
      { kind: "item", list: "number", depth: 0, inlines: [{ text: "first" }] },
      { kind: "code", text: "x = 1" },
    ])
    expect(read).toMatchObject({ revisionId: "rev-1", end: 40, needsTrailingParagraph: false, suggestions: false })
  })

  it("ignores export ticks that do not line up with the Doc's checklist", () => {
    const read = readDoc(document, [true])
    expect(read.placed[1]?.block).toMatchObject({ checked: false })
  })

  it("notices pending suggestions", () => {
    const suggested = structuredClone(document)
    const target = suggested.body.content[1]
    if (!target || !("paragraph" in target)) throw new Error("missing paragraph")
    Object.assign(target.paragraph.elements[0]?.textRun ?? {}, { suggestedInsertionIds: ["suggest.1"] })
    expect(readDoc(suggested).suggestions).toBe(true)
  })
})

describe("representable", () => {
  it("drops what a Doc cannot hold, so an unchanged block compares equal after a round trip", async () => {
    expect(
      representable(
        await markdownBlocks(
          "```js\nx\n```\n\n![logo](./logo.png)\n\n![web](https://example.invalid/a.png)\n\n- [ ] ~~done~~\n",
        ),
      ),
    ).toEqual([
      { kind: "code", text: "x" },
      { kind: "paragraph", inlines: [{ text: "![logo](./logo.png)" }] },
      { kind: "image", url: "https://example.invalid/a.png", alt: "" },
      { kind: "item", list: "check", depth: 0, checked: true, inlines: [{ text: "done" }] },
    ])
  })
})

describe("insertRequests", () => {
  it("inserts a list as one bullet group, nested by tabs, with checked items struck", async () => {
    const requests = insertRequests(representable(await markdownBlocks("- [x] call\n- [ ] write\n  - [ ] draft\n")), 5)
    expect(requests[0]).toEqual({ insertText: { location: { index: 5 }, text: "call\nwrite\n\tdraft\n" } })
    expect(requests).toContainEqual({
      updateTextStyle: {
        range: { startIndex: 5, endIndex: 9 },
        textStyle: { strikethrough: true },
        fields: "strikethrough",
      },
    })
    expect(requests.at(-1)).toEqual({
      createParagraphBullets: { range: { startIndex: 5, endIndex: 23 }, bulletPreset: "BULLET_CHECKBOX" },
    })
  })

  it("inserts later blocks first at the same index", async () => {
    const requests = insertRequests(await markdownBlocks("# A\n\nb\n"), 1)
    const inserts = requests.flatMap((request) => ("insertText" in request ? [request.insertText] : []))
    expect(inserts).toEqual([
      { location: { index: 1 }, text: "b\n" },
      { location: { index: 1 }, text: "A\n" },
    ])
  })
})

describe("editRequests", () => {
  it("rewrites only the changed block, from the end of the Doc backwards", async () => {
    const read = readDoc(document, [true, false])
    const next = read.placed.map((item) => item.block)
    next[5] = { kind: "item", list: "number", depth: 0, inlines: [{ text: "first, changed" }] }
    const requests = editRequests(read, next)
    expect(requests[0]).toEqual({ deleteContentRange: { range: { startIndex: 28, endIndex: 34 } } })
    expect(requests[1]).toEqual({ insertText: { location: { index: 28 }, text: "first, changed\n" } })
    expect(requests.filter((request) => "deleteContentRange" in request)).toHaveLength(1)
  })

  it("does nothing when the Doc already matches", () => {
    const read = readDoc(document, [true, false])
    expect(
      editRequests(
        read,
        read.placed.map((item) => item.block),
      ),
    ).toEqual([])
  })

  it("opens an empty last paragraph before appending to a Doc that ends in text", () => {
    const read = readDoc({ body: { content: [paragraph(1, "only\n")] } })
    expect(read.needsTrailingParagraph).toBe(true)
    const requests = editRequests(read, [...read.placed.map((item) => item.block), { kind: "rule" }])
    expect(requests[0]).toEqual({ insertText: { location: { index: 5 }, text: "\n" } })
    expect(requests[1]).toEqual({ insertText: { location: { index: 6 }, text: "\n" } })
  })
})

describe("content no block holds", () => {
  type Part = { startIndex: number; endIndex: number } & Record<string, unknown>
  const run = (start: number, content: string) => ({
    startIndex: start,
    endIndex: start + content.length,
    textRun: { content },
  })
  const line = (start: number, elements: Part[], extra: object = {}) => ({
    startIndex: start,
    endIndex: elements.at(-1)?.endIndex ?? start,
    paragraph: { elements, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, ...extra },
  })
  const person = {
    startIndex: 15,
    endIndex: 16,
    person: { personProperties: { name: "Anna", email: "anna@example.invalid" } },
  }
  /** "Intro", an uploaded picture, "Owner <person chip> signs", "End". */
  const doc = readDoc({
    body: {
      content: [
        { startIndex: 0, endIndex: 1, sectionBreak: {} },
        line(1, [run(1, "Intro\n")]),
        line(7, [{ startIndex: 7, endIndex: 8, inlineObjectElement: { inlineObjectId: "p" } }, run(8, "\n")]),
        line(9, [run(9, "Owner "), person, run(16, " signs\n")]),
        line(23, [run(23, "End\n")]),
      ],
    },
    inlineObjects: { p: { inlineObjectProperties: { embeddedObject: { imageProperties: {} } } } },
  })
  const blocks = doc.placed.map((item) => item.block)
  const changed = { kind: "paragraph" as const, inlines: [{ text: "changed" }] }
  const deletions = (read: typeof doc, next: typeof blocks) =>
    editRequests(read, next).flatMap((request) =>
      "deleteContentRange" in request
        ? [(request.deleteContentRange as { range: { startIndex: number; endIndex: number } }).range]
        : [],
    )

  it("reads a chip as the words it shows", () => {
    expect(blocks[1]).toEqual({ kind: "paragraph", inlines: [{ text: "Owner Anna signs" }] })
    expect(doc.opaque).toEqual([
      { name: "a picture", start: 7, end: 8 },
      { name: "a person chip", start: 15, end: 16 },
    ])
  })

  it("deletes only the edited paragraph, not the picture after it", () => {
    const next = [changed, ...blocks.slice(1)]
    expect(wouldDelete(doc, next)).toEqual([])
    expect(deletions(doc, next)).toEqual([{ startIndex: 1, endIndex: 7 }])
  })

  it("names what an edit would delete, and never deletes it unnamed", () => {
    const options = blocks.map((block) => [[block], [], [changed], [changed, block]])
    for (const a of options[0] ?? [])
      for (const b of options[1] ?? [])
        for (const c of options[2] ?? []) {
          const next = [...a, ...b, ...c]
          const hit = doc.opaque.filter((item) =>
            deletions(doc, next).some((range) => item.start < range.endIndex && range.startIndex < item.end),
          )
          expect(wouldDelete(doc, next)).toEqual(hit.map((item) => item.name))
        }
    expect(wouldDelete(doc, [blocks[0] as (typeof blocks)[0], changed, ...blocks.slice(2)])).toEqual(["a person chip"])
    expect(wouldDelete(doc, [changed])).toEqual(["a picture", "a person chip"])
  })

  it.each(Object.entries(UNREADABLE).filter(([kind]) => !["sectionBreak", "tableOfContents"].includes(kind)))(
    "keeps %s, in a paragraph and in a table cell",
    (kind, name) => {
      const part = { startIndex: 3, endIndex: 4, [kind]: {} }
      const inText = readDoc({ body: { content: [line(1, [run(1, "a "), part, run(4, "\n")])] } })
      expect(wouldDelete(inText, [changed])).toEqual([name])
      const cell = { content: [line(1, [run(1, "a "), part, run(4, "\n")])] }
      const inTable = readDoc({
        body: { content: [{ startIndex: 1, endIndex: 6, table: { tableRows: [{ tableCells: [cell] }] } }] },
      })
      expect(wouldDelete(inTable, [changed])).toEqual([name])
    },
  )

  it("keeps a floating picture, content the API hides, and a kind Google added later", () => {
    const read = (elements: object[], extra: object = {}) =>
      readDoc({ body: { content: [line(1, elements as Part[], extra)] } })
    expect(wouldDelete(read([run(1, "a\n")], { positionedObjectIds: ["p"] }), [changed])).toEqual(["a picture"])
    expect(wouldDelete(read([run(1, "a\uE907\n")]), [changed])).toEqual(["content this version cannot read"])
    const added = { startIndex: 2, endIndex: 3, somethingNew: {} }
    expect(wouldDelete(read([run(1, "a"), added, run(3, "\n")]), [changed])).toEqual([
      "content this version cannot read",
    ])
  })

  it.each(["sectionBreak", "tableOfContents"] as const)("does not edit the paragraph a %s follows", (kind) => {
    const read = readDoc({
      body: {
        content: [line(1, [run(1, "a\n")]), { startIndex: 3, endIndex: 5, [kind]: {} }, line(5, [run(5, "b\n")])],
      },
    })
    const [first, second] = read.placed.map((item) => item.block)
    if (!first || !second) throw new Error("missing block")
    expect(wouldDelete(read, [changed, second])).toEqual([UNREADABLE[kind]])
    expect(wouldDelete(read, [first, changed])).toEqual([])
  })

  it("edits a paragraph that holds one picture from the web as an image block", () => {
    const read = readDoc({
      body: {
        content: [
          line(1, [{ startIndex: 1, endIndex: 2, inlineObjectElement: { inlineObjectId: "p" } }, run(2, "\n")]),
        ],
      },
      inlineObjects: {
        p: {
          inlineObjectProperties: {
            embeddedObject: { imageProperties: { sourceUri: "https://example.invalid/a.png" } },
          },
        },
      },
    })
    expect(read).toMatchObject({ placed: [{ block: { kind: "image" } }], opaque: [], needsTrailingParagraph: true })
  })
})

describe("prepareDoc", () => {
  const googleDoc = (notes: string, extra: Record<string, unknown> = {}) => ({
    revisionId: "rev-2",
    lists: { checks: { listProperties: { nestingLevels: [{ glyphType: "GLYPH_TYPE_UNSPECIFIED" }] } } },
    body: {
      content: [
        { startIndex: 0, endIndex: 1, sectionBreak: {} },
        paragraph(1, "Plan\n", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
        paragraph(6, "call\n", { bullet: { listId: "checks" } }),
        paragraph(11, `${notes}\n`, extra),
      ],
    },
  })
  const setup = async (local: string, notes: string, extra: Record<string, unknown> = {}) => {
    const folder = mkdtempSync(join(tmpdir(), "mirror-docs-"))
    const absolute = join(folder, "plan.md")
    writeFileSync(absolute, local)
    const base = await markdownBlocks("# Plan\n\n- [ ] call\n\nnotes\n")
    const writes: unknown[] = []
    const call = async (method: string, _params: Record<string, unknown>, body?: Record<string, unknown>) => {
      if (method === "docs.documents.get") return googleDoc(notes, extra)
      if (method === "drive.files.export") return `# Plan\n\n- [x] call\n\n${notes}\n`
      if (method === "drive.revisions.list")
        return {
          revisions: [
            { modifiedTime: "2026-10-22T09:00:00.000Z", lastModifyingUser: { displayName: "Synthetic Editor" } },
          ],
        }
      if (method === "docs.documents.batchUpdate") return writes.push(body)
      throw new Error(`unexpected ${method}`)
    }
    const input = {
      id: "doc-1",
      url: "https://example.invalid/doc-1",
      file: { path: "plan.md", absolute, hash: "h", kind: "doc" },
      recorded: { kind: "doc" as const, written: base, local: base },
    }
    return { call, input, writes }
  }

  it("brings Google's edit and tick into the file and sends the file's edit to the Doc", async () => {
    const { call, input } = await setup("# Plan v2\n\n* [ ] call\n\nnotes\n", "notes from Google")
    const prepared = await prepareDoc(call, input)
    expect(prepared).toMatchObject({ local: "# Plan v2\n\n* [x] call\n\nnotes from Google\n", remote: true })
  })

  it("reports a paragraph changed on both sides with Google's last change", async () => {
    const { call, input } = await setup("# Plan\n\n- [ ] call\n\nnotes from the laptop\n", "notes from Google")
    expect(await prepareDoc(call, input)).toEqual({
      conflict: "the same part changed here and in Google",
      parts: [{ base: "notes", local: "notes from the laptop", remote: "notes from Google" }],
      remote: { changedAt: "2026-10-22T09:00:00.000Z", changedBy: "Synthetic Editor" },
    })
    expect(await prepareDoc(call, { ...input, keep: "both" })).toMatchObject({
      local: "# Plan\n\n- [x] call\n\nnotes from the laptop\n\nnotes from Google\n",
      remote: true,
    })
  })

  it("refuses an edit that would delete a picture, whatever side is kept", async () => {
    const { call, input, writes } = await setup("# Plan\n\n- [ ] call\n\nnotes changed\n", "notes", {
      positionedObjectIds: ["picture"],
    })
    for (const keep of [undefined, "local", "remote"] as const)
      expect(await prepareDoc(call, { ...input, ...(keep ? { keep } : {}) })).toMatchObject({
        conflict: expect.stringContaining("holds a picture in Google"),
      })
    expect(writes).toEqual([])
  })

  it("never takes pending suggestions, whatever side is kept", async () => {
    const { call, input } = await setup("# Plan\n\n- [ ] call\n\nnotes\n", "notes", { suggestedBulletChanges: {} })
    for (const keep of [undefined, "local", "remote"] as const)
      expect(await prepareDoc(call, { ...input, ...(keep ? { keep } : {}) })).toMatchObject({
        conflict: "the Doc has pending suggestions; accept or reject them in Google first",
      })
  })
})
