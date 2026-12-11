import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { pathToFileURL } from "url"
import { Context, Effect, Layer } from "effect"
import { Global } from "../src/global.js"

describe("global", () => {
  test("importing the module does not create directories", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-global-import-"))
    const directories = ["data", "cache", "config", "state", "tmp"].map((directory) => path.join(root, directory))
    const module = pathToFileURL(path.join(import.meta.dir, "../src/global.ts")).href
    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", `const { Global } = await import(${JSON.stringify(module)}); void Global.Path.tmp`],
      env: {
        ...process.env,
        XDG_DATA_HOME: directories[0],
        XDG_CACHE_HOME: directories[1],
        XDG_CONFIG_HOME: directories[2],
        XDG_STATE_HOME: directories[3],
        // os.tmpdir() reads TMPDIR on POSIX and TEMP on Windows.
        TMPDIR: directories[4],
        TEMP: directories[4],
        OPENTROPE_DATA_DIR: "",
        OPENTROPE_CACHE_DIR: "",
        OPENTROPE_CONFIG_DIR: "",
        OPENTROPE_STATE_DIR: "",
        OPENTROPE_TMP_DIR: "",
        OPENTROPE_TEST_HOME: "",
      },
      stderr: "pipe",
    })

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    directories.forEach((directory) => {
      expect(fs.existsSync(path.join(directory, "opentrope"))).toBe(false)
      expect(fs.existsSync(path.join(directory, "opencode"))).toBe(false)
    })
    fs.rmSync(root, { recursive: true, force: true })
  })

  test("building layerWith creates service directories and preserves an explicit tmp", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-global-layer-"))
    const directories = {
      data: path.join(root, "data"),
      config: path.join(root, "config"),
      state: path.join(root, "state"),
      log: path.join(root, "log"),
      bin: path.join(root, "bin"),
      repos: path.join(root, "repos"),
      tmp: path.join(root, "nested", "..", "tmp"),
    }

    const context = await Effect.runPromise(Effect.scoped(Layer.build(Global.layerWith(directories))))

    Object.values(directories).forEach((directory) => expect(fs.statSync(directory).isDirectory()).toBe(true))
    expect(Context.get(context, Global.Service).tmp).toBe(directories.tmp)
    fs.rmSync(root, { recursive: true, force: true })
  })

  test("building a layer with default tmp creates ONLY opentrope paths and ZERO opencode paths", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-global-layer-"))
    const directories = ["data", "cache", "config", "state", "tmp"].map((directory) => path.join(root, directory))
    const module = pathToFileURL(path.join(import.meta.dir, "../src/global.ts")).href
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        `
          import { Context, Effect, Layer } from "effect"
          const { Global } = await import(${JSON.stringify(module)})
          const context = await Effect.runPromise(Effect.scoped(Layer.build(Global.layerWith({}))))
          process.stdout.write(Context.get(context, Global.Service).tmp)
        `,
      ],
      cwd: path.join(import.meta.dir, ".."),
      env: {
        ...process.env,
        HOME: root,
        XDG_DATA_HOME: directories[0],
        XDG_CACHE_HOME: directories[1],
        XDG_CONFIG_HOME: directories[2],
        XDG_STATE_HOME: directories[3],
        // os.tmpdir() reads TMPDIR on POSIX and TEMP on Windows.
        TMPDIR: directories[4],
        TEMP: directories[4],
        OPENTROPE_DATA_DIR: "",
        OPENTROPE_CACHE_DIR: "",
        OPENTROPE_CONFIG_DIR: "",
        OPENTROPE_STATE_DIR: "",
        OPENTROPE_TMP_DIR: "",
        OPENTROPE_TEST_HOME: "",
        // Legacy OpenCode env vars MUST be ignored so official OpenCode state is never touched.
        OPENCODE_CONFIG_DIR: path.join(root, "should-not-create-opencode-config"),
        OPENCODE_TEST_HOME: path.join(root, "should-not-create-opencode-home"),
      },
      stdout: "pipe",
      stderr: "pipe",
    })

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    // The layer canonicalizes through the native realpath, which on Windows also expands 8.3 short
    // names such as RUNNER~1 that the JavaScript realpathSync leaves in place.
    expect(result.stdout.toString()).toBe(fs.realpathSync.native(path.join(directories[4], "opentrope")))
    const created = [
      path.join(directories[0], "opentrope"),
      path.join(directories[1], "opentrope", "bin"),
      path.join(directories[2], "opentrope"),
      path.join(directories[3], "opentrope"),
      path.join(directories[0], "opentrope", "log"),
      path.join(directories[0], "opentrope", "repos"),
      path.join(directories[4], "opentrope"),
    ]
    created.forEach((directory) => expect(fs.statSync(directory).isDirectory()).toBe(true))
    directories.forEach((directory) => expect(fs.existsSync(path.join(directory, "opencode"))).toBe(false))
    expect(fs.existsSync(path.join(root, "should-not-create-opencode-config"))).toBe(false)
    expect(fs.existsSync(path.join(root, "should-not-create-opencode-home"))).toBe(false)
    fs.rmSync(root, { recursive: true, force: true })
  })

  test("honors OPENTROPE_* directory overrides and ignores OPENCODE_* env vars", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-global-env-"))
    const custom = {
      home: path.join(root, "home"),
      data: path.join(root, "custom-data"),
      cache: path.join(root, "custom-cache"),
      config: path.join(root, "custom-config"),
      state: path.join(root, "custom-state"),
      tmp: path.join(root, "custom-tmp"),
    }
    const module = pathToFileURL(path.join(import.meta.dir, "../src/global.ts")).href
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        `
          const { Global } = await import(${JSON.stringify(module)})
          console.log(JSON.stringify({
            home: Global.Path.home,
            data: Global.Path.data,
            cache: Global.Path.cache,
            config: Global.Path.config,
            state: Global.Path.state,
            tmp: Global.Path.tmp,
            bin: Global.Path.bin,
            log: Global.Path.log,
            repos: Global.Path.repos,
          }))
        `,
      ],
      cwd: path.join(import.meta.dir, ".."),
      env: {
        ...process.env,
        OPENTROPE_TEST_HOME: custom.home,
        OPENTROPE_DATA_DIR: custom.data,
        OPENTROPE_CACHE_DIR: custom.cache,
        OPENTROPE_CONFIG_DIR: custom.config,
        OPENTROPE_STATE_DIR: custom.state,
        OPENTROPE_TMP_DIR: custom.tmp,
        OPENCODE_CONFIG_DIR: path.join(root, "ignored-opencode"),
        OPENCODE_TEST_HOME: path.join(root, "ignored-home"),
      },
      stdout: "pipe",
      stderr: "pipe",
    })

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(JSON.parse(result.stdout.toString())).toEqual({
      home: custom.home,
      data: custom.data,
      cache: custom.cache,
      config: custom.config,
      state: custom.state,
      tmp: custom.tmp,
      bin: path.join(custom.cache, "bin"),
      log: path.join(custom.data, "log"),
      repos: path.join(custom.data, "repos"),
    })
    fs.rmSync(root, { recursive: true, force: true })
  })
})
