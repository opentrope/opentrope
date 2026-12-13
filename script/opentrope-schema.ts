import { mkdirSync } from "node:fs"
import path from "node:path"
import { generate } from "../packages/schema/script/config-schema.js"

const target = process.argv[2]
if (!target) {
  throw new Error("Usage: bun script/opentrope-schema.ts <output-path>")
}

const base = await generate()
const schema = {
  ...base,
  $id: "https://opentrope.com/schema/opentrope.json",
  title: "OpenTrope Configuration Schema",
}

mkdirSync(path.dirname(target), { recursive: true })
await Bun.write(target, JSON.stringify(schema, null, 2) + "\n")
console.log(`Generated OpenTrope schema at ${target}`)
