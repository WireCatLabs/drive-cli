### Fixed

- **An interrupted `files upload` or `files update` continues after a failed request.** One server error, dropped
  connection or expired sign-in while asking how much Google already holds made it start over, and could leave two
  copies of the file. It asks again now, and starts over only when Google says the upload expired.
- **`files upload` waits when Google limits the rate** and goes on, instead of stopping. When Google asks for more than
  two minutes, it stops with a retryable error, and the next run continues.
