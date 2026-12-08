import { join } from "node:path"
import { CliError } from "@wirecat/cli-base"
import {
  CEILING_KEY,
  ceilingRefusal,
  guardedWrite,
  LEVELS,
  type Level,
  layerPermissions,
  levelFor,
  newOperationId,
  RecipientList,
  readOnlyLockOf,
  readOnlyRefusal,
  SendJournal,
  sendGuard,
  setupCeilingSource,
  setupPermissionCeiling,
} from "@wirecat/cli-core"
import { inspectConfig, paths, refusal } from "./config.js"
import { DRIVE_APP } from "./identity.js"
import { DEFAULT_LEVELS as defaults, permissionNames } from "./policy-keys.js"
import { VERSION } from "./version.js"

export { DEFAULT_LEVELS, methodPolicyKeys, permissionKeys, permissionNames } from "./policy-keys.js"
export { DRIVE_APP }

export interface PolicyFlags {
  offline?: boolean
  permission?: string[]
  readOnly?: boolean
  yes?: boolean
  allowDangerous?: boolean
  dryRun?: boolean
  /**
   * Changes nothing in Google (`changesSource` is false: a sync, a download, tags, notes): a `readonly` level lets it
   * run, as cli-core's `readonly` and `drive_read` do; `deny`, `--read-only` and the read-only lock do not.
   */
  staysLocal?: boolean
  /**
   * Writes nothing this run though its effects say it may (`files download` without `--output`): the read-only lock
   * and `--read-only` let it read.
   */
  writesNothing?: boolean
  /** The keys this program checks (`permissionKeys`); with them, a permission naming no command is refused. */
  permissionKeys?: Set<string>
}
const ORDER: Record<Level, number> = { deny: 0, readonly: 1, ask: 2, allow: 3 }

const overridesOf = (entries: readonly string[] = []): Record<string, Level> => {
  const levels: Record<string, Level> = {}
  for (const entry of entries) {
    const [key = "", level = "", extra] = entry.split("=")
    if (!/^[a-z][a-z-]*(\.[a-zA-Z][a-zA-Z-]*)*$/.test(key) || !(LEVELS as readonly string[]).includes(level) || extra)
      throw new CliError(
        "validation_error",
        "--permission takes a command path and level, e.g. files.trash=deny (deny, readonly, ask, allow)",
      )
    levels[key] = level as Level
  }
  return levels
}

/**
 * The profile's levels with `--permission` laid over them. A flag only tightens: one that would loosen the
 * profile, a built-in default or a key under it is refused, so an agent cannot add its way past the owner's
 * settings. With `flags.permissionKeys`, a permission that names no drive command is refused, rather than ignored.
 */
