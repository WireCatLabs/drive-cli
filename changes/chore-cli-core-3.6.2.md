### Fixed

- **Built on @wirecat/cli-core 3.6.2** (was 3.6.0).
- **`drive memories search DOC_ID` finds a memory by some words of a question**, ranked by bm25, with `OR`, `-word`
  and phrases, as every other source searches (cli-core #3516, #3521).
- **A search reads a store an older drive left as it is.** It no longer builds the version 82 indexes first;
  `drive store migrate` or the next sync builds them (cli-core #3519).
