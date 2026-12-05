'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { standaloneEnv } = require('./standalone-env.cjs');

const repo = path.resolve(__dirname, '..');
const manifest = {
  version: 1,
  repo_key: 'agent-graph-studio',
  station_env: 'WS_AGENT_GRAPH_STUDIO',
  area_id: 'graph_workspace',
};
const fakeResolver = `import json
import sys
from pathlib import Path

if sys.argv[1:4] != ["station", "agent-graph-studio", "--manifest"] or len(sys.argv) != 5:
    sys.exit("unexpected resolver arguments")
expected = json.loads('${JSON.stringify(manifest)}')
try:
    data = json.loads(Path(sys.argv[4]).read_text(encoding="utf-8"))
    if data != expected or type(data["version"]) is not int:
        raise ValueError("wrong manifest")
except (OSError, ValueError, KeyError, TypeError):
    print("WS_BAD_MANIFEST: fake manifest rejected", file=sys.stderr)
    sys.exit(2)
station_map = json.loads((Path(__file__).parents[3] / "station-map.json").read_text(encoding="utf-8"))
print(station_map[data["area_id"]])
`;

function fixture(t, { declaration = manifest, standalone = false, withResolver = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ags-station-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'fake OpcOS');
  const workspaces = path.join(root, 'workspaces');
  const packageDir = path.join(standalone ? root : tmp, 'plugin copy');
  const resolver = path.join(root, 'system', 'operations', 'lib', 'ws_resolve.py');
  fs.mkdirSync(path.dirname(resolver), { recursive: true });
  fs.mkdirSync(workspaces);
  fs.writeFileSync(path.join(root, 'system', 'AGENTS.md'), 'test root marker\n');
  if (withResolver) fs.writeFileSync(resolver, fakeResolver);

  for (const relative of ['scripts/station.cjs', 'scripts/technical.cjs', 'scripts/diagram/lib/paths.cjs']) {
    const dest = path.join(packageDir, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(repo, relative), dest);
  }
  if (declaration !== null) {
    fs.writeFileSync(path.join(packageDir, 'workspace.station.json'), JSON.stringify(declaration));
  }
  const station = path.join(workspaces, '_STUDIOS', 'agent-graph-studio');
  function mapTo(dest) {
    fs.writeFileSync(path.join(root, 'station-map.json'), JSON.stringify({ graph_workspace: dest }));
  }
  mapTo(station);

  const env = { ...standaloneEnv(), HOME: tmp, USERPROFILE: tmp };
  delete env.AGS_DIAGRAM_OUT;
  if (!standalone) Object.assign(env, { OPCOS_ROOT: root, OPCOS_WORKSPACES: workspaces });
  function node(args, input, childEnv = env) {
    const result = spawnSync(process.execPath, args, { cwd: tmp, env: childEnv, input, encoding: 'utf8' });
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    return result;
  }
  const pathsModule = JSON.stringify(path.join(packageDir, 'scripts', 'diagram', 'lib', 'paths.cjs'));
  const stationModule = JSON.stringify(path.join(packageDir, 'scripts', 'station.cjs'));
  return {
    tmp, root, workspaces, station, env, mapTo, node,
    snapshot: () => fs.readdirSync(tmp, { recursive: true }).sort(),
    technical: () => node([path.join(packageDir, 'scripts', 'technical.cjs')]),
    run: () => node(['-'], `require(${stationModule}).run('technical');`),
    outputDir: () => node(['-'], `process.stdout.write(require(${pathsModule}).defaultOutDir());`),
  };
}

for (const [name, declaration] of [
  ['missing manifest', null],
  ['string version', { ...manifest, version: '1' }],
  ['mismatched repo_key', { ...manifest, repo_key: 'other-repo' }],
  ['mismatched station_env', { ...manifest, station_env: 'WS_OTHER_REPO' }],
  ['mismatched area_id', { ...manifest, area_id: 'other_workspace' }],
]) {
  test(`station rejects ${name} without writing files`, (t) => {
    const f = fixture(t, { declaration });
    const before = f.snapshot();
    const results = [f.outputDir()];
    if (process.platform === 'win32') results.push(f.technical());
    for (const result of results) {
      assert.notEqual(result.status, 0, result.stdout);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^WS_BAD_MANIFEST: fake manifest rejected\r?\n/);
    }
    assert.deepEqual(f.snapshot(), before);
  });
}

