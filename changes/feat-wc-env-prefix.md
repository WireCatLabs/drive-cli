### Changed — may break callers

- **Rename `DRIVE_*` to `WCDRIVE_*`.** From this release drive reads only the `WCDRIVE_` names (`WCDRIVE_PROFILE`,
  `WCDRIVE_PROFILE_LOCK`, `WCDRIVE_READ_ONLY`, `WCDRIVE_CONFIG_DIR`, `WCDRIVE_STATE_DIR`, `WCDRIVE_CACHE_DIR`,
  `WCDRIVE_TIMEOUT`, `WCDRIVE_GOOGLE_CLIENT_ID`, `WCDRIVE_GOOGLE_CLIENT_SECRET`, `WCDRIVE_MODELS_MEMORIES_PROVIDER`,
  `WCDRIVE_OPENAI_API_KEY`, `WCDRIVE_ANTHROPIC_API_KEY`, `WCDRIVE_NO_UPDATE_CHECK`, …); the old `DRIVE_*` names do
  nothing. Rename them in your shell profile, scripts, cron jobs and systemd units. Schedules saved before keep
  running. Restart a running `mcp serve`. From cli-core 3.19.0 and cli-base 3.4.0.
