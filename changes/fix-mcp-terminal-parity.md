### Fixed

- **An agent learns that an export over MCP takes a file name.** `files export` and `documents export` over MCP write
  `output` into the profile's export folder, and their tool now says so instead of describing a path.
- **An MCP call answers as the same command in a terminal** (cli-core 3.19.0): the same refusals with the owner's fix
  line, MCP field names in errors, and option defaults in the tool schemas.
