export const READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
export const WRITE_SCOPE = "https://www.googleapis.com/auth/drive"
export const ACTIVITY_SCOPE = "https://www.googleapis.com/auth/drive.activity.readonly"
export const APPS_SCOPE = "https://www.googleapis.com/auth/drive.apps.readonly"
/** The keyring account is `oauth:google:<profile>`, the one `session start` writes. */
export const PROVIDER = "google"

export const GRANTS = ["write", "activity", "apps"] as const
export type Grant = (typeof GRANTS)[number]
export const GRANT_SCOPES: Record<Grant, string> = { write: WRITE_SCOPE, activity: ACTIVITY_SCOPE, apps: APPS_SCOPE }
/** `--grant`'s extras: write is `--access`'s, on by default. */
export const EXTRAS = ["activity", "apps"] as const satisfies readonly Grant[]

/** What saved scopes allow, in `--grant`'s words. */
export const grantsOf = (scopes: readonly string[]): Grant[] =>
  GRANTS.filter((grant) => scopes.includes(GRANT_SCOPES[grant]))

/** What the Drive scopes of a sign-in let it do; `unknown` when the saved sign-in names none. */
export const accessOf = (scopes: readonly string[]): "read" | "read-write" | "unknown" =>
  scopes.includes(WRITE_SCOPE) ? "read-write" : scopes.includes(READ_SCOPE) ? "read" : "unknown"

/**
 * The one line that signs in again with the scope a command needs. A new sign-in replaces every scope the profile
 * held, so it names the held extras too, and keeps a read-only sign-in read-only unless write is what is missing.
 */
export const signInLine = (profile: string, held: readonly string[], needed: string): string => {
  const asked = [...held, needed]
  const extras = EXTRAS.filter((grant) => asked.includes(GRANT_SCOPES[grant]))
  const read = needed !== WRITE_SCOPE && !held.includes(WRITE_SCOPE) && held.includes(READ_SCOPE)
  return [
    `drive ${profile} session start`,
    ...(read ? ["--access read"] : []),
    ...(extras.length ? [`--grant ${extras.join(",")}`] : []),
  ].join(" ")
}

/** The refusal's text: the line, and who runs it. */
export const scopeMissingMessage = (profile: string, held: readonly string[], needed: string): string =>
  `the sign-in lacks the ${grantOf(needed)} permission; to add it: ${signInLine(profile, held, needed)} — the owner ` +
  "runs it (a terminal, or WireCat Desktop); an agent shows this line and does not run it"

/** `--grant`'s word for a scope; `read` for Drive's read scope. */
export const grantOf = (scope: string): Grant | "read" =>
  GRANTS.find((grant) => GRANT_SCOPES[grant] === scope) ?? "read"
