### Fixed

- **A date typed in a mirrored Google Sheet reaches the CSV as that date**, not as a number such as `46357`.
- **Google's changes no longer shorten other rows of a mirrored CSV.** Empty fields at the end of a row were dropped, so
  rows nobody touched changed and got a different length than the header.
