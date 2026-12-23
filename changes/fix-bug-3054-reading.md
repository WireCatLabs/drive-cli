### Fixed

- **Text and Markdown files that are not UTF-8 are read correctly.** A `sync` saved such a file with `�` in place of its
  letters, so a search could not find its words. The encoding is recognised now when the text is long enough to tell;
  otherwise the file is listed as skipped with the advice to save it as UTF-8. Files saved before are read again with `drive <profile> sync --rescan`.
- **Two `folders add` at the same moment keep both folders.** One of them was lost, though both answered `added`.
