import { CliError, Credentials } from "@wirecat/cli-base"
import {
  baseContext,
  driveSessionCodec,
  environmentOf,
  googleProvider,
  itemOf,
  oauthAccount,
  oauthSessionCommand,
  outputFor,
  refuseOffline,
  renderAnswer,
  writesState,
} from "@wirecat/cli-core"
import { type Command, Option } from "commander"
import { application, configuration, paths, readConfig, writeConfig } from "../config.js"
import { DRIVE_APP } from "../identity.js"
import { permissionNames } from "../policy.js"
import {
  ACTIVITY_SCOPE,
  APPS_SCOPE,
  accessOf,
  EXTRAS,
  GRANT_SCOPES,
  GRANTS,
  type Grant,
  grantsOf,
  PROVIDER,
  READ_SCOPE,
  WRITE_SCOPE,
} from "../scopes.js"
import type { CommandContext, DriveEnvironment } from "./context.js"

const grants = (raw: string): Set<Grant> => {
  const values = raw.split(",").map((value) => value.trim())
  const unknown = values.filter((value) => !(GRANTS as readonly string[]).includes(value))
  if (unknown.length)
    throw new CliError("validation_error", `--grant takes ${GRANTS.join(", ")}; got ${unknown.join(", ")}`)
  return new Set(values as Grant[])
}

interface StartOptions {
  clientFile?: string
  clientId?: string
  grant?: Set<Grant>
  access?: "read" | "write"
}

const START_OPTIONS = [
  new Option("--client-file <file>", "path to your own Desktop OAuth client JSON, used instead of WireCat's"),
  new Option(
    "--client-id <id>",
    "your own Desktop OAuth client ID, used instead of WireCat's; its secret comes from WCDRIVE_GOOGLE_CLIENT_SECRET",
  ),
  new Option(
    "--access <level>",
    "write (the default): read and change Drive files and Docs; read: read them only",
  ).choices(["read", "write"]),
  new Option(
    "--grant <scopes>",
    "also ask for these permissions, comma-separated: activity (read Drive Activity history), apps (see installed " +
      "Drive apps); write is the default, kept for older commands",
  ).argParser(grants),
]

const ASKED: Record<string, string> = {
  [WRITE_SCOPE]: "read and change your Drive files (drive)",
  [READ_SCOPE]: "read your Drive files (drive.readonly)",
  [ACTIVITY_SCOPE]: "read Drive Activity history (drive.activity.readonly)",
  [APPS_SCOPE]: "see installed Drive apps (drive.apps.readonly)",
}

const askedLine = (scopes: readonly string[], widens: boolean) =>
  (widens ? "This profile was read-only; this sign-in adds write. " : "") +
  `Asking Google for: ${scopes.map((scope) => ASKED[scope] ?? scope).join(", ")}` +
  (scopes.includes(WRITE_SCOPE) ? "; read only: add --access read" : "; to allow changes: leave out --access read")

