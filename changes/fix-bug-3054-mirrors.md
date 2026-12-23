### Fixed

- **A mirror no longer deletes pictures, chips or footnotes from a Google Doc.** Editing a paragraph in the Markdown
  file removed the uploaded picture after it, and a person, date or link chip, a footnote or an equation inside it,
  without a word. Now only the edited paragraph is replaced. When the edited part itself holds such content, `mirrors
  sync` reports a conflict that names it and writes nothing. A chip appears in the file as the words it shows.
- **A mirrored CSV, TSV or Markdown file that is not UTF-8 is refused.** Its letters were replaced with `�` in Google,
  and after the next change there in your file too. Save the file as UTF-8 and sync again.
- **A column added on one side of a mirrored Sheet no longer costs data on the other.** A column a colleague inserted
  pushed the last one out of your CSV, and a column you added was written over a colleague's own cells. Both are now
  conflicts: `--keep google` takes every column of the tab, `--keep local` writes your file.
- **Suggestions in a table of a mirrored Doc are noticed**, as they are in other text: accept or reject them first.
