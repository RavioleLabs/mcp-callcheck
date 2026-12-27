import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as read } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { audit, exitCode, formatReport } from '../src/index.mjs';
const [before, after, calls, compatible] = ['before', 'after', 'calls', 'compatible'].map((k) =>
  JSON.parse(read('examples/' + k + '.json')),
);
const single = (schema) => [{ name: 'find', inputSchema: { type: 'object', ...schema } }];
const fixture = (args = {}) => [{ name: 'find', arguments: args }];
const cli = (...args) => spawnSync(process.execPath, ['bin/cli.mjs', ...args], { encoding: 'utf8' });
test('detects changed requirements, removals and two real regressions', () => {
  const r = audit(before, { jsonrpc: '2.0', id: 10, result: after }, calls);
  assert.deepEqual(r.summary, { calls: 3, passed: 1, regressions: 2, invalidBefore: 0, newlyValid: 0 });
  assert.deepEqual(r.changed, [
    { tool: 'draw_circle', requiredAdded: ['diameter'], requiredRemoved: [] },
  ]);
  assert.deepEqual(r.removed, ['export_svg']);
  assert.deepEqual(r.added, ['save_svg']);
  assert.equal(r.results[0].next[0].rule, 'required');
  assert.equal(r.results[1].next[0].rule, 'missingTool');
  assert.equal(exitCode(r), 1);
  assert.match(formatReport(r), /now required: diameter/);
});
test('additional tools do not break previous calls', () => {
  const r = audit(before, compatible, calls);
  assert.equal(r.summary.passed, 3);
  assert.equal(exitCode(r, true), 0);
});
test('distinguishes unusable baselines and newly valid examples', () => {
  const r = audit(after, before, [...calls, { name: 'typo' }]);
  assert.equal(r.summary.invalidBefore, 1);
  assert.equal(r.summary.newlyValid, 2);
  assert.equal(r.summary.regressions, 0);
  assert.equal(exitCode(r), 2);
});
test('catalog-only mode reports changes without claiming a passing example', () => {
  const r = audit(single({}), single({ required: ['x'] }));
  assert.deepEqual(r.untested, ['find']);
  assert.equal(exitCode(r), 0);
  assert.equal(exitCode(r, true), 1);
  assert.equal(exitCode(audit(before, after)), 1);
});
test('handles nested schemas, internal references and format annotations', () => {
  const schema = {
    properties: { line: { $ref: '#/$defs/row' } },
    $defs: {
      row: {
        type: 'object',
        properties: { cost: { type: 'integer', minimum: 1 }, date: { type: 'string', format: 'date' } },
      },
    },
  };
  const r = audit(single({}), single(schema), fixture({ line: { cost: 0, date: 'not-checked' } }));
  assert.equal(r.results[0].next[0].path, '/line/cost');
  assert.equal(r.results[0].next.length, 1);
});
test('supports explicit dialects', () => {
  for (const dialect of [
    'http://json-schema.org/draft-07/schema#',
    'https://json-schema.org/draft/2019-09/schema',
    'https://json-schema.org/draft/2020-12/schema',
  ]) {
    const r = audit(single({}), single({ $schema: dialect, required: ['count'] }), fixture());
    assert.equal(r.summary.regressions, 1);
  }
});
test('uses the 2020-12 default and respects unevaluatedProperties', () => {
  assert.equal(
    audit(single({}), single({ unevaluatedProperties: false }), fixture({ n: 1 })).summary.regressions,
    1,
  );
});
test('does not coerce values, fill defaults or expose input objects in reports', () => {
  const args = { private: 'SYNTHETIC_VALUE', count: '4' };
  const r = audit(
    single({}),
    single({ properties: { count: { type: 'number' }, extra: { default: 8 } } }),
    fixture(args),
  );
  assert.equal(r.summary.regressions, 1);
  assert.deepEqual(args, { private: 'SYNTHETIC_VALUE', count: '4' });
  assert(!JSON.stringify(r).includes('SYNTHETIC_VALUE'));
});
test('rejects partial, duplicate, malformed and unresolved catalogs', () => {
  for (const invalid of [
    { ...before, nextCursor: '2' },
    [...before.tools, ...before.tools],
    null,
    [{ name: 'bad' }],
    single({ $schema: 'other' }),
    single({ properties: { x: { $ref: 'https://example.invalid/s.json' } } }),
    single({ required: 1 }),
  ])
    assert.throws(() => audit(invalid, after));
  for (const invalid of [null, [null], [{ method: 'tools/list' }], fixture(null)])
    assert.throws(() => audit(before, after, invalid));
});
test('ignores object key order, handles reserved object names and treats missing arguments as {}', () => {
  const a = [{ name: 'constructor', inputSchema: { type: 'object', properties: {} } }];
  const b = [{ name: 'constructor', inputSchema: { properties: {}, type: 'object' } }];
  const r = audit(a, b, [{ name: 'constructor' }]);
  assert.equal(exitCode(r, true), 0);
  assert.equal(r.summary.passed, 1);
});
test('CLI can fail a check and still print a valid JSON report', () => {
  const a = cli('--demo', '--json');
  assert.equal(a.status, 1);
  assert.equal(JSON.parse(a.stdout).summary.regressions, 2);
  assert.equal(cli('--help').status, 0);
  assert.equal(cli('examples/before.json', 'examples/compatible.json', 'examples/calls.json').status, 0);
  assert.equal(cli('examples/before.json', 'missing.json').status, 2);
  assert.equal(cli('examples/before.json', 'examples/calls.json').status, 2);
});
