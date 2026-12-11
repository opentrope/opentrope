import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  applyOtAlias,
  detectShell,
  formatAliasSnippet,
  inspectOtAvailability,
} from "../src/util/alias-ot"
import { loginChoices } from "../src/commands/handlers/auth/login"
import type { IntegrationInfo } from "@opencode/client"

const cliRoot = path.resolve(import.meta.dir, "..")

describe("OpenTrope CLI Entrypoints & Branding", () => {
  test("wires opentrope and otr binaries in package.json with executable scripts", async () => {
    const pkg = await Bun.file(path.join(cliRoot, "package.json")).json()
    expect(pkg.bin.opentrope).toBe("./bin/opentrope.cjs")
    expect(pkg.bin.otr).toBe("./bin/otr.cjs")

    const opentropeStat = await fs.stat(path.join(cliRoot, "bin/opentrope.cjs"))
    const otrStat = await fs.stat(path.join(cliRoot, "bin/otr.cjs"))
    expect((opentropeStat.mode & 0o111) !== 0).toBe(true)
    expect((otrStat.mode & 0o111) !== 0).toBe(true)
  })

  test("strips OpenCode vendor-locked integrations from auth login choices", () => {
    const fakeIntegrations = [
      {
        id: "opencode",
        name: "OpenCode",
        methods: [{ type: "key", label: "API Key" }],
        connections: [],
      },
      {
        id: "opencode-go",
        name: "OpenCode Go",
        methods: [{ type: "key", label: "API Key" }],
        connections: [{ type: "credential", id: "cred_1" }],
      },
      {
        id: "newapi",
        name: "NewAPI Relay Gateway",
        methods: [{ type: "key", label: "API Key" }],
        connections: [],
      },
      {
        id: "deepseek",
        name: "DeepSeek",
        methods: [{ type: "key", label: "API Key" }],
        connections: [],
      },
    ] as unknown as IntegrationInfo[]

    const choices = loginChoices(fakeIntegrations)
    expect(choices.map((c) => c.value)).toEqual(["deepseek", "newapi"])
  })
})

describe("opentrope alias-ot helper", () => {
  test("detects shell and formats shell-appropriate alias snippets", () => {
    expect(detectShell("/bin/zsh")).toBe("zsh")
    expect(detectShell("/usr/local/bin/bash")).toBe("bash")
    expect(detectShell("/opt/homebrew/bin/fish")).toBe("fish")
    expect(formatAliasSnippet("zsh")).toBe('alias ot="opentrope"')
    expect(formatAliasSnippet("bash")).toBe('alias ot="opentrope"')
    expect(formatAliasSnippet("fish")).toBe("alias ot opentrope")
  })

  test("safely detects unused ot and writes alias idempotently to zshrc and config.fish", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-alias-"))
    try {
      const zshrc = path.join(tmpDir, ".zshrc")
      await fs.writeFile(zshrc, "# user config\nexport PATH=\"$HOME/bin:$PATH\"\n")

      const check = inspectOtAvailability({ shell: "zsh", rcPath: zshrc, pathEnv: tmpDir })
      expect(check.status).toBe("available")
      expect(check.snippet).toBe('alias ot="opentrope"')

      const applied = applyOtAlias({ shell: "zsh", rcPath: zshrc, pathEnv: tmpDir })
      expect(applied.applied).toBe(true)
      const written = await fs.readFile(zshrc, "utf8")
      expect(written).toContain('alias ot="opentrope"')

      // Second run is idempotent and reports already-configured
      const second = applyOtAlias({ shell: "zsh", rcPath: zshrc, pathEnv: tmpDir })
      expect(second.applied).toBe(false)
      expect(second.alreadyConfigured).toBe(true)
      expect(second.inspection.status).toBe("already-configured")

      // Fish syntax support
      const fishCfg = path.join(tmpDir, ".config/fish/config.fish")
      const fishApplied = applyOtAlias({ shell: "fish", rcPath: fishCfg, pathEnv: tmpDir })
      expect(fishApplied.applied).toBe(true)
      expect(await fs.readFile(fishCfg, "utf8")).toContain("alias ot opentrope")
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  test("refuses to overwrite when ot exists as a PATH binary or unrelated shell alias", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-alias-conflict-"))
    try {
      // Conflict 1: executable `ot` already on PATH
      const binDir = path.join(tmpDir, "bin")
      await fs.mkdir(binDir, { recursive: true })
      const fakeOt = path.join(binDir, "ot")
      await fs.writeFile(fakeOt, "#!/bin/sh\necho other-tool\n", { mode: 0o755 })
      const zshrc1 = path.join(tmpDir, ".zshrc-bin")

      const pathConflict = applyOtAlias({ shell: "zsh", rcPath: zshrc1, pathEnv: binDir })
      expect(pathConflict.applied).toBe(false)
      expect(pathConflict.inspection.status).toBe("conflict")
      expect(pathConflict.inspection.conflictPath).toBe(fakeOt)
      expect(await Bun.file(zshrc1).exists()).toBe(false)

      // Conflict 2: existing unrelated alias in rc file
      const zshrc2 = path.join(tmpDir, ".zshrc-alias")
      const original = 'alias ot="opentracing-cli"\n'
      await fs.writeFile(zshrc2, original)

      const aliasConflict = applyOtAlias({ shell: "zsh", rcPath: zshrc2, pathEnv: tmpDir })
      expect(aliasConflict.applied).toBe(false)
      expect(aliasConflict.inspection.status).toBe("conflict")
      expect(await fs.readFile(zshrc2, "utf8")).toBe(original)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
