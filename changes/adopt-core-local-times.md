### Fixed

- **Times show in your own time zone, with the offset**, such as `2026-01-15 00:30 +01:00`, from cli-core. A `--json`
  answer keeps every UTC field and adds `<field>_local` beside it, such as `remote_modified_at_local` in
  `drive documents check`, with the zone in `meta.timezone`.
- **`drive commands` lists the groups by section** with how many commands each holds, since drive has too many
  commands for one list.
