### Changed — may break callers

- **`mcp add` installs a profile that may write without `--allow-writes`.** drive reads and writes by default, with
  switches that turn writes off (`drive config set writes off`). So `mcp add <client>` no longer refuses a
  profile whose tools may write. It installs the server and says on stderr how many of its tools may write and how to
  turn writes off. `--allow-writes` is still accepted and does nothing. A script that counted on the refusal checks
  `potential_writes` in the answer instead. From @wirecat/cli-core 3.20.0.

### Added

- **WireCat Desktop learns from drive itself how to sign in for reading only.** The browser sign-in method in drive's
  manifest now names the words Desktop adds when changes are off (`--access read`) and the first drive version that
  takes them (0.82.0), as Desktop's catalog already does. From @wirecat/cli-base 3.5.0.

### Fixed

- **A refusal over MCP names its permission key.** A command refused before the run answers with the reason
  `permission.level` and `details.permission`, as the terminal does, so an agent can tell which key to name.

Built on @wirecat/cli-core 3.20.2 (was 3.19.2) and @wirecat/cli-base 3.5.0 (was 3.4.0).
