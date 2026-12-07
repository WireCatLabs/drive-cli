### Changed — may break callers

- **`session start` asks Google to read and change Drive files by default.** It asks for `drive`
  instead of `drive.readonly`. `--access read` asks for read only. `--grant write` stays accepted and does what the
  default does. Before the browser opens, drive says what it asks for (a `progress` event with `--json`). Saved
  sign-ins are kept as they are: a read-only one stays read-only until the owner signs in again.
- **A new sign-in keeps the extras the profile held.** `activity` and `apps` are asked for again without
  `--grant`; only `--access read` given on purpose drops write.

### Added

- **`session status` shows `access.provider`** (`read`, `read-write` or `unknown`) from the saved scopes and
  `access.wirecat` (`on` or `off`, the write switches below), and a read-only sign-in prints the line that adds
  write. Signing in again without `--access read` on a read-only profile says it adds write.
- **Write switches.** `drive config set writes off` stops drive's writes, `drive config set writes.all off` stops
  every WireCat tool's. Both cap every profile, for the owner, scripts and agents alike, and need no profile.
  Turning one on works only at a terminal or from WireCat Desktop. A write they refuse names the line that turns
  them back on. `config show` lists both under `store_settings`. Needs cli-core 3.17.0.

### Fixed

- **A missing Google permission names one command to run, with the real profile.** It was
  `drive <profile> session start --grant write, activity or apps when needed`. Now it is, for example,
  `drive work session start --grant activity`, with every grant the profile holds, both on the command line and
  over MCP.
