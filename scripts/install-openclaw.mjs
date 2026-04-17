#!/usr/bin/env node
/**
 * Ensures the `openclaw` CLI is installed globally.
 *
 * - If already on PATH, prints the version and exits.
 * - If missing, tries `npm install -g openclaw@latest`.
 *
 * Idempotent: safe to re-run. Does not reset any existing OpenClaw state.
 */

import { spawnSync } from 'node:child_process';

function check() {
  const probe = spawnSync('openclaw', ['--version'], { encoding: 'utf-8' });
  if (probe.status === 0) {
    const version = (probe.stdout || '').trim().split('\n').pop() || 'unknown';
    console.log(`  ok    openclaw installed  —  ${version}`);
    return true;
  }
  return false;
}

function install() {
  console.log('  …     installing openclaw globally via npm');
  const res = spawnSync('npm', ['install', '-g', 'openclaw@latest'], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error(
      '  FAIL  openclaw install failed — try manually: npm install -g openclaw@latest'
    );
    process.exit(res.status ?? 1);
  }
}

if (!check()) {
  install();
  if (!check()) {
    console.error(
      '  FAIL  openclaw still not on PATH after install — check your npm global prefix'
    );
    process.exit(1);
  }
}
