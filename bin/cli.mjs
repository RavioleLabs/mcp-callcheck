#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { audit, formatReport, exitCode } from '../src/index.mjs';
const help = `MCP Callcheck
  mcp-callcheck before.json after.json [calls.json] [--json] [--strict]
  mcp-callcheck --demo [--json]

Check local input schemas and saved arguments without calling any tool.
--strict also fails when input schemas change without a known regression.
Exit 0: no detected regression. 1: removed tool, regression or strict change.
Exit 2: invalid input, unsupported schema or example invalid in the baseline.`;
const safe = (s) => stripVTControlCharacters(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
async function load(file, i) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    throw Error('Cannot read input ' + (i + 1));
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Invalid JSON in input ' + (i + 1));
  }
}
try {
  const { values: v, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      demo: { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(help);
  } else {
    if (v.demo && files.length) throw Error('Use --demo without file names.');
    if (v.demo)
      for (const name of ['before', 'after', 'calls'])
        files.push(new URL('../examples/' + name + '.json', import.meta.url));
    if (files.length < 2 || files.length > 3) throw Error(help);
    const inputs = await Promise.all(files.map(load));
    const result = audit(...inputs);
    console.log(v.json ? JSON.stringify(result, null, 2) : safe(formatReport(result)));
    process.exitCode = exitCode(result, v.strict);
  }
} catch (e) {
  console.error(safe(e.message));
  process.exitCode = 2;
}
