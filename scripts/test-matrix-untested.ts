import { createProgram } from "./command-program.ts"

const GENERATED =
  "generated from Google's discovery documents; src/alignment.test.ts checks every operation's flags against them " +
  "and `api call` drives the shared executor"

const MCP_SERVER =
  "starts or signals a background `mcp serve --http` process; cli-core's mcp-server-command tests cover it with a fake " +
  "system, and mcp-http.test.ts checks this CLI's `mcp server status` against a running server"

type Node = { name(): string; commands: readonly Node[]; options: readonly { long?: string }[] }
const api = (createProgram() as unknown as Node).commands.find((command) => command.name() === "api")
const generatedOptions = [
  ...new Set(
    (api?.commands ?? [])
      .filter((command) => !["list", "show", "call"].includes(command.name()))
      .flatMap((command) => command.options.map((option) => option.long ?? "")),
  ),
].filter((name) => name && name !== "--help")

const SHARED_MCP = "cli-core's appMcpCommand; its app-mcp-command tests drive it"
const SHARED_REPORTS = "cli-core's appDoctorCommand; its app-mcp-command test creates and shows a report"
const SHARED_GLOBAL = "cli-core's global option, read by its program; its program tests drive it"

export const UNTESTED: { command: string; option?: string; reason: string }[] = [
  {
    command: "store migrate",
    option: "--no-backup",
    reason: "cli-core's storeMigrateCommand; its store-maintenance tests skip and take the backup",
  },
  { command: "doctor reports show", reason: SHARED_REPORTS },
  { command: "doctor reports create", reason: SHARED_REPORTS },
  { command: "doctor reports create", option: "--run", reason: SHARED_REPORTS },
  { command: "doctor reports create", option: "--output", reason: SHARED_REPORTS },
  {
    command: "doctor",
    option: "--online",
    reason: "connects to Google and npm; cli-core's appDoctorCommand, whose app-mcp-command tests drive --online",
  },
  ...[undefined, "--allow-writes", "--permission"].map((option) => ({
    command: "mcp add",
    ...(option ? { option } : {}),
    reason: `writes Codex's or Claude Code's own MCP settings; ${SHARED_MCP}`,
  })),
  ...[undefined, "--permission"].map((option) => ({
    command: "mcp check",
    ...(option ? { option } : {}),
    reason: `starts the installed drive as a child process, as the agent would; ${SHARED_MCP}`,
  })),
  ...["--verbose", "--trace", "--no-input", "--max-input-bytes", "--brief", "--full"].map((option) => ({
    command: "",
    option,
    reason: SHARED_GLOBAL,
  })),
  {
    command: "doctor",
    option: "--online",
    reason: "asks npm for the newest version; cli-core's app-doctor-command tests drive it, and it was run by hand",
  },
  {
    command: "sync",
    option: "--embed",
    reason:
      "hidden and kept only so old scripts still run: every sync embeds without it; src/sync.test.ts checks that a " +
      "plain sync embeds until its deadline, and src/store.test.ts that a missing meaning model is named",
  },
  {
    command: "",
    option: "--dry-run",
    reason: "drive previews in its own hook, before cli-core logs the parsed words; src/dry-run.test.ts checks it",
  },
  {
    command: "account remove",
    option: "--dry-run",
    reason:
      "drive previews in its own hook, so cli-core's own list of what would go is not reached; src/account-remove.test.ts checks the preview",
  },
  { command: "api *", reason: GENERATED },
  ...generatedOptions.map((option) => ({ command: "api *", option, reason: GENERATED })),
  ...["--client-file", "--no-browser", "--grant"].map((option) => ({
    command: "session start",
    option,
    reason:
      "a finished sign-in goes through Google's consent page and the OS keyring; src/profiles.test.ts drives it " +
      "only to a declined consent",
  })),
  {
    command: "session start",
    option: "--answer-stdin",
    reason: "cli-core's oauthSessionCommand; its oauth-session tests answer the redirect on stdin",
  },
  {
    command: "session status",
    option: "--check",
    reason: "asks Google whose the sign-in is; cli-core's oauth-session tests drive it with a fake service",
  },
  ...[undefined, "--port", "--public-url"].map((option) => ({
    command: "mcp server start",
    ...(option ? { option } : {}),
    reason: MCP_SERVER,
  })),
  {
    command: "models download",
    option: "--accept-terms",
    reason: "downloads a model from Hugging Face; cli-core tests the download, src/help.test.ts the --offline refusal",
  },
  ...[undefined, "--payload", "--offline"].map((option) => ({
    command: "models add",
    option,
    reason: "fetches a model's files from Hugging Face; the command is cli-core's (model-catalogue-command)",
  })),
  {
    command: "images models download",
    reason: "downloads a model from Hugging Face; cli-core's downloadImageModel is tested there",
  },
  {
    command: "guide",
    reason: "cli-core's command, printed to the process's stdout; src/help.test.ts runs checkGuide on every scenario",
  },
  {
    command: "",
    option: "--help-all",
    reason: "Commander answers before any command runs, so the trace never sees it; src/help.test.ts checks it",
  },
  {
    command: "",
    option: "--version",
    reason: "Commander answers before any command runs, so the trace never sees it; `pnpm version:check` checks it",
  },
]