export const policySettings = (env: NodeJS.ProcessEnv, profile: string, flags: PolicyFlags = {}) => {
  const keys = flags.permissionKeys
  const names = keys && permissionNames(keys)
  const { config, issues } = inspectConfig(env, names)
  const [first] = issues
  if (first)
    throw first.kind === "unknown_permission"
      ? new CliError("configuration_error", refusal(issues).message, {
          reason: "policy.unknown-key",
          permission: first.key?.slice("permissions.".length),
        })
      : refusal(issues)
  const own = config.profiles[profile]
  const overrides = overridesOf(flags.permission)
  if (names)
    for (const key of Object.keys(overrides))
      if (!names.has(key))
        throw new CliError(
          "validation_error",
          `--permission names ${key}, which is no drive command; see drive commands`,
          {
            reason: "policy.unknown-key",
            permission: key,
          },
        )
  const saved = layerPermissions([
    ["profile", own?.permissions],
    ["defaults", config.defaults?.permissions],
  ]).levels
  for (const [key, level] of Object.entries(overrides)) {
    const under = [...Object.keys(saved), ...Object.keys(defaults)].filter((named) => named.startsWith(`${key}.`))
    const lifted = [key, ...under].find((named) => ORDER[level] > ORDER[levelFor(saved, named, defaults).level])
    if (lifted !== undefined)
      throw new CliError(
        "validation_error",
        `--permission ${key}=${level} would loosen ${lifted} from ${levelFor(saved, lifted, defaults).level}; ` +
          "it only tightens — change the profile's permissions to loosen it",
        { reason: "policy.flag-loosens", permission: lifted },
      )
  }
  const { levels } = layerPermissions([
    ["flags", overrides],
    ["profile", own?.permissions],
    ["defaults", config.defaults?.permissions],
  ])
  const lock = readOnlyLockOf(DRIVE_APP, env)
  // The shared write switches, for every tool and for drive: no profile goes above them.
  const ceiling = setupPermissionCeiling(env, DRIVE_APP.command)
  return {
    levels: ceiling ? { ...levels, [CEILING_KEY]: ceiling } : levels,
    lock,
    ceiling,
    readOnly: lock !== undefined || ceiling === "readonly" || flags.readOnly === true,
  }
}
/** The read-only lock, for a local write that runs no policy check: a setting or other change to later runs. */
export const refuseUnderReadOnly = (env: NodeJS.ProcessEnv, what: string) => {
  const lock = readOnlyLockOf(DRIVE_APP, env)
  if (lock) throw readOnlyRefusal(lock, what)
}
export const checkPolicy = async (
  env: NodeJS.ProcessEnv,
  profile: string,
  key: string,
  mutates: boolean,
  flags: PolicyFlags = {},
  ask?: (key: string) => Promise<boolean>,
) => {
  const { levels, readOnly, lock, ceiling } = policySettings(env, profile, flags)
  const { level } = levelFor(levels, key, defaults)
  if (mutates && !flags.writesNothing && lock) throw readOnlyRefusal(lock, "change local or Google data")
  const staysLocal = flags.staysLocal === true && flags.readOnly !== true
  if (mutates && !staysLocal && ceiling === "readonly" && level !== "deny" && flags.readOnly !== true)
    throw ceilingRefusal(key, DRIVE_APP.command, setupCeilingSource(env, DRIVE_APP.command))
  // Left for a run that writes nothing: only the setup ceiling, which is a level, not a lock.
  const shut = flags.writesNothing ? readOnly && lock === undefined && flags.readOnly !== true : readOnly
  if (level === "deny" || (mutates && !staysLocal && (shut || level === "readonly")))
    throw new CliError("permission_error", "profile policy refuses this operation", {
      reason: "policy.denied",
      permission: key,
    })
  if (mutates && level === "ask" && !flags.dryRun) {
    const destructive = defaults[key] === "ask"
    if (destructive ? flags.allowDangerous : flags.yes) return
    if (ask && (await ask(key))) return
    throw new CliError(
      "confirmation_required",
      destructive
        ? "this deletion requires --allow-dangerous or an explicit permission"
        : "profile policy requires --yes or confirmation",
      { reason: "policy.confirm", permission: key },
    )
  }
}
export const guardedGoogleWrite = async <T>(
  env: NodeJS.ProcessEnv,
  profile: string,
  key: string,
  act: () => Promise<T>,
  flags: PolicyFlags = {},
  ask?: (key: string) => Promise<boolean>,
  operationId = newOperationId(),
): Promise<T> => {
  const settings = policySettings(env, profile, flags)
  const guard = sendGuard({
    profile,
    command: "drive",
    readOnlyLock: settings.lock ?? (settings.readOnly ? "profile" : undefined),
    permissions: settings.levels,
    permissionDefaults: defaults,
    ask: async (permission) => checkPolicy(env, profile, permission, true, flags, ask),
    sendsPerHour: Number.MAX_SAFE_INTEGER,
    journal: new SendJournal(join(paths(env).state, "sends", `${profile}.jsonl`), {
      service: "drive",
      version: VERSION,
    }),
    recipients: new RecipientList(join(paths(env).state, "recipients", `${profile}.json`), "drive"),
    warn: () => {},
  })
  return guardedWrite(guard, { chatId: null, kind: "edit", key, operationId }, act)
}
