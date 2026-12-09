### Fixed

- **Fewer "database is locked" waits while drive shares the WireCat store with other tools.** Store writes no longer
  hold the write lock while the disk syncs, and sorting people after a large import now writes in short steps instead
  of one long write. Built on @wirecat/cli-core 3.20.7 (was 3.20.2).
