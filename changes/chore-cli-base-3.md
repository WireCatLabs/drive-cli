### Added

- **`drive store migrate`**, cli-core's, builds the search indexes after an upgrade. A search no longer builds them,
  so documents an older drive stored are found by their words once it runs.

### Fixed

- **Built on @wirecat/cli-core 3.6.0 and @wirecat/cli-base 3.1.4** (were 3.4.1 and 2.1.0).
- **A search never writes to the local store**, so a store this CLI may not write is searched too. A command that
  writes indexes what it stored when it closes the store.
- **`drive sync` ends by building the search indexes of what it saved**, for up to 2 s, as cli-core's own syncs do,
  so a search right after it finds the new documents by their words. `store migrate` builds the rest.
- **`session end` after `session start --credential-storage file` deletes `credentials.json`** when it held the last
  sign-in. It was left behind as `{}`. A file that still holds another profile's sign-in is kept.
- **The release checks keep passing after 2026-12-11.** cli-base 2.x's audit named shared differences due on
  2026-11-27, which cli-base 3.1.4 has reviewed.
