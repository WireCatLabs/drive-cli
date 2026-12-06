### Fixed

- **Every `sync` indexes what it saved for search by meaning, until its time limit, not 600 passages a run.**
  `--embed` is no longer needed and stays accepted. Without the meaning model the sync still saves the documents and
  names `drive models download <model>` instead of failing.
