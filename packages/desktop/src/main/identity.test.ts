import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "OpenTrope Dev",
    appID: "com.opentrope.desktop.dev",
    appUserModelID: "com.opentrope.desktop.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "OpenTrope Beta",
    appID: "com.opentrope.desktop.beta",
    appUserModelID: "com.opentrope.desktop.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "OpenTrope",
    appID: "com.opentrope.desktop",
    appUserModelID: "com.opentrope.desktop",
  },
  {
    channel: "local",
    packaged: false,
    appName: "OpenTrope Dev",
    appID: "com.opentrope.desktop.dev",
    appUserModelID: "com.opentrope.desktop.local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "OpenTrope Dev",
    appID: "com.opentrope.desktop.dev",
    appUserModelID: "com.opentrope.desktop.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\com.opentrope.desktop.dev\\OpenTrope Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "com.opentrope.desktop.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "Com.OpenTrope.Desktop.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "com.opentrope.desktop.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "com.opentrope.desktop.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "com.opentrope.desktop.dev", installedExe)).toBe(expected)
})
