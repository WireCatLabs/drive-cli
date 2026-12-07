### Changed — may break callers

- **`session start` asks Google to read and change Drive files by default.** It asks for `drive`
  instead of `drive.readonly`. `--access read` asks for read only. `--grant write` stays accepted and does what the
  default does. Before the browser opens, drive says what it asks for (a `progress` event with `--json`). Saved
  sign-ins are kept as they are: a read-only one stays read-only until the owner signs in again.
- **A new sign-in keeps the extras the profile held.** `activity` and `apps` are asked for again without
  `--grant`; only `--access read` given on purpose drops write.

### Added

- **`session status` shows `access.provider`** (`read`, `read-write` or `unknown`) from the saved scopes, and a
  read-only sign-in prints the line that adds write.

### Fixed

- **A missing Google permission names one command to run, with the real profile.** It was
  `drive <profile> session start --grant write, activity or apps when needed`. Now it is, for example,
  `drive work session start --grant activity`, with every grant the profile holds, both on the command line and
  over MCP.
