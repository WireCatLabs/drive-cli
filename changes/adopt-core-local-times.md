### Fixed

- **Built on @wirecat/cli-core 3.9.0 and @wirecat/cli-base 3.2.1** (were 3.6.2 and 3.1.4).
- **Times show in your own time zone, with the offset**, such as `2026-01-15 00:30 +01:00`, from cli-core. A `--json`
  answer keeps every UTC field and adds `<field>_local` beside it, such as `remote_modified_at_local` in
  `drive documents check`, with the zone in `meta.timezone`.
- **`drive commands` lists the groups by section** with how many commands each holds, since drive has too many
  commands for one list.
