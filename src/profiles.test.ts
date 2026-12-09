import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { captureStreams, memoryKeyring } from "@wirecat/cli-base"
import type { Command } from "commander"
import { describe, expect, it, vi } from "vitest"
import { readConfig, writeConfig } from "./config.js"

import { commandResult, testProgram as createProgram, fixture } from "./testing.js"

describe("explicit account selection", () => {
  it("refuses omitted profiles before providers and stores", async () => {
    const f = fixture()
    const config = readConfig(f.env)
    config.profiles.work = {
      ...{ principal: "synthetic-principal", roots: ["root"], storage: "keyring" as const },
      principal: "other-account",
    }
    writeConfig(f.env, config)
    const source = vi.fn(async () => f.source)
    const index = vi.fn(async () => f.index)
    const request = vi.fn(async () => ({}))
    for (const args of [
      ["status"],
      ["sync"],
      ["search", "budget"],
      ["session", "start"],
      ["files", "get", "doc-a"],
      ["api", "drive-files-get", "--file-id", "doc-a"],
    ]) {
      await expect(
        createProgram({
          env: f.env,
          source,
          index,
          api: { call: request },
          streams: captureStreams(),
        }).parseAsync(args, { from: "user" }),
      ).rejects.toMatchObject({
        code: "validation_error",
        message: expect.stringContaining("name a profile: drive <profile>"),
        details: { profiles: ["default", "work"] },
      })
    }
    expect(source).not.toHaveBeenCalled()
    expect(index).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
  it("uses only the named profile, supports MAX names and has no --profile option", async () => {
    const f = fixture()
    const config = readConfig(f.env)
    config.profiles["Personal.Account_2"] = {
      ...{ principal: "synthetic-principal", roots: ["root"], storage: "keyring" as const },
      roots: ["personal-root"],
    }
    writeConfig(f.env, config)
    for (const [args, env] of [
      [["Personal.Account_2", "folders", "list"], f.env],
      [["folders", "list"], { ...f.env, WCDRIVE_PROFILE: "Personal.Account_2" }],
    ] as const) {
      const streams = captureStreams()
      await createProgram({ env, streams }).parseAsync([...args], { from: "user" })
      expect(commandResult(streams.stdout.join("")).items).toEqual([{ id: "personal-root" }])
    }
    for (const args of [
      ["--profile", "default", "status"],
      ["default", "--profile=other", "status"],
    ])
      await expect(
        createProgram({ env: f.env, streams: captureStreams() }).parseAsync(args, { from: "user" }),
      ).rejects.toThrow("unknown option '--profile")
    await expect(
      createProgram({ env: f.env, streams: captureStreams() }).parseAsync(["../escape", "status"], { from: "user" }),
    ).rejects.toThrow("profile name")
  })
  it("pins the process to WCDRIVE_PROFILE_LOCK and refuses any other profile", async () => {
    const f = fixture()
    const config = readConfig(f.env)
    config.profiles.agent = { principal: "synthetic-principal", roots: ["agent-root"], storage: "keyring" }
    writeConfig(f.env, config)
    const env = { ...f.env, WCDRIVE_PROFILE_LOCK: "agent" }
    const run = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
      const streams = captureStreams()
      return createProgram({ env: { ...env, ...extra }, streams })
        .parseAsync(args, { from: "user" })
        .then(() => commandResult(streams.stdout.join("")))
    }
    await expect(run(["default", "folders", "list"])).rejects.toMatchObject({
      code: "permission_error",
      details: { reason: "profile.locked" },
    })
    await expect(run(["folders", "list"], { WCDRIVE_PROFILE: "default" })).rejects.toMatchObject({
      code: "permission_error",
    })
    expect((await run(["folders", "list"])).items).toEqual([{ id: "agent-root" }])
    expect((await run(["agent", "folders", "list"])).items).toEqual([{ id: "agent-root" }])
  })
  it("lists the profiles for one that does not exist, and reads all profiles without one", async () => {
    const f = fixture()
    await expect(
      createProgram({ env: f.env, streams: captureStreams() }).parseAsync(["nosuch", "folders", "list"], {
        from: "user",
      }),
    ).rejects.toMatchObject({ code: "not_found", details: { reason: "profile.unknown", profiles: ["default"] } })
    for (const args of [
      ["session", "list"],
      ["config", "show"],
    ]) {
      const streams = captureStreams()
      await createProgram({ env: f.env, streams, keyring: memoryKeyring() }).parseAsync(args, { from: "user" })
      expect(streams.stdout.join("")).toContain("default")
    }
  })
  it("refuses a setting change under WCDRIVE_READ_ONLY", async () => {
    const f = fixture()
    await expect(
      createProgram({ env: { ...f.env, WCDRIVE_READ_ONLY: "1" }, streams: captureStreams() }).parseAsync(
        ["default", "config", "set", "max_text_chars", "100"],
        { from: "user" },
      ),
    ).rejects.toMatchObject({ code: "permission_error" })
    expect(readConfig(f.env).profiles.default?.max_text_chars).toBeUndefined()
  })
  it("keeps discovery and help available without reading invalid account configuration", async () => {
    const f = fixture()
    writeFileSync(join(f.env.WCDRIVE_CONFIG_DIR as string, "config.json"), "invalid JSON")
    for (const args of [
      ["commands", "--json"],
      ["api", "show", "drive.files.get"],
      ["api", "list"],
    ])
      await createProgram({ env: f.env, streams: captureStreams() }).parseAsync(args, { from: "user" })
    const help = captureStreams()
    await createProgram({ env: f.env, streams: help }).parseAsync(["session", "start", "--help"], { from: "user" })
    expect(help.stdout.join("")).toContain("drive <profile> session start")
  })
  it("refuses a sign-in grant it does not know before opening a browser", async () => {
    const f = fixture()
    const openBrowser = vi.fn(async () => {})
    await expect(
      createProgram({ env: f.env, openBrowser, streams: captureStreams() }).parseAsync(
        ["default", "session", "start", "--grant", "write,email"],
        { from: "user" },
      ),
    ).rejects.toMatchObject({ code: "validation_error" })
    expect(openBrowser).not.toHaveBeenCalled()
  })
  it("with --json, says what it asks for, then gives the sign-in page as one open_url line before the plain one", async () => {
    const f = fixture()
    const streams = captureStreams()
    const openBrowser = vi.fn(async (url: string, _command?: Command) => {
      const back = new URL(new URL(url).searchParams.get("redirect_uri") ?? "")
      back.search = new URLSearchParams({
        error: "access_denied",
        state: new URL(url).searchParams.get("state") ?? "",
      }).toString()
      await fetch(back).catch(() => {})
    })
    await expect(
      createProgram({ env: f.env, openBrowser, streams, keyring: memoryKeyring() }).parseAsync(
        ["default", "session", "start", "--json", "--credential-storage", "file"],
        {
          from: "user",
        },
      ),
    ).rejects.toMatchObject({ details: { reason: "oauth.declined" } })
    const lines = streams.stderr.flatMap((text) => text.split("\n")).filter(Boolean)
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ event: "progress", step: "scopes" })
    const event = JSON.parse(lines[1] ?? "{}")
    expect(event).toMatchObject({ event: "open_url", url: expect.stringMatching(/^https:\/\/accounts\.google\.com\//) })
    expect(lines[2]).toBe(`Open Google sign-in: ${event.url}`)
    // The entry reads the command's --json and opens no browser for it (WC-CMD-15).
    expect(openBrowser.mock.calls[0]?.[1]?.optsWithGlobals()).toMatchObject({ json: true })
  })
})

describe("choosing the Google app (WC-SECR-25)", () => {
  const signInClient = async (env: NodeJS.ProcessEnv, args: string[]) => {
    const streams = captureStreams()
    let clientId: string | null = null
    const openBrowser = vi.fn(async (url: string) => {
      clientId = new URL(url).searchParams.get("client_id")
      const back = new URL(new URL(url).searchParams.get("redirect_uri") ?? "")
      back.search = new URLSearchParams({
        error: "access_denied",
        state: new URL(url).searchParams.get("state") ?? "",
      }).toString()
      await fetch(back).catch(() => {})
    })
    await expect(
      createProgram({ env, openBrowser, streams, keyring: memoryKeyring() }).parseAsync(
        ["work", "session", "start", "--credential-storage", "file", ...args],
        { from: "user" },
      ),
    ).rejects.toMatchObject({ details: { reason: "oauth.declined" } })
    return { clientId, stderr: streams.stderr.join("") }
  }

  it("takes --client-id, then WCDRIVE_GOOGLE_CLIENT_ID, then the profile's google_client_id, then the defaults'", async () => {
    const f = fixture()
    const config = readConfig(f.env)
    config.profiles.work = {
      principal: "synthetic-principal",
      roots: [],
      storage: "file",
      google_client_id: "profile.apps",
    }
    config.defaults = { ...config.defaults, google_client_id: "defaults.apps" }
    writeConfig(f.env, config)
    const env = { ...f.env, WCDRIVE_GOOGLE_CLIENT_SECRET: "fixture-secret" }

    expect((await signInClient(env, ["--client-id", "flag.apps"])).clientId).toBe("flag.apps")
    expect((await signInClient({ ...env, WCDRIVE_GOOGLE_CLIENT_ID: "env.apps" }, [])).clientId).toBe("env.apps")
    expect((await signInClient(env, [])).clientId).toBe("profile.apps")
    const kept = readConfig(f.env)
    expect(kept.profiles.work?.google_client_id).toBe("profile.apps")
    delete kept.profiles.work?.google_client_id
    writeConfig(f.env, kept)
    expect((await signInClient(env, [])).clientId).toBe("defaults.apps")
  })

  it("warns before the browser when the owner's app has no secret, and doctor reports the config source", async () => {
    const f = fixture()
    expect((await signInClient(f.env, ["--client-id", "flag.apps"])).stderr).toContain("WCDRIVE_GOOGLE_CLIENT_SECRET")
    expect((await signInClient(f.env, [])).stderr).not.toContain("WCDRIVE_GOOGLE_CLIENT_SECRET")

    const set = captureStreams()
    await createProgram({ env: f.env, streams: set }).parseAsync(
      ["--json", "work", "config", "set", "google_client_id", '"defaults.apps"', "--defaults"],
      { from: "user" },
    )
    const doctor = captureStreams()
    await createProgram({ env: f.env, streams: doctor }).parseAsync(["--json", "doctor"], { from: "user" })
    expect(commandResult(doctor.stdout.join("")).oauth_client).toEqual({ client: "own", source: "config" })
  })
})
