import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// GET /api/jobs/stats/summary — must be before /:id
router.get('/stats/summary', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const rows = db
      .prepare('SELECT status, COUNT(*) as count FROM jobs GROUP BY status')
      .all() as Array<{ status: string; count: number }>;

    const summary: Record<string, number> = {};
    for (const row of rows) {
      summary[row.status] = row.count;
    }

    const total = db.prepare('SELECT COUNT(*) as count FROM jobs').get() as {
      count: number;
    };
    summary.total = total.count;

    const liveRows = db
      .prepare('SELECT is_live, COUNT(*) as count FROM jobs GROUP BY is_live')
      .all() as Array<{ is_live: string; count: number }>;
    const liveness: Record<string, number> = {};
    for (const row of liveRows) {
      liveness[row.is_live || 'unknown'] = row.count;
    }

    res.json({ ...summary, liveness });
  } catch (err) {
    console.error('Error fetching job stats:', err);
    res.status(500).json({ error: 'Failed to fetch job stats' });
  }
});

// GET /api/jobs
router.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { status, source, search, is_live } = req.query;

    let sql = 'SELECT * FROM jobs WHERE 1=1';
    const params: unknown[] = [];

    if (status && typeof status === 'string') {
      sql += ' AND status = ?';
      params.push(status);
    }
    if (source && typeof source === 'string') {
      sql += ' AND source = ?';
      params.push(source);
    }
    if (is_live && typeof is_live === 'string') {
      if (is_live === 'not_expired') {
        sql += " AND (is_live IS NULL OR is_live != 'expired')";
      } else {
        sql += ' AND is_live = ?';
        params.push(is_live);
      }
    }
    if (search && typeof search === 'string') {
      sql += ' AND (title LIKE ? OR company LIKE ? OR description LIKE ?)';
      const term = `%${search}%`;
      params.push(term, term, term);
    }

    sql += ' ORDER BY discovered_at DESC';

    const jobs = db.prepare(sql).all(...params);
    res.json(jobs);
  } catch (err) {
    console.error('Error fetching jobs:', err);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
});

// GET /api/jobs/:id
router.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json(job);
  } catch (err) {
    console.error('Error fetching job:', err);
    res.status(500).json({ error: 'Failed to fetch job' });
  }
});

// POST /api/jobs — upsert on URL
router.post('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const {
      title, company, location, salary, url, description, source, skills,
      posted_at, status,
    } = req.body;

    // Check if job with same URL exists
    if (url) {
      const existing = db
        .prepare('SELECT id FROM jobs WHERE url = ?')
        .get(url) as { id: string } | undefined;

      if (existing) {
        // Update existing
        db.prepare(`
          UPDATE jobs SET title = COALESCE(?, title), company = COALESCE(?, company),
            location = COALESCE(?, location), salary = COALESCE(?, salary),
            description = COALESCE(?, description), source = COALESCE(?, source),
            skills = COALESCE(?, skills), posted_at = COALESCE(?, posted_at),
            status = COALESCE(?, status)
          WHERE id = ?
        `).run(title, company, location, salary, description, source, skills, posted_at, status, existing.id);

        const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(existing.id);
        res.json(updated);
        return;
      }
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO jobs (id, title, company, location, salary, url, description, source, skills, posted_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 'new'))
    `).run(id, title, company, location, salary, url, description, source, skills, posted_at, status);

    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    res.status(201).json(job);
  } catch (err) {
    console.error('Error creating job:', err);
    res.status(500).json({ error: 'Failed to create job' });
  }
});

// PATCH /api/jobs/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const fields = ['title', 'company', 'location', 'salary', 'url', 'description', 'source', 'skills', 'posted_at', 'status', 'fit_score', 'score_breakdown', 'scored_at', 'is_live', 'liveness_checked_at', 'ghost_signals'];
    const updates: string[] = [];
    const values: unknown[] = [];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
      }
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'No fields to update' });
      return;
    }

    values.push(req.params.id);
    db.prepare(`UPDATE jobs SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Error updating job:', err);
    res.status(500).json({ error: 'Failed to update job' });
  }
});

// DELETE /api/jobs/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const result = db.prepare('DELETE FROM jobs WHERE id = ?').run(req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting job:', err);
    res.status(500).json({ error: 'Failed to delete job' });
  }
});

export default router;
