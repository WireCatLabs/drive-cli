### Fixed

- **The agent skill starts with `wcat search all`** and follows the typical flow, boundaries and common mistakes.
  Editing Google files and MCP moved to `drive skill show changing`. Agents search with wcat first and use `drive`'s
  own search when wcat is not installed.
- **`drive --help` lists eight tasks**, without the `--read-only` line, which was not a task.
