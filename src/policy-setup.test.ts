import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { captureStreams } from "@wirecat/cli-base"
import { levelFor } from "@wirecat/cli-core"
import { expect, it } from "vitest"
import { checkPolicy, policySettings } from "./policy.js"
import { run } from "./program.js"
import { fixture } from "./testing.js"

it('**the shared setup answer "read only" makes every profile read-only**, over its own allow', () => {
  const f = fixture()
  const shared = mkdtempSync(join(tmpdir(), "drive-setup-"))
  writeFileSync(join(shared, "config.json"), JSON.stringify({ setup: { permissions: "readonly" } }))
  const env = { ...f.env, WIRECAT_CONFIG_DIR: shared }
  const capped = policySettings(env, "default", { permission: [] })
  expect(capped.readOnly).toBe(true)
  expect(levelFor(capped.levels, "files.trash").level).toBe("readonly")
  writeFileSync(join(shared, "config.json"), JSON.stringify({ setup: { permissions: "allow" } }))
  expect(policySettings(env, "default").readOnly).toBe(false)
})

it("**drive's own write switch off refuses a write with the line that turns it back on**", async () => {
  const f = fixture()
  const shared = mkdtempSync(join(tmpdir(), "drive-setup-"))
  writeFileSync(join(shared, "config.json"), JSON.stringify({ setup: { writes_off: ["drive"] } }))
  const env = { ...f.env, WIRECAT_CONFIG_DIR: shared }

  await expect(checkPolicy(env, "default", "files.trash", true)).rejects.toMatchObject({
    code: "permission_error",
    details: { reason: "permission.ceiling", setting: "writes" },
    message: expect.stringMatching(
      /WireCat writes are off for drive; .*; to turn them on: drive config set writes on$/,
    ),
  })
  await expect(checkPolicy(env, "default", "files.list", false)).resolves.toBeUndefined()
  writeFileSync(join(shared, "config.json"), JSON.stringify({ setup: { writes_off: ["gcal"] } }))
  expect(policySettings(env, "default").readOnly).toBe(false)
})

it("**`drive config set writes off` needs no profile**, and turning it on is the owner's, at a terminal", async () => {
  const f = fixture()
  const shared = mkdtempSync(join(tmpdir(), "drive-setup-"))
  const env = { ...f.env, WIRECAT_CONFIG_DIR: shared }
  const config = async (tty: boolean, ...args: string[]) => {
    const streams = captureStreams()
    const code = await run(["config", ...args, "--json"], { env, streams, tty })
    return { code, out: streams.stdout.join(""), err: streams.stderr.join("") }
  }

  expect((await config(false, "set", "writes", "off")).code).toBe(0)
  expect(JSON.parse(readFileSync(join(shared, "config.json"), "utf8")).setup.writes_off).toEqual(["drive"])
  expect(policySettings(env, "default").readOnly).toBe(true)
  const refused = await config(false, "unset", "writes")
  expect(refused.code).toBe(5)
  expect(refused.err).toContain("permission.owner-only")
  expect((await config(true, "unset", "writes")).code).toBe(0)
  expect(policySettings(env, "default").readOnly).toBe(false)
}, 30_000)

it("**a sign-in runs with either switch off**: it changes no Drive data", async () => {
  const f = fixture()
  const shared = mkdtempSync(join(tmpdir(), "drive-setup-"))
  const env = { ...f.env, WIRECAT_CONFIG_DIR: shared }
  for (const setup of [{ writes_off: ["drive"] }, { permissions: "readonly" }]) {
    writeFileSync(join(shared, "config.json"), JSON.stringify({ setup }))
    const streams = captureStreams()
    const code = await run(["default", "session", "start", "--dry-run", "--json"], { env, streams, tty: false })
    expect(code, streams.stderr.join("")).toBe(0)
  }
}, 30_000)
