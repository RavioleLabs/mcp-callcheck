import Ajv2020 from 'ajv/dist/2020.js';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv7 from 'ajv';

const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const named = (value) => typeof value === 'string' && value.trim().length > 0;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (object(value))
    return (
      '{' +
      Object.keys(value)
        .sort(order)
        .map((k) => JSON.stringify(k) + ':' + stable(value[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
function validator(input, name) {
  if (!object(input) || input.type !== 'object')
    throw new TypeError(name + ' needs an object inputSchema');
  const dialect = input.$schema ?? 'https://json-schema.org/draft/2020-12/schema';
  if (!named(dialect)) throw new TypeError(name + ' has an invalid schema dialect');
  const key = dialect.replace(/#$/, '');
  const Engine = new Map([
    ['https://json-schema.org/draft/2020-12/schema', Ajv2020],
    ['https://json-schema.org/draft/2019-09/schema', Ajv2019],
    ['http://json-schema.org/draft-07/schema', Ajv7],
    ['https://json-schema.org/draft-07/schema', Ajv7],
  ]).get(key);
  if (!Engine) throw new TypeError(name + ' uses an unsupported schema dialect');
  const schema =
    Engine === Ajv7 ? { ...input, $schema: 'http://json-schema.org/draft-07/schema#' } : input;
  try {
    const engine = new Engine({
      strict: false,
      strictNumbers: true,
      allErrors: true,
      validateFormats: false,
      ownProperties: true,
      addUsedSchema: false,
    });
    const check = engine.compile(schema);
    if (check.$async) throw Error();
    return check;
  } catch {
    throw new TypeError(name + ' has an invalid, asynchronous or unresolved inputSchema');
  }
}
function catalog(value, side) {
  const page = value?.result ?? value;
  const tools = Array.isArray(page) ? page : page?.tools;
  if (!Array.isArray(tools)) throw new TypeError(side + ' must contain a tools array');
  if (page.nextCursor != null) throw new TypeError(side + ' is paginated. Merge all pages first.');
  const index = new Map();
  for (const [i, t] of tools.entries()) {
    if (!object(t) || !named(t.name))
      throw new TypeError(side + ' has a missing name at tool ' + (i + 1));
    if (index.has(t.name)) throw new TypeError(side + ' has a duplicate tool ' + t.name);
    index.set(t.name, {
      schema: t.inputSchema,
      test: validator(t.inputSchema, side + ' tool ' + t.name),
    });
  }
  return index;
}
function parseCall(value, i) {
  if (!object(value)) throw new TypeError('Invalid call ' + (i + 1));
  const rpc = Object.hasOwn(value, 'method');
  if (rpc && value.method !== 'tools/call')
    throw new TypeError('Expected tools/call at call ' + (i + 1));
  const params = rpc ? value.params : value;
  if (!object(params) || !named(params.name))
    throw new TypeError('Missing tool name at call ' + (i + 1));
  const args = Object.hasOwn(params, 'arguments') ? params.arguments : {};
  if (!object(args)) throw new TypeError('Expected an arguments object at call ' + (i + 1));
  return { tool: params.name, args };
}
function check(tool, args) {
  if (!tool) return [{ path: '/', rule: 'missingTool', description: 'tool is absent' }];
  if (tool.test(args)) return [];
  return tool.test.errors.map((e) => ({
    path: e.instancePath || '/',
    rule: e.keyword,
    description: e.message,
  }));
}
// Arguments are checked in memory. The returned report contains no argument objects.
export function audit(before, after, calls = []) {
  const left = catalog(before, 'Before'),
    right = catalog(after, 'After');
  if (!Array.isArray(calls)) throw new TypeError('Expected an array of calls');
  const added = [],
    removed = [],
    changed = [];
  for (const name of [...new Set([...left.keys(), ...right.keys()])].sort(order)) {
    if (!left.has(name)) {
      added.push(name);
      continue;
    }
    if (!right.has(name)) {
      removed.push(name);
      continue;
    }
    const a = left.get(name).schema,
      b = right.get(name).schema;
    if (stable(a) !== stable(b)) {
      changed.push({
        tool: name,
        requiredAdded: (b.required || []).filter((k) => !(a.required || []).includes(k)).sort(order),
        requiredRemoved: (a.required || []).filter((k) => !(b.required || []).includes(k)).sort(order),
      });
    }
  }
  const covered = new Set();
  const results = calls.map((value, i) => {
    const { tool, args } = parseCall(value, i);
    const previous = check(left.get(tool), args),
      next = check(right.get(tool), args);
    if (!previous.length) covered.add(tool);
    const status = previous.length
      ? next.length
        ? 'invalid-before'
        : 'newly-valid'
      : next.length
        ? 'regression'
        : 'passed';
    return { number: i + 1, tool, status, previous, next };
  });
  const untested = changed.map((x) => x.tool).filter((k) => !covered.has(k));
  const summary = { calls: results.length, regressions: 0, passed: 0, invalidBefore: 0, newlyValid: 0 };
  for (const row of results)
    summary[
      {
        'invalid-before': 'invalidBefore',
        'newly-valid': 'newlyValid',
        regression: 'regressions',
        passed: 'passed',
      }[row.status]
    ]++;
  return { added, removed, changed, untested, results, summary };
}
export function exitCode(report, strict = false) {
  if (report.summary.invalidBefore || report.summary.newlyValid) return 2;
  if (report.removed.length || report.summary.regressions || (strict && report.changed.length)) return 1;
  return 0;
}
export function formatReport(report) {
  const rows = [];
  for (const name of report.removed) rows.push('REMOVED  ' + name);
  for (const name of report.added) rows.push('ADDED    ' + name);
  for (const c of report.changed)
    rows.push(
      'CHANGED  ' +
        c.tool +
        (c.requiredAdded.length ? ' · now required: ' + c.requiredAdded.join(', ') : ''),
    );
  for (const r of report.results) {
    const why = r.previous.length ? r.previous : r.next;
    rows.push(
      '#' +
        r.number +
        ' ' +
        r.tool +
        ' · ' +
        r.status +
        why.map((x) => ' · ' + x.path + ' ' + x.description).join(''),
    );
  }
  for (const key of report.untested) rows.push('NO VALID BASELINE CALL  ' + key);
  const s = report.summary;
  rows.push(
    s.calls +
      ' calls · ' +
      s.passed +
      ' passed · ' +
      s.regressions +
      ' regressions · ' +
      (s.invalidBefore + s.newlyValid) +
      ' invalid baseline calls',
  );
  if (!s.calls) rows.push('Catalog comparison only. Supply a JSON call array to check saved examples.');
  return rows.join('\n');
}
