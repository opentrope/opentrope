#!/usr/bin/env node

process.env.OPENTROPE_CLI_NAME = process.env.OPENTROPE_CLI_NAME || "otr"
require("./opentrope.cjs")