export const sessionCommand = (context: CommandContext): Command => {
  const verify = async (command: Command, accessToken: string) => {
    const fake = environmentOf<DriveEnvironment>(command).source
    const principal = await (fake
      ? fake(context.selected())
      : import("../tokens.js").then((tokens) => tokens.tokenSource(accessToken, context.signal()))
    ).then((source) => source.identity())
    // A client without a secret must not inherit the secret of the app this profile signed in with before.
    return { id: principal, account: { account: principal }, extra: { principal, clientSecret: undefined } }
  }
  const session = oauthSessionCommand({
    app: DRIVE_APP,
    resolveSettings: configuration.resolveSettings,
    providerId: PROVIDER,
    service: "Google",
    startOptions: START_OPTIONS,
    preset: async (command, steps) => {
      const { clientFile, clientId, grant = new Set(), access } = command.opts<StartOptions>()
      if (access === "read" && grant.has("write"))
        throw new CliError("validation_error", "--access read asks for no write; leave out --grant write")
      const client = application(context.env, { file: clientFile, clientId, profile: context.selected() })
      if (steps && !client.clientSecret)
        context.streams.diagnostic(
          "your Google app has no secret here, and Google refuses a Desktop app without one: set WCDRIVE_GOOGLE_CLIENT_SECRET\n",
        )
      // Only `session start` gets steps; a new sign-in replaces every scope, so it asks again for the extras held. A
      // profile enters the config only once signed in, so a first sign-in never opens the keyring here.
      const profile = context.selected()
      const signedIn = steps && Object.hasOwn(readConfig(context.env).profiles, profile)
      const { grantedScopes } = await import("../tokens.js")
      const heldScopes = signedIn ? (grantedScopes(context.env, profile, context.options.keyring) ?? []) : []
      const held = grantsOf(heldScopes)
      const widens = access === undefined && accessOf(heldScopes) === "read"
      const extras = EXTRAS.filter((extra) => grant.has(extra) || held.includes(extra))
      const scopes = [access === "read" ? READ_SCOPE : WRITE_SCOPE, ...extras.map((extra) => GRANT_SCOPES[extra])]
      if (steps) {
        if (steps.json) steps.progress("scopes", askedLine(scopes, widens))
        else context.streams.diagnostic(`${askedLine(scopes, widens)}\n`)
      }
      return { provider: googleProvider(client), scopes, rotating: false }
    },
    codec: driveSessionCodec,
    verify,
    claim: (env, profile, principal) => {
      const { profiles } = readConfig(env)
      const previous = profiles[profile]
      if (previous && previous.principal !== principal)
        throw new CliError("authentication_error", "this profile belongs to another account; use a new profile", {
          reason: "profile.wrong-account",
        })
      if (Object.entries(profiles).some(([other, row]) => other !== profile && row.principal === principal))
        throw new CliError(
          "validation_error",
          "this Google account already has a profile; reuse it to preserve source identity",
        )
    },
    legacyAccounts: (_env, profile) => [profile],
    afterSignIn: (_command, { env, profile, id }) => {
      const kept = new Credentials({ service: DRIVE_APP.appName, configDir: paths(env).config, storage: "file", env })
      // cli-base drops the file copy once a sign-in reaches the keyring, so the file holds it only when it was kept there.
      const storage = kept.read(oauthAccount(PROVIDER, profile)) ? "file" : "keyring"
      const config = readConfig(env)
      const previous = config.profiles[profile]
      config.profiles[profile] = { ...previous, principal: id, roots: previous?.roots ?? [], storage }
      writeConfig(env, config)
    },
    profiles: (env) =>
      Object.keys(readConfig(env, permissionNames(context.policyFlags().permissionKeys ?? new Set())).profiles).sort(),
  })
  // cli-core's status has no place for what the scopes allow; this is its action with `access` added.
  session.commands
    .find((command) => command.name() === "status")
    ?.action(async function (this: Command, args: { check?: boolean }) {
      const base = baseContext(this, configuration.resolveSettings)
      const { profile } = base.settings
      const environment = environmentOf<DriveEnvironment & { fetch?: typeof fetch }>(this)
      const { sessionKeeper, sessionStorage } = await import("../tokens.js")
      const answer = (item: Record<string, unknown>) => renderAnswer(this, outputFor(this), itemOf(item))
      const saved = sessionStorage(base.env, profile, base.keyring).read()
      if (!saved) return answer({ profile, state: "missing", verified: false })
      const { scopes, expiresAt, refreshExpiresAt } = saved.tokens
      const provider = accessOf(scopes)
      const state = {
        profile,
        state: "saved",
        scopes,
        access: { provider, wirecat: writesState(DRIVE_APP, base.env).on ? "on" : "off" },
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        ...(refreshExpiresAt ? { refresh_expires_at: new Date(refreshExpiresAt).toISOString() } : {}),
      }
      if (provider === "read")
        base.streams.diagnostic(
          `sign-in is read-only; for write: drive ${profile} session start — the owner runs it (a terminal, or ` +
            "WireCat Desktop); an agent shows this line and does not run it\n",
        )
      if (!args.check) return answer({ ...state, verified: false })
      refuseOffline(this, "Google")
      const keeper = sessionKeeper({
        env: base.env,
        name: profile,
        client: saved.client ?? application(base.env, { profile }),
        ...(base.keyring ? { keyring: base.keyring } : {}),
        ...(environment.signal ? { signal: environment.signal } : {}),
        ...(environment.fetch ? { fetch: environment.fetch } : {}),
      })
      const { account } = await base.run(async () => {
        const tokens = await keeper.tokens()
        if (!tokens.accessToken) throw new CliError("authentication_error", "Google returned no access token")
        return verify(this, tokens.accessToken)
      })
      answer({ ...account, ...state, verified: true })
    })
  return session
}
