import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb } from '../db.js';

const router = Router();

/**
 * Resolve the OpenClaw workspace directory for the active profile.
 *
 * Returns the *profile* path (not the whole workspace) so a misconfigured
 * call can't accidentally wipe another jobagent deployment's logins.
 */
function resolveBrowserProfilePath(): string {
  // OpenClaw stores Chrome user-data under ~/.openclaw/browser/<profile>/user-data
  // (the workspace/profiles path was an older layout that no longer exists in
  // current OpenClaw releases). Honor an explicit override first so ops can
  // point at a custom location.
  if (process.env.OPENCLAW_BROWSER_DIR) return process.env.OPENCLAW_BROWSER_DIR;
  const root =
    process.env.OPENCLAW_HOME || path.join(os.homedir(), '.openclaw');
  const profile = process.env.OPENCLAW_PROFILE || 'openclaw';
  return path.join(root, 'browser', profile, 'user-data');
}

// GET /api/preferences
router.get('/', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const rows = db.prepare('SELECT key, value FROM preferences').all() as Array<{
      key: string;
      value: string;
    }>;

    const prefs: Record<string, string> = {};
    for (const row of rows) {
      prefs[row.key] = row.value;
    }
    res.json(prefs);
  } catch (err) {
    console.error('Error fetching preferences:', err);
    res.status(500).json({ error: 'Failed to fetch preferences' });
  }
});

// GET /api/preferences/:key
router.get('/:key', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT value FROM preferences WHERE key = ?')
      .get(req.params.key) as { value: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Preference not found' });
      return;
    }
    res.json({ key: req.params.key, value: row.value });
  } catch (err) {
    console.error('Error fetching preference:', err);
    res.status(500).json({ error: 'Failed to fetch preference' });
  }
});

// PUT /api/preferences — bulk upsert
router.put('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const prefs = req.body as Record<string, string>;

    if (!prefs || typeof prefs !== 'object') {
      res.status(400).json({ error: 'Request body must be a key-value object' });
      return;
    }

    const upsert = db.prepare(
      'INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );

    const bulkTx = db.transaction(() => {
      for (const [key, value] of Object.entries(prefs)) {
        upsert.run(key, String(value));
      }
    });
    bulkTx();

    // Return all preferences
    const rows = db.prepare('SELECT key, value FROM preferences').all() as Array<{
      key: string;
      value: string;
    }>;
    const result: Record<string, string> = {};
    for (const row of rows) {
      result[row.key] = row.value;
    }
    res.json(result);
  } catch (err) {
    console.error('Error updating preferences:', err);
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

// GET /api/preferences/system/browser-profile — describe the current profile
// directory so the UI can warn the user before they nuke it.
router.get('/system/browser-profile', (_req: Request, res: Response) => {
  const dir = resolveBrowserProfilePath();
  const exists = fs.existsSync(dir);
  let sizeBytes = 0;
  let fileCount = 0;
  if (exists) {
    try {
      const walk = (p: string): void => {
        for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
          const child = path.join(p, entry.name);
          if (entry.isDirectory()) walk(child);
          else if (entry.isFile()) {
            sizeBytes += fs.statSync(child).size;
            fileCount++;
          }
        }
      };
      walk(dir);
    } catch {
      // Permission or transient I/O error — surface zero but still OK=true.
    }
  }
  res.json({
    path: dir,
    profile: process.env.OPENCLAW_PROFILE || 'openclaw',
    exists,
    size_bytes: sizeBytes,
    file_count: fileCount,
  });
});

// DELETE /api/preferences/system/browser-profile — wipe the active OpenClaw
// profile. Logs out of every site, clears cookies, local storage, service
// workers. Only use when you hit a bad state that you can't otherwise clear.
router.delete('/system/browser-profile', (_req: Request, res: Response) => {
  const dir = resolveBrowserProfilePath();
  if (!fs.existsSync(dir)) {
    res.json({ cleared: false, path: dir, reason: 'not_found' });
    return;
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    res.json({ cleared: true, path: dir });
  } catch (err) {
    console.error('[preferences] clear browser profile failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to clear profile',
    });
  }
});

// PUT /api/preferences/:key
router.put('/:key', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { value } = req.body;

    if (value === undefined) {
      res.status(400).json({ error: 'value is required' });
      return;
    }

    db.prepare(
      'INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(req.params.key, String(value));

    res.json({ key: req.params.key, value: String(value) });
  } catch (err) {
    console.error('Error setting preference:', err);
    res.status(500).json({ error: 'Failed to set preference' });
  }
});

export default router;
