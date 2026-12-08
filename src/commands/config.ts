import { join } from "node:path"
import { CliError, saveConfigFile } from "@wirecat/cli-base"
import { annotate } from "@wirecat/cli-base/commands"
import {
  changeWrites,
  environmentOf,
  FETCH,
  grantsAuthority,
  isWritesSetting,
  itemOf,
  LOCAL_READ,
  LOCAL_WRITE,
  modelCatalogueCommand,
  settingRows,
  writesRows,
} from "@wirecat/cli-core"
import { type Command, Option } from "commander"
import {
  type Config,
  type ConfigFile,
  checkAddProfiles,
  checkTextLimit,
  configIssues,
  configPath,
  configuration,
  DEFAULTS_ONLY,
  inspectConfig,
  PROFILE_ONLY,
  readConfig,
  refusal,
  SETTING_NAMES,
  unknownProfile,
  withDefaults,
  writeConfig,
} from "../config.js"
import { offlineRefused } from "../errors.js"
import { DRIVE_APP, permissionNames } from "../policy.js"
import { examples } from "../registry.js"
import type { CommandContext } from "./context.js"

type Node = Record<string, unknown>
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value)
const without = (raw: unknown, at: readonly string[]): unknown => {
  const copy = structuredClone(raw)
  const parent = at.slice(0, -1).reduce<unknown>((node, key) => (isNode(node) ? node[key] : undefined), copy)
  if (isNode(parent)) delete parent[at.at(-1) as string]
  return copy
}
/** What loads, without the saved permissions no command checks: commands refuse them, so they do nothing. */
const knownOnly = (config: Config, known: ReadonlySet<string>): Config => {
  const keep = <T extends { permissions?: Record<string, unknown> | undefined }>(scope: T): T =>
    scope.permissions
      ? {
          ...scope,
          permissions: Object.fromEntries(Object.entries(scope.permissions).filter(([key]) => known.has(key))),
        }
      : scope
  return {
    ...config,
    profiles: Object.fromEntries(Object.entries(config.profiles).map(([name, profile]) => [name, keep(profile)])),
    ...(config.defaults ? { defaults: keep(config.defaults) } : {}),
  }
}

/** The path `config set` and `unset` change in a profile or the defaults: one permission key, one model field, or one setting. */
const settingAt = (key: string): string[] => {
  const [head = "", ...parts] = key.split(".")
  if (head === "permissions" && parts.length) return [head, parts.join(".")]
  return [head, ...parts]
}

const refuseUnsafe = (at: readonly string[]) => {
  if (at.some((part) => ["__proto__", "prototype", "constructor", ""].includes(part)))
    throw new CliError("validation_error", "unknown setting path")
}

