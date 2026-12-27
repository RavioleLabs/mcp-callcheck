# MCP Callcheck

**Will yesterday’s tool calls still work after an MCP server update?** Check saved arguments against both versions of a tool catalog. Run the same check in a pull request, on your laptop or from an assistant with terminal access. It never starts an MCP server or executes a tool.

```text
REMOVED  export_svg
ADDED    save_svg
CHANGED  draw_circle · now required: diameter
#1 draw_circle · regression · / must have required property 'diameter'
#2 export_svg · regression · / tool is absent
#3 draw_circle · passed
3 calls · 1 passed · 2 regressions · 0 invalid baseline calls
```

## Try a failing upgrade

Use Node.js 22+, npm and Git.

```sh
npx --yes github:RavioleLabs/mcp-callcheck#v1.0.0 --demo
```

The demo intentionally exits with code **1**. The first call used to pick a default diameter. The second refers to a removed tool. The third already supplies a valid diameter. The [compatible version](examples/compatible.json) preserves both older calls.

## Check your project

1. Save each version’s [tools/list](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) response as JSON. Combine all pages into a single `{"tools":[...]}` object. Remove the cursor once all pages have been collected.
2. Write small synthetic requests for the workflows you support. Use an array of `{ "name": "...", "arguments": {} }` objects or full JSON-RPC `tools/call` requests. Omitted arguments are treated as an empty object. See [the three example calls](examples/calls.json).
3. Run the comparison. Replace the three paths with your files.

```sh
npx --yes github:RavioleLabs/mcp-callcheck#v1.0.0 before.json after.json calls.json --json > report.json
```

| Exit code | Meaning |
| --- | --- |
| 0 | No removed tool or failed previously valid example was found. Untested changes remain possible. |
| 1 | At least one tool was removed or a valid example stopped passing. With `--strict` any existing tool’s input schema change also fails the check. |
| 2 | Invalid input, unsupported schema or a call that was already invalid in the baseline. This takes precedence over exit 1. |

When testing a newly added tool, record its first valid call **after** accepting the new catalog as your baseline. Omitting the calls file gives a catalog-only comparison. `untested` lists changed tools without a valid baseline example.

## Use from JavaScript

```sh
npm install github:RavioleLabs/mcp-callcheck#v1.0.0
```

```js
import { readFile } from 'node:fs/promises'
import { audit, exitCode } from '@raviolelabs/mcp-callcheck'

const load = async path => JSON.parse(await readFile(path, 'utf8'))
const report = audit(await load('before.json'), await load('after.json'), await load('calls.json'))
console.log(report.summary)
process.exitCode = exitCode(report)
```

## What the check covers

The comparison uses Ajv with [JSON Schema 2020-12 by default](https://modelcontextprotocol.io/specification/2025-11-25/basic). Draft 2019-09 and draft-07 can be selected explicitly. Keep references within one schema. Formats are annotations. Custom keywords are ignored. The check neither changes input values nor supplies defaults. Object keys are sorted for comparison. Array order and schema annotations can cause a strict change.

Only the catalog and examples are evaluated. Passing examples cannot prove semantic compatibility, permissions, output correctness or server availability. Use trusted schemas and sanitized examples. The report omits argument objects, but identifiers, property names and validation paths can still be sensitive.

## Run locally

```sh
npm ci
npm test
node bin/cli.mjs examples/before.json examples/compatible.json examples/calls.json
```

[MIT license](LICENSE) · [Before](examples/before.json) · [Breaking change](examples/after.json) · [Examples](examples/calls.json)
