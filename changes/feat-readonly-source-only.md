### Changed — may break callers

- **A `readonly` level stops only a change in Google Drive, and an agent runs local work through `drive_read`.**
  `files download`, `documents export`, `models download`, tags, notes, facts and the other commands that change only
  this computer run under a `readonly` level, in a terminal and over MCP through `drive_read`; `drive_write` refuses
  them and names `drive_read`. `DRIVE_READ_ONLY` and `--read-only` still refuse every local change. From cli-core
  3.18.0.
- **`store import` and `store migrate` stay writes.** `store import` binds the profile to another store and rewrites
  its checkpoint, and `store migrate` rewrites the store, so a `readonly` level and `drive_read` refuse them.
