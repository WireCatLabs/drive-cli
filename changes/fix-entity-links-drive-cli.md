### Fixed

- **A file on a shared drive is linked to a person: its last editor.** Drive names no owner for a file on a shared
  drive, and `sync` linked a document only to its owners, so such a file had no person at all. Now a file with no
  owner that can be linked (none, or none with an id or an email) is linked to its last editor, with the role
  `last-editor`, filed as Drive's report (`reported`) like an owner's link: not your memory, not a proposal.
  `documents list person:` finds it. A file with such an owner still links only its owners. The link follows the
  file's last editor, and `identities link` of that editor moves it.
