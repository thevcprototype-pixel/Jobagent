#!/usr/bin/env node
/**
 * Sets up the Browser Agent Python environment used by the agent-runner.
 *
 *   1. Locate a Python 3.11+ interpreter (PYTHON_BIN > python3.13 > python3.12 > python3.11 > python3 > python).
 *   2. Create a venv at vendor/browser-agent/.venv (idempotent).
 *   3. `pip install -e vendor/browser-agent` so the `browser_agent` package
 *      is importable inside the venv.
 *
 * Idempotent: re-running upgrades the editable install but never destroys state.
 * Skipped silently when the venv interpreter already imports browser_agent.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const vendorDir = path.join(repoRoot, 'vendor', 'browser-agent');
const venvDir = path.join(vendorDir, '.venv');
const isWin = process.platform === 'win32';
const venvPython = isWin
  ? path.join(venvDir, 'Scripts', 'python.exe')
  : path.join(venvDir, 'bin', 'python');

function ok(msg) { console.log(`  ok    ${msg}`); }
function info(msg) { console.log(`  …     ${msg}`); }
function fail(msg, hint) {
  console.error(`  FAIL  ${msg}`);
  if (hint) console.error(`        → ${hint}`);
  process.exit(1);
}

function findPython() {
  const candidates = [
    process.env.PYTHON_BIN,
    'python3.13', 'python3.12', 'python3.11', 'python3', 'python',
  ].filter(Boolean);

  for (const cmd of candidates) {
    const probe = spawnSync(cmd, ['-c',
      'import sys; print("%d.%d" % sys.version_info[:2])'
    ], { encoding: 'utf-8' });
    if (probe.status !== 0) continue;
    const version = (probe.stdout || '').trim();
    const [maj, min] = version.split('.').map(Number);
    if (maj > 3 || (maj === 3 && min >= 11)) {
      return { cmd, version };
    }
  }
  return null;
}

if (!fs.existsSync(vendorDir)) {
  fail(
    `vendor/browser-agent missing at ${vendorDir}`,
    'expected a symlink or submodule pointing at the Browser Agent project'
  );
}

const py = findPython();
if (!py) {
  fail(
    'no Python 3.11+ found on PATH',
    'install Python 3.11 or later, or set PYTHON_BIN in your shell'
  );
}
ok(`python ${py.version}  —  ${py.cmd}`);

if (!fs.existsSync(venvPython)) {
  info(`creating venv at vendor/browser-agent/.venv`);
  const make = spawnSync(py.cmd, ['-m', 'venv', venvDir], { stdio: 'inherit' });
  if (make.status !== 0) {
    fail('venv creation failed', `${py.cmd} -m venv ${venvDir}`);
  }
} else {
  ok('venv already present');
}

// Upgrade pip quietly, then editable-install the browser_agent package.
info('upgrading pip in venv');
const upgrade = spawnSync(venvPython, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip'], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (upgrade.status !== 0) {
  fail('pip upgrade failed inside the venv');
}

info('installing browser_agent (editable)');
const install = spawnSync(
  venvPython,
  ['-m', 'pip', 'install', '--quiet', '-e', vendorDir],
  { stdio: ['ignore', 'inherit', 'inherit'] }
);
if (install.status !== 0) {
  fail(
    'pip install -e vendor/browser-agent failed',
    'check the venv has network access and that pyproject.toml is intact'
  );
}

// Smoke-test the import so we fail fast if PYTHONPATH is misconfigured.
const smoke = spawnSync(venvPython, [
  '-c', 'import browser_agent; print(getattr(browser_agent, "__version__", "ok"))'
], { encoding: 'utf-8' });
if (smoke.status !== 0) {
  fail('browser_agent failed to import', smoke.stderr?.trim() || 'see output');
}
ok(`browser_agent importable  —  ${smoke.stdout.trim()}`);

// Persist the resolved interpreter path so agent-runner.ts can find it without
// re-doing the search on every spawn.
const stateDir = path.join(repoRoot, 'storage');
fs.mkdirSync(stateDir, { recursive: true });
const statePath = path.join(stateDir, 'browser-agent.json');
fs.writeFileSync(
  statePath,
  JSON.stringify(
    {
      python: venvPython,
      vendorDir,
      installedAt: new Date().toISOString(),
      pythonVersion: py.version,
    },
    null,
    2
  ) + '\n'
);
ok(`wrote ${path.relative(repoRoot, statePath)}`);
