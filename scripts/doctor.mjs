#!/usr/bin/env node
/**
 * JobAgent doctor — prints a platform/dependency report so setup issues
 * on macOS and Windows are obvious at a glance.
 *
 * Usage:  npm run doctor
 */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const pass = (label, detail = '') => console.log(`  ok    ${label}${detail ? '  —  ' + detail : ''}`);
const warn = (label, detail = '') => console.log(`  warn  ${label}${detail ? '  —  ' + detail : ''}`);
const fail = (label, detail = '') => console.log(`  FAIL  ${label}${detail ? '  —  ' + detail : ''}`);

let failures = 0;
let warnings = 0;

function section(name) {
  console.log(`\n${name}`);
}

section('Platform');
console.log(`  ${process.platform}  ${process.arch}  node ${process.version}`);
console.log(`  cwd: ${process.cwd()}`);
console.log(`  home: ${os.homedir()}`);

section('Node version');
const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor >= 20) {
  pass(`node ${process.version}`);
} else {
  fail(`node ${process.version}`, 'need >=20.11.0');
  failures++;
}

section('Repo layout');
for (const dir of ['server', 'dashboard', 'skills', 'storage']) {
  const p = path.join(repoRoot, dir);
  if (fs.existsSync(p)) pass(`${dir}/`);
  else {
    fail(`${dir}/`, 'missing');
    failures++;
  }
}

section('Storage writability');
const storageDir = path.join(repoRoot, 'storage');
try {
  fs.mkdirSync(storageDir, { recursive: true });
  const probe = path.join(storageDir, `.doctor-${Date.now()}`);
  fs.writeFileSync(probe, 'ok');
  fs.unlinkSync(probe);
  pass('storage/ is writable');
} catch (err) {
  fail('storage/ write', err.message);
  failures++;
}

section('Dependencies installed');
for (const pkgDir of ['', 'server', 'dashboard']) {
  const nm = path.join(repoRoot, pkgDir, 'node_modules');
  const label = pkgDir ? `${pkgDir}/node_modules` : 'root node_modules';
  if (fs.existsSync(nm)) pass(label);
  else {
    warn(label, 'run `npm run setup`');
    warnings++;
  }
}

section('Native module: better-sqlite3');
try {
  const sqliteRequire = createRequire(path.join(repoRoot, 'server', 'package.json'));
  const Database = sqliteRequire('better-sqlite3');
  const tmp = new Database(':memory:');
  tmp.pragma('journal_mode = WAL');
  tmp.close();
  pass('better-sqlite3 loads and opens a DB');
} catch (err) {
  fail('better-sqlite3', err.message);
  failures++;
  if (process.platform === 'win32') {
    console.log('        → install "Desktop development with C++" via Visual Studio Build Tools');
    console.log('        → or: npm install --global windows-build-tools  (legacy)');
  }
}

