import type { docs_v1 } from "@googleapis/docs"
import type { TabText } from "./model.js"

type Kind<T> = Exclude<keyof T, "startIndex" | "endIndex">
/** What a Doc holds that Markdown cannot, by Google's names. A kind Google adds has to be named here to compile. */
export const UNREADABLE: Record<Exclude<Kind<docs_v1.Schema$ParagraphElement>, "textRun">, string> &
  Record<Exclude<Kind<docs_v1.Schema$StructuralElement>, "paragraph" | "table">, string> = {
  autoText: "a page number",
  columnBreak: "a column break",
  dateElement: "a date chip",
  dropdown: "a dropdown",
  equation: "an equation",
  footnoteReference: "a footnote",
  horizontalRule: "a horizontal line",
  inlineObjectElement: "a picture",
  pageBreak: "a page break",
  person: "a person chip",
  richLink: "a link chip",
  sectionBreak: "a section break",
  tableOfContents: "a table of contents",
}

const elementsText = (elements: docs_v1.Schema$StructuralElement[]): string =>
  elements
    .map((element) => {
      if (element.paragraph)
        return (element.paragraph.elements ?? [])
          .map(
            (part) =>
              part.textRun?.content ??
              part.person?.personProperties?.name ??
              part.richLink?.richLinkProperties?.title ??
              "",
          )
          .join("")
      if (element.table)
        return `${(element.table.tableRows ?? [])
          .map((row) => (row.tableCells ?? []).map((cell) => elementsText(cell.content ?? []).trim()).join("\t"))
          .join("\n")}\n`
      if (element.tableOfContents) return elementsText(element.tableOfContents.content ?? [])
      return ""
    })
    .join("")

export const documentTabs = (document: docs_v1.Schema$Document): TabText[] => {
  const walk = (tabs: docs_v1.Schema$Tab[]): TabText[] =>
    tabs.flatMap((tab) => {
      const content = tab.documentTab
      const footnotes = Object.values(content?.footnotes ?? {})
        .map((footnote) => elementsText(footnote.content ?? []))
        .join("\n")
      return [
        {
          id: tab.tabProperties?.tabId ?? "",
          title: tab.tabProperties?.title ?? "",
          text: [elementsText(content?.body?.content ?? []), footnotes].filter(Boolean).join("\n"),
        },
        ...walk(tab.childTabs ?? []),
      ]
    })
  return walk(document.tabs ?? [])
}
