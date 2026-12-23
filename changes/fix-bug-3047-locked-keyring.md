### Fixed

- **A locked keyring is reported as a locked keyring, not as an expired Google sign-in.** drive told the owner to run
  `session start` again when it could not open the keyring, although the sign-in was still there, and a schedule did not
  wait for the unlock. MCP also marked the write tools as lacking a permission; now it assumes nothing until the
  sign-in can be read.