section('Chrome discovery');
const chromeCandidates = (() => {
  if (process.env.CHROME_PATH) return [process.env.CHROME_PATH];
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const pfx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const lad = process.env['LOCALAPPDATA'] || path.join(os.homedir(), 'AppData', 'Local');
    return [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(lad, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/snap/bin/chromium'];
})();

const foundChrome = chromeCandidates.find((c) => {
  try { return fs.existsSync(c); } catch { return false; }
});
if (foundChrome) pass('chrome', foundChrome);
else {
  warn('chrome', 'not found — set CHROME_PATH in .env if OpenClaw needs it');
  warnings++;
}

section('.env file');
const envPath = path.join(repoRoot, '.env');
if (fs.existsSync(envPath)) {
  pass('.env exists');
} else {
  warn('.env missing', 'copy .env.example → .env');
  warnings++;
}

section('LLM endpoint reachable');
const llmEndpoint = (() => {
  try {
    const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';
    const match = raw.match(/^LLM_ENDPOINT=(.+)$/m);
    return match ? match[1].trim() : 'http://localhost:11434/v1';
  } catch {
    return 'http://localhost:11434/v1';
  }
})();

try {
  const modelsUrl = llmEndpoint.replace(/\/$/, '') + '/models';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  const res = await fetch(modelsUrl, { signal: controller.signal });
  clearTimeout(timer);
  if (res.ok) pass(llmEndpoint, `HTTP ${res.status}`);
  else {
    warn(llmEndpoint, `HTTP ${res.status}`);
    warnings++;
  }
} catch (err) {
  warn(llmEndpoint, err.name === 'AbortError' ? 'timeout' : err.message);
  warnings++;
}

section('Browser Agent (Python bridge)');
const vendorDir = path.join(repoRoot, 'vendor', 'browser-agent');
if (fs.existsSync(vendorDir)) {
  pass('vendor/browser-agent');
} else {
  warn('vendor/browser-agent', 'symlink/submodule missing');
  warnings++;
}

const venvPython = path.join(
  vendorDir,
  '.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
);
if (fs.existsSync(venvPython)) {
  const probe = spawnSync(venvPython, [
    '-c', 'import browser_agent, sys; print(sys.version.split()[0])'
  ], { encoding: 'utf-8' });
  if (probe.status === 0) {
    pass('browser_agent venv', `python ${probe.stdout.trim()}`);
  } else {
    fail('browser_agent venv', 'cannot import browser_agent — run `npm run agent:install:python`');
    failures++;
  }
} else {
  warn('browser_agent venv', 'missing — run `npm run agent:install:python`');
  warnings++;
}

const pythonCandidates = [
  process.env.PYTHON_BIN,
  'python3.13', 'python3.12', 'python3.11', 'python3', 'python',
].filter(Boolean);
let pythonOk = false;
for (const cmd of pythonCandidates) {
  const probe = spawnSync(cmd, [
    '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'
  ], { encoding: 'utf-8' });
  if (probe.status === 0) {
    const [maj, min] = probe.stdout.trim().split('.').map(Number);
    if (maj > 3 || (maj === 3 && min >= 11)) {
      pass(`python ${probe.stdout.trim()}`, cmd);
      pythonOk = true;
      break;
    }
  }
}
if (!pythonOk) {
  fail('python >=3.11', 'install Python 3.11+ or set PYTHON_BIN');
  failures++;
}

const bridgeWrapper = path.join(repoRoot, 'vendor', 'agent-bridge', 'run_agent.py');
if (fs.existsSync(bridgeWrapper)) pass('agent-bridge/run_agent.py');
else {
  fail('agent-bridge/run_agent.py', 'missing — Phase 2 install incomplete');
  failures++;
}

section('OpenClaw');
const openclawProbe = spawnSync('openclaw', ['--version'], { encoding: 'utf-8' });
if (openclawProbe.status === 0) {
  const version = (openclawProbe.stdout || '').trim().split('\n').pop() || 'unknown';
  pass('openclaw CLI', version);
} else {
  warn('openclaw CLI', 'not found — run `npm run agent:install`');
  warnings++;
}

const openclawPort = parseInt(
  (fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '').match(
    /^OPENCLAW_PORT=(\d+)/m
  )?.[1] || '18789',
  10
);
const gatewayUp = await new Promise((resolve) => {
  const s = new net.Socket();
  s.setTimeout(800);
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('timeout', () => { s.destroy(); resolve(false); });
  s.once('error', () => resolve(false));
  s.connect(openclawPort, '127.0.0.1');
});
if (gatewayUp) pass(`gateway :${openclawPort}`, 'reachable');
else warn(`gateway :${openclawPort}`, 'not listening — will start with `npm run dev`');

section('Summary');
if (failures === 0 && warnings === 0) {
  console.log('  All checks passed.');
  process.exit(0);
} else {
  console.log(`  ${failures} failure(s), ${warnings} warning(s)`);
  process.exit(failures > 0 ? 1 : 0);
}
