# Settings

Save a choice once and every later run of `drive` keeps it: where the local copy lives, what your agent may do with
each account, and who reads your scanned PDFs. You can also give one Google account, a profile, its own setup.

Each saved value, a setting, lives in `config.json`. An environment variable from the terminal or the agent
changes it for one process, and a command option changes it for one command.

**On this page:**

1. [Where the files live](#where-the-files-live)
2. [Saved settings](#saved-settings)
3. [Change and check a value](#change-and-check-a-value)
4. [Fix a problem in the file](#fix-a-problem-in-the-file)
5. [Keep the file private](#keep-the-file-private)
6. [Environment variables](#environment-variables)
7. [Options for one command](#options-for-one-command)
8. [Optional AI extraction](#optional-ai-extraction)
9. [Shared documents and messages](#shared-documents-and-messages)

## Where the files live

| System | Configuration file | Local data and snapshots |
| --- | --- | --- |
| Linux | `~/.config/drive-cli/config.json` | `~/.local/share/drive-cli/` |
| macOS | `~/.config/drive-cli/config.json` | `~/Library/Application Support/drive-cli/` |
| Windows | `%APPDATA%\drive-cli\Config\config.json` | `%LOCALAPPDATA%\drive-cli\Data\` |

These are the operating-system defaults; the environment overrides below can move them. The
configuration contains selected folder IDs, account identity and settings, not OAuth tokens.
Tokens use the system keyring. Where the keyring fails (locked, not running, no D-Bus), drive saves them in
`credentials.json` (mode 600) in the configuration directory without asking, and warns once;
`--credential-storage file` at sign-in chooses that file outright.
The local database defaults to `~/.local/share/WireCat/wirecat.db` on Linux; profile snapshots and checkpoints
are under `profiles/PROFILE_NAME/`. Read [local storage](usage.md#disk-use-index-without-an-export-directory)
before moving or deleting them.

## Saved settings

| Key | What it controls | Scope |
| --- | --- | --- |
| `permissions` | Per-command access levels: `deny`, `readonly`, `ask` or `allow` | A profile or `defaults` |
| `max_text_chars` | Most characters of text one file may have to be imported; default and maximum `2000000`, the most the document readers return | A profile or `defaults` |
| `keep_versions_for_days` | How many days earlier versions of synced documents and the change log are kept, `365` by default. A sync that finishes its pass drops older ones | A profile or `defaults` |
| `read_scans` | Who reads scans and pictures by OCR: `local` (default) uses the `tesseract` program on this computer, which must be installed, for example `sudo apt install tesseract-ocr tesseract-ocr-rus`. `anthropic` or `openai` send each page as a picture to that provider, at the model chosen with `wcat models ai set` (with `--allow-remote`), and cost per page. `off` keeps them by name only. See [scans and pictures](usage.md#scans-and-pictures) | A profile or `defaults` |
| `record` | `false` keeps only failed runs in `drive runs list`; default `true`, every run | `defaults` only |
| `record_input` | A kept run holds the command as typed, a secret or phone number written `[redacted]`; `"failed"` keeps the typed words only in a failed run; `false` writes every value that may be content as `[redacted]` too | `defaults` only |
| `max_add_profiles` | The most profiles `documents add` may try for one document; default `5`, at most `50` | `defaults` only |
| `keep_runs_for_days` | How many days a failed run stays; default `30` | `defaults` only |
| `keep_successful_runs_for_days` | How many days a successful run stays; default `7` | `defaults` only |
| `runs_size_limit_mb` | The most the run log may hold; the oldest successful runs go first; default `200` | `defaults` only |
| `google_client_id` | Your own Google Desktop app's client ID, used by `session start` instead of WireCat's; its secret comes from `WCDRIVE_GOOGLE_CLIENT_SECRET`, never this file. Only you change it at a terminal: an agent over MCP is refused | A profile or `defaults` |
| `picture_search` | `true` finds Drive images by what they show: sync downloads each image (up to 250 MB) and search returns `pictures`; default `false` | A profile only |
| `transcripts` | Google Meet transcripts and Gemini notes: `include` imports them wherever they sit, `exclude` leaves them out even inside a chosen folder, `skip` or unset leaves them alone; see [usage](usage.md#meet-transcripts-and-gemini-notes) | A profile only |
| `transcript_words` | The words in a document's name that make it a transcript, replacing the built-in list (`Transcript`, `Notes by Gemini` and their Russian and Spanish forms) | A profile only |
| `models.memories.provider` | AI provider for explicitly requested memory extraction | A profile or `defaults` |
| `models.memories.model` | The provider's model identifier | A profile or `defaults` |
| `models.memories.base_url` | Optional endpoint for the configured provider | A profile or `defaults` |

The commands manage account details separately: `session start` records identity and credential
storage, and `folders add`/`folders remove` change selected roots. Do not put access tokens or
provider API keys in the settings file.

## Change and check a value

```text prompt
Use drive CLI with profile personal. Show the saved settings and explain which actions they allow.
Set remote file operations to read-only, keeping local indexing and notes available.
Show the saved change; do not change Google files.
```

For manual use:

```sh
drive config show --json
drive personal config set permissions.files '"readonly"'
drive personal config set permissions.documents '"readonly"'
drive config show --json
```

These permissions restrict the live file/Doc command families. Local sync and local notes use
separate keys. A change set to `ask` asks first in a terminal. Over MCP nobody is there to answer, so it runs
without asking: set a key to `readonly` or `deny` to stop an agent. `--read-only` is broader: it also blocks local changes, so do not use it when
you want to import or tag documents. Inspect the [command reference](commands.md) and
[data permissions](security.md) before choosing broader rules.

`config set` changes the selected profile unless you add `--defaults`. For example:

```sh
drive personal config set permissions.files '"readonly"' --defaults
drive work config set permissions.files '"deny"'
drive config show --json
```

The first line changes the shared default; the second overrides it for `work`.
The final command prints both configuration sections, not a merged list of effective values, and under `settings`
each setting of `defaults` with its value, its default and whether the file sets it.

`drive config migrate` writes each setting `defaults` lacks at its default, so you see and edit them all in the file.
Your values, their order and keys drive does not know stay as they are; no profile is created. Every write drive
makes to the file, `config set` and `folders add` included, adds them too; `config unset` does not put back the
setting it removed.

`drive personal config set picture_search true` turns picture search on for `personal` only.
Download the shared local `clip-b32` model first (about 160 MB), then use queries in English. The download needs no
profile or sign-in:

```sh
drive images models download clip-b32
```

`drive personal config set max_text_chars 500000` makes sync skip longer files with that reason; a
file skipped for its length is read again on the next sync after the limit is raised.
The profile is the first word, or `WCDRIVE_PROFILE`. Nothing else picks one: a missing profile is an error that lists
the profiles here.

`config unset` removes one setting: `drive personal config unset max_text_chars`, or
`drive config unset --defaults permissions.files` for the defaults.

## Fix a problem in the file

Every command other than `config` and `doctor` refuses a configuration file with a problem: a key drive does not
know, a value of the wrong type, a permission that names no command, or text that is not JSON. The refusal names
the first problem and the command that removes it. `drive doctor --json` lists every problem under
`config.issues`; each has a `kind`, the `file`, the `profile` and `key` it is in, a `what` that says what the value
has to be (never what it was), and a `fix` you can run exactly as written:

```sh
drive doctor --json
drive personal config unset colour
```

A problem with no `fix` (text that is not JSON, or a missing `principal` or `storage`) is corrected by editing the
file. `config show`, `config set` and `config unset` keep working on a file that is valid JSON but has problems:
`show` names each one with its fix, and `set` refuses only a change that adds a problem.

## Keep the file private

drive saves `config.json` so that only you can read it (`0600`), in a folder only you can enter (`0700`). A file
saved by an older drive, or a folder made by hand, may be open to other users of the computer. `drive doctor`
lists such a file or folder under `files.problems` (`path`, `mode`, `want`) and prints the `chmod` that fixes it:

```sh
drive doctor
chmod 600 '/home/me/.config/drive-cli/config.json'
```

Windows is not checked: it has no such modes.

## Environment variables

These values apply to the process that runs `drive`; they are not saved by `config set`.

| Variable | Purpose |
| --- | --- |
| `WCDRIVE_TIMEOUT` | Whole-command deadline, like `--timeout` (`500ms`, `30s`, `2m`); the default is 30 seconds |
| `WCDRIVE_READ_ONLY` | Set to anything but `0` or empty: every command refuses changes, local or on Google, with exit 5, as `--read-only` does |
| `WCDRIVE_PROFILE` | Name the profile when the command line does not start with one |
| `WCDRIVE_PROFILE_LOCK` | Pin the process to one profile: a first word or `WCDRIVE_PROFILE` naming any other profile is refused with exit 5; with no profile named, the locked one is used |
| `WCDRIVE_CONFIG_DIR` | Move `config.json` and the associated credential namespace |
| `WCDRIVE_STATE_DIR` | Move snapshots and checkpoints |
| `WCDRIVE_CACHE_DIR` | Move the tool cache; this does not move document snapshots |
| `MESSAGING_STORE` | Select the shared database file instead of the default WireCat database |
| `WIRECAT_STATE_DIR` | Move the WireCat folder that holds the shared database and local search models (default `~/.local/share/WireCat/`) |
| `WCDRIVE_GOOGLE_CLIENT_ID`, `WCDRIVE_GOOGLE_CLIENT_SECRET` | Use your own Desktop OAuth application instead of WireCat's included app; set the ID before supplying its secret. The ID wins over `google_client_id`; the secret also goes with `--client-id` and `google_client_id` |
| `WCDRIVE_MODELS_MEMORIES_PROVIDER`, `WCDRIVE_MODELS_MEMORIES_MODEL`, `WCDRIVE_MODELS_MEMORIES_BASE_URL` | Override optional AI extraction choices for this process |
| `WCDRIVE_OPENAI_API_KEY`, `WCDRIVE_ANTHROPIC_API_KEY` | Supply the selected provider's credential; the corresponding unprefixed API-key variable is also accepted |

Use the same directory overrides during sign-in and later commands: changing paths can also
change which keyring entry the CLI sees. Model preparation and embedding must use the same
`WIRECAT_STATE_DIR` when it is overridden.

## Options for one command

| Option | Effect for this invocation |
| --- | --- |
| the first word `NAME` | Select the Google account profile; there is no `--profile` option |
| `--offline` | Refuse Google requests, sync and AI extraction; answer cached operations |
| `--read-only` | Refuse both local and remote mutations |
| `--permission KEY=LEVEL` | Tighten a command permission for this run; a level looser than the profile's or a built-in default is refused |
| `--dry-run` | Validate and preview a supported operation without acting |
| `--json`, `--jsonl` | Select structured output; `--json=id,name` keeps only those fields; MCP answers show control characters visibly |
| `--timeout DURATION`, `--max-output-bytes N` | Bound the command deadline and buffered output |
| `--record`, `--no-record` | Keep this run in `drive runs list`, with the command as typed and secrets hidden, or keep nothing even when it fails |

These flags are not file settings. Command-specific options such as `search --limit` and
`sync --limit` are described with their commands. Permission overrides take priority over profile
permissions, then shared defaults. A process-wide `WCDRIVE_READ_ONLY=1` remains a restriction even when a
permission says `allow`. AI environment overrides take priority over profile/default model choices.

## Optional AI extraction

Configure extraction once, then preview the result before saving memories:

```sh
drive personal config set models.memories.provider '"openai"'
drive personal config set models.memories.model '"YOUR_MODEL_ID"'
drive config show --json
```

Replace `YOUR_MODEL_ID` with the provider's identifier. Supply its key through the environment;
do not paste it into an agent conversation. Extraction sends selected cached text to that
provider. Local keyword search and local embeddings are separate and do not need an AI API key.
See [memory extraction](recipes.md#remember-a-source-backed-decision) for review and saving.

<a id="share-a-store-deliberately"></a>

## Shared documents and messages

`drive` uses the WireCat database that `wcat`, Telegram and MAX use. Imported documents can appear
in their local searches, with the Google URL and last Google edit time. A successful sync records
the selected `drive` profile alongside its imported collection. `drive` search reads that selected
Google account; combined searches in other tools can cover multiple stored sources.
Snapshots and checkpoints remain under `WCDRIVE_STATE_DIR`; `MESSAGING_STORE` selects the database.
Sharing storage does not share sign-ins or Google permissions.

When moving from an older separate database, `drive` rebuilds document references from local
snapshots and retains the original file. An interrupted rebuild can be retried. If snapshots are
missing, run `drive personal sync --rescan` to fetch the selected sources again.

`drive` stops if the previous database contains annotations that would be left behind. To continue
using them, set `MESSAGING_STORE` to the previous database path; do not delete it. Transfer of owner
annotations between databases is not automatic.

Continue with [linking documents to people and projects](recipes.md#link-a-document-to-a-person-or-project).
