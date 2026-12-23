import { afterEach, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { fallback } from "../src/service-probe"

const savedXdg = process.env["XDG_STATE_HOME"]
const savedStateDir = process.env["OPENTROPE_STATE_DIR"]

afterEach(() => {
  if (savedXdg === undefined) delete process.env["XDG_STATE_HOME"]
  else process.env["XDG_STATE_HOME"] = savedXdg

  if (savedStateDir === undefined) delete process.env["OPENTROPE_STATE_DIR"]
  else process.env["OPENTROPE_STATE_DIR"] = savedStateDir
})

test("an unset XDG_STATE_HOME resolves under the home opentrope state directory", () => {
  delete process.env["OPENTROPE_STATE_DIR"]
  delete process.env["XDG_STATE_HOME"]
  expect(fallback()).toBe(join(homedir(), ".local", "state", "opentrope", "service.json"))
})

test("an empty XDG_STATE_HOME resolves like an unset one", () => {
  delete process.env["OPENTROPE_STATE_DIR"]
  process.env["XDG_STATE_HOME"] = ""
  expect(fallback()).toBe(join(homedir(), ".local", "state", "opentrope", "service.json"))
})

test("an absolute XDG_STATE_HOME is used as the opentrope state root", () => {
  delete process.env["OPENTROPE_STATE_DIR"]
  process.env["XDG_STATE_HOME"] = "/tmp/opentrope-state"
  expect(fallback()).toBe(join("/tmp/opentrope-state", "opentrope", "service.json"))
})

test("OPENTROPE_STATE_DIR overrides XDG_STATE_HOME directly", () => {
  process.env["XDG_STATE_HOME"] = "/tmp/ignored-xdg"
  process.env["OPENTROPE_STATE_DIR"] = "/tmp/custom-opentrope-state"
  expect(fallback()).toBe(join("/tmp/custom-opentrope-state", "service.json"))
})

test("a whitespace-only OPENTROPE_STATE_DIR falls back to XDG_STATE_HOME", () => {
  process.env["OPENTROPE_STATE_DIR"] = "   "
  process.env["XDG_STATE_HOME"] = "/tmp/opentrope-state"
  expect(fallback()).toBe(join("/tmp/opentrope-state", "opentrope", "service.json"))
})
