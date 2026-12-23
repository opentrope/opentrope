import { resolveChannel } from "./utils"

const arg = process.argv[2]

const channel = arg === "dev" || arg === "beta" || arg === "prod" ? arg : resolveChannel()

const appId = channel === "prod" ? "com.opentrope.desktop" : `com.opentrope.desktop.${channel}`

const productName = channel === "prod" ? "OpenTrope" : `OpenTrope ${channel.charAt(0).toUpperCase() + channel.slice(1)}`

const summary = `Open-source AI fiction writing and interactive roleplay agent${channel !== "prod" ? ` (${channel})` : ""}`

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>${appId}</id>

  <metadata_license>CC0-1.0</metadata_license>
  <project_license>AGPL-3.0-only</project_license>

  <name>${productName}</name>
  <summary>${summary}</summary>

  <developer id="com.opentrope">
    <name>OpenTrope</name>
  </developer>

  <description>
    <p>
      OpenTrope is an open-source AI fiction writing and interactive roleplay workstation.
    </p>
  </description>

  <launchable type="desktop-id">${appId}.desktop</launchable>

  <content_rating type="oars-1.1" />

  <url type="bugtracker">https://github.com/opentrope/opentrope/issues</url>
  <url type="homepage">https://opentrope.com</url>
  <url type="vcs-browser">https://github.com/opentrope/opentrope</url>
</component>
`

await Bun.write(`resources/${appId}.metainfo.xml`, xml)

console.log(`Generated metainfo for ${channel} at resources/${appId}.metainfo.xml`)