test('station follows map changes and can find the resolver from OPCOS_WORKSPACES alone', (t) => {
  const f = fixture(t);
  const first = f.outputDir();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, path.join(f.station, 'diagrams'));

  const moved = path.join(f.workspaces, 'trạm mới');
  f.mapTo(moved);
  delete f.env.OPCOS_ROOT;
  const next = f.outputDir();
  assert.equal(next.status, 0, next.stderr);
  assert.equal(next.stdout, path.join(moved, 'diagrams'));
  const cli = path.join(repo, 'scripts', 'diagram.cjs');
  const spec = path.join(repo, 'tests', 'diagram', 'fixtures', 'tree.json');
  const build = f.node([cli, 'build', '--spec', spec, '--name', 'moved', '--json']);
  assert.equal(build.status, 0, build.stderr);
  assert.deepEqual(fs.readdirSync(path.join(moved, 'diagrams')), ['moved.html']);
  assert.equal(fs.existsSync(f.station), false);
  if (process.platform === 'win32') {
    const runnerDir = path.join(moved, '_dev', 'install-local', 'query-v1');
    fs.mkdirSync(runnerDir, { recursive: true });
    fs.writeFileSync(path.join(runnerDir, 'run-batch.cjs'), '// deliberately unpinned\n');
    const run = f.run();
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Error: runtime pin mismatch/);
  }
});

test('OPCOS_ROOT takes precedence over the parent of OPCOS_WORKSPACES', (t) => {
  const f = fixture(t);
  f.env.OPCOS_WORKSPACES = path.join(f.tmp, 'other', 'workspaces');
  const result = f.outputDir();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, path.join(f.station, 'diagrams'));
});

test('a configured OpcOS without a resolver fails without writing files', (t) => {
  const f = fixture(t, { withResolver: false });
  const before = f.snapshot();
  const results = [f.outputDir()];
  if (process.platform === 'win32') results.push(f.technical());
  for (const result of results) {
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, /WS_BAD_CONFIG/);
  }
  assert.deepEqual(f.snapshot(), before);
});

test('--out-dir and AGS_DIAGRAM_OUT bypass station resolution in that order', (t) => {
  const f = fixture(t, { withResolver: false });
  const cli = path.join(repo, 'scripts', 'diagram.cjs');
  const spec = path.join(repo, 'tests', 'diagram', 'fixtures', 'tree.json');
  const args = [cli, 'build', '--spec', spec, '--name', 'override', '--json'];
  f.env.AGS_DIAGRAM_OUT = path.join(f.tmp, 'env-output');
  const explicit = path.join(f.tmp, 'explicit-output');
  const result = f.node([...args, '--out-dir', explicit]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(explicit), ['override.html']);
  assert.equal(fs.existsSync(f.env.AGS_DIAGRAM_OUT), false);
  const fallback = f.node(args);
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.deepEqual(fs.readdirSync(f.env.AGS_DIAGRAM_OUT), ['override.html']);
});

test('standalone uses the previous paths without reading a manifest', (t) => {
  const f = fixture(t, { standalone: true, declaration: null, withResolver: false });
  const result = f.outputDir();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, path.join(f.tmp, 'OpcOS', 'workspaces', 'agent-graph-studio', 'diagrams'));
  if (process.platform === 'win32') {
    const runnerDir = path.join(f.workspaces, 'agent-graph-studio', 'install-local', 'query-v1');
    fs.mkdirSync(runnerDir, { recursive: true });
    fs.writeFileSync(path.join(runnerDir, 'run-batch.cjs'), '// deliberately unpinned\n');
    const run = f.run();
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Error: runtime pin mismatch/);
  }
});