export const installConfigCommands = (
  program: Command,
  { env, selected, output, streams, policyFlags, profileWord, options }: CommandContext,
) => {
  const known = () => permissionNames(policyFlags().permissionKeys ?? new Set<string>())
  /** The file as written; one that is not JSON cannot be changed by a command, only by hand. */
  const editable = () => {
    const file = inspectConfig(env, known())
    const broken = file.issues.filter((issue) => issue.kind === "invalid_json")
    if (broken.length) throw refusal(broken)
    return file
  }
  const scopeOf = (file: ConfigFile, defaults: boolean | undefined): { at: string[]; scope: string } => {
    if (defaults) return { at: ["defaults"], scope: "defaults" }
    const name = selected()
    const profiles = isNode(file.raw) && isNode(file.raw.profiles) ? file.raw.profiles : {}
    if (!isNode(profiles[name])) throw unknownProfile(name, Object.keys(profiles).sort())
    return { at: ["profiles", name], scope: name }
  }
  const switchWrites = (command: Command, setting: string, value: string | undefined, defaults?: boolean) => {
    if (defaults)
      throw new CliError("validation_error", `${setting} is for the whole computer — --defaults does not apply`)
    const changed = changeWrites(DRIVE_APP, env, setting, value, {
      agent: options.mcp,
      terminal: environmentOf(command).tty ?? process.stdin.isTTY === true,
    })
    output(itemOf(changed.result))
    streams.diagnostic(`${changed.note}\n`)
  }

  const config = annotate(program.command("config"), { effects: LOCAL_READ }).description(
    "read and change settings; credentials are kept apart",
  )
  examples(
    annotate(config.command("show"), { effects: LOCAL_READ }).description(
      "show the defaults and every profile's settings",
    ),
    ["drive config show"],
  ).action(() => {
    const file = inspectConfig(env, known())
    output(
      itemOf({
        ...(knownOnly(file.config, known()) as unknown as Node),
        settings: settingRows(file.raw, configuration.declaredSettings),
        store_settings: writesRows(DRIVE_APP, env),
      }),
    )
    for (const issue of file.issues)
      streams.diagnostic(`${issue.what}, so it is left out${issue.fix ? ` — \`${issue.fix}\` removes it` : ""}`)
  })
  examples(
    annotate(grantsAuthority(config.command("set")), { effects: LOCAL_WRITE }).description(
      "set one setting of this profile, or of the defaults",
    ),
    [
      "drive personal config set max_text_chars 100000",
      `drive personal config set permissions.files '"readonly"' --defaults`,
      `drive personal config set transcripts '"include"'`,
    ],
  )
    .argument(
      "<key>",
      "writes, writes.all, max_text_chars, picture_search, transcripts, transcript_words, google_client_id, max_add_profiles, record, record_input, keep_runs_for_days, keep_successful_runs_for_days, runs_size_limit_mb, shared AI settings, permissions.<key> or models.<purpose>.<field>",
    )
    .argument("<json-value>", "the new value, as JSON; writes and writes.all take on or off")
    .option("--defaults", "change the defaults instead of this profile")
    .action((key: string, raw: string, args: { defaults?: boolean }, command: Command) => {
      if (isWritesSetting(key)) return switchWrites(command, key, raw, args.defaults)
      const file = editable()
      const { at: scope, scope: name } = scopeOf(file, args.defaults)
      const setting = settingAt(key)
      refuseUnsafe(setting)
      const [head = "", ...parts] = setting
      if (!SETTING_NAMES.has(head))
        throw new CliError("validation_error", "config set accepts profile settings and shared AI settings")
      if (parts.length && head !== "permissions" && !(head === "models" && parts.length === 2))
        throw new CliError("validation_error", "unknown setting path")
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw new CliError("validation_error", "setting value must be JSON")
      }
      if (DEFAULTS_ONLY.has(head) && !args.defaults)
        throw new CliError("validation_error", `${head} is set for every profile at once: add --defaults`)
      if (head === "picture_search" && (args.defaults || typeof parsed !== "boolean"))
        throw new CliError("validation_error", "picture_search is true or false, set per profile")
      if (PROFILE_ONLY.has(head) && args.defaults)
        throw new CliError("validation_error", `${head} is set per profile, not in the defaults`)
      if (head === "max_text_chars") parsed = checkTextLimit(parsed)
      if (head === "max_add_profiles") parsed = checkAddProfiles(parsed)
      const at = [...scope, ...setting]
      const next: Node = isNode(file.raw) ? structuredClone(file.raw) : {}
      let node = next
      for (const part of at.slice(0, -1)) {
        if (!isNode(node[part])) node[part] = {}
        node = node[part] as Node
      }
      node[at.at(-1) as string] = parsed
      const issuesOf = (raw: unknown) => configIssues(raw, file.path, known())
      const keyed = (raw: unknown) => new Set(issuesOf(raw).map((issue) => JSON.stringify(issue)))
      const before = keyed(file.raw)
      // A problem that goes away with this one setting is the setting's own, even when the file had it already.
      const elsewhere = keyed(without(next, at))
      const added = issuesOf(next).filter(
        (issue) => !before.has(JSON.stringify(issue)) || !elsewhere.has(JSON.stringify(issue)),
      )
      if (added.length) throw refusal(added)
      saveConfigFile(file.path, withDefaults(next))
      output(itemOf({ key, updated: true, scope: name }))
    })
  examples(
    annotate(grantsAuthority(config.command("unset")), { effects: LOCAL_WRITE }).description(
      "remove one setting from this profile, the defaults or the top of the file",
    ),
    ["drive personal config unset max_text_chars", "drive personal config unset permissions.files --defaults"],
  )
    .argument("<key>", "the setting, permissions.<key> or models.<purpose>.<field>; any key, known or not")
    .option("--defaults", "change the defaults instead of this profile")
    .action((key: string, args: { defaults?: boolean }, command: Command) => {
      if (isWritesSetting(key)) return switchWrites(command, key, undefined, args.defaults)
      const file = editable()
      // The unset `doctor` gives for a problem outside any profile: reached with no profile typed.
      const root =
        !args.defaults &&
        profileWord() === undefined &&
        file.issues.some((issue) => issue.fix === `drive config unset ${key}`)
      if ((root || args.defaults) && env.WCDRIVE_PROFILE_LOCK)
        throw new CliError(
          "permission_error",
          `this process is locked to profile ${env.WCDRIVE_PROFILE_LOCK} (WCDRIVE_PROFILE_LOCK) — ${root ? key : "--defaults"} changes other profiles`,
        )
      const { at: scope, scope: name } = root ? { at: [], scope: "file" } : scopeOf(file, args.defaults)
      const at = [...scope, ...(root ? key.split(".") : settingAt(key))]
      refuseUnsafe(at)
      const next: Node = isNode(file.raw) ? structuredClone(file.raw) : {}
      const chain: Node[] = [next]
      for (const part of at.slice(0, -1)) {
        const child = chain.at(-1)?.[part]
        if (!isNode(child)) break
        chain.push(child)
      }
      const parent = chain.length === at.length ? chain.at(-1) : undefined
      const last = at.at(-1) as string
      const removed = parent !== undefined && Object.hasOwn(parent, last)
      if (parent && removed) {
        delete parent[last]
        // A section the unset leaves empty goes too, so the file keeps no `{}` for a setting that is gone.
        for (let depth = chain.length - 1; depth > 0; depth--) {
          const holder = chain[depth - 1] as Node
          const section = at[depth - 1] as string
          if (Object.keys(chain[depth] as Node).length) break
          delete holder[section]
        }
        saveConfigFile(file.path, withDefaults(next, [at.join(".")]))
      }
      output(itemOf({ key, removed, scope: name }))
    })
  examples(
    annotate(grantsAuthority(config.command("migrate")), { effects: LOCAL_WRITE }).description(
      "write each setting the file lacks at its default, keeping yours",
    ),
    ["drive config migrate"],
  ).action(() => {
    const path = configPath(env)
    const added = configuration.migrate(path)
    output(itemOf({ config_file: path, added }))
    streams.diagnostic(added.length > 0 ? `added ${added.join(", ")} to ${path}` : `${path} already has every setting`)
  })
}

export const installModelCommands = (program: Command, { env, output, streams, policyFlags }: CommandContext) => {
  const models = annotate(program.command("models"), { effects: LOCAL_READ }).description(
    "choose the memory model and download the search model",
  )
  examples(
    annotate(grantsAuthority(models.command("set")), { effects: LOCAL_WRITE }).description(
      "set the provider and model for one use",
    ),
    ["drive personal models set --provider openai --model MODEL_ID", "drive personal models set --provider off"],
  )
    .option("--purpose <purpose>", "what the model is used for", "memories")
    .addOption(
      new Option("--provider <provider>", "who runs the model, or off to use none")
        .choices(["openai", "anthropic", "off"])
        .makeOptionMandatory(),
    )
    .option("--model <model>", "model id at the provider")
    .option("--base-url <url>", "HTTP or HTTPS address of the model API, without credentials in it")
    .action((args) => {
      const config = readConfig(env)
      config.defaults ??= {}
      config.defaults.models ??= {}
      config.defaults.models[args.purpose] = {
        provider: args.provider,
        ...(args.model ? { model: args.model } : {}),
        ...(args.baseUrl ? { base_url: args.baseUrl } : {}),
      }
      writeConfig(env, config)
      output(itemOf({ purpose: args.purpose, configured: true }))
    })
  const download = async (kind: "text" | "image", id: string, acceptTerms: boolean) => {
    if (policyFlags().offline) throw offlineRefused("downloading a model needs the network")
    const { downloadImageModel, downloadTextModel } = await import("@wirecat/cli-core")
    const progress = (line: string) => {
      if (!program.opts().quiet) streams.diagnostic(line)
    }
    const { model, directory } =
      kind === "text"
        ? await downloadTextModel(id, { env, acceptTerms, progress })
        : await downloadImageModel(id, { env, progress })
    output(
      itemOf({
        id: model.id,
        kind,
        title: model.title,
        languages: model.languages,
        licence: model.licence,
        size_bytes: model.files.reduce((sum, file) => sum + file.bytes, 0),
        downloaded: true,
        path: join(directory, model.id),
      }),
    )
  }
  const sharedModels = modelCatalogueCommand(DRIVE_APP, {
    kinds: ["text"],
    env: () => env,
    output,
    diagnostic: (line) => streams.diagnostic(line),
    offline: () => policyFlags().offline === true,
  })
  // Drive's own `models set` chooses the memory provider; the shared one, which picks the embedding model, would
  // collide with it, so drive keeps its own and the choice is made from any other CLI.
  const own = new Set(models.commands.map((command) => command.name()))
  for (const command of sharedModels.commands) if (!own.has(command.name())) models.addCommand(command)
  const images = annotate(program.command("images"), { effects: LOCAL_READ }).description(
    "the local model that picture search uses",
  )
  const imageModels = annotate(images.command("models"), { effects: LOCAL_READ }).description(
    "models that read pictures, for picture search",
  )
  examples(
    annotate(imageModels.command("download"), { effects: FETCH, output: { entity: "model" } }).description(
      "download a picture model once into the folder every WireCat CLI shares",
    ),
    ["drive images models download clip-b32"],
  )
    .argument("<model>", "model id, such as clip-b32")
    .action((id: string) => download("image", id, false))
}
