import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';
import {
  computeUrgency,
  recomputeAllUrgencies,
  sortByUrgency,
  getUrgencyCounts,
  getDueTodayCount,
} from '../services/follow-up-engine.js';
import { computeDaysToResponse } from '../services/analytics.js';

const router = Router();

// GET /api/applications/urgency — applications sorted by urgency (overdue first)
router.get('/urgency', (_req: Request, res: Response) => {
  try {
    recomputeAllUrgencies();
    const db = getDb();
    const rows = db
      .prepare(`
        SELECT a.*, j.title as job_title, j.company as job_company
        FROM applications a
        LEFT JOIN jobs j ON a.job_id = j.id
        WHERE a.status NOT IN ('offered', 'rejected', 'withdrawn')
      `)
      .all() as Array<Record<string, unknown>>;

    res.json(sortByUrgency(rows as Array<{ urgency?: string | null }>));
  } catch (err) {
    console.error('Error fetching urgency:', err);
    res.status(500).json({ error: 'Failed to fetch urgency' });
  }
});

// GET /api/applications/stats/summary — must be before /:id
router.get('/stats/summary', (_req: Request, res: Response) => {
  try {
    recomputeAllUrgencies();
    const db = getDb();

    const byStatus = db
      .prepare('SELECT status, COUNT(*) as count FROM applications GROUP BY status')
      .all() as Array<{ status: string; count: number }>;

    const statusSummary: Record<string, number> = {};
    for (const row of byStatus) {
      statusSummary[row.status] = row.count;
    }

    const total = db.prepare('SELECT COUNT(*) as count FROM applications').get() as {
      count: number;
    };
    statusSummary.total = total.count;

    const weeklyTrend = db
      .prepare(`
        SELECT strftime('%Y-W%W', applied_at) as week, COUNT(*) as count
        FROM applications
        WHERE applied_at >= date('now', '-56 days')
        GROUP BY week
        ORDER BY week ASC
      `)
      .all();

    const urgency = getUrgencyCounts();
    const due_today = getDueTodayCount();

    res.json({
      by_status: statusSummary,
      weekly_trend: weeklyTrend,
      urgency,
      overdue: urgency.overdue,
      due_today,
    });
  } catch (err) {
    console.error('Error fetching application stats:', err);
    res.status(500).json({ error: 'Failed to fetch application stats' });
  }
});

// GET /api/applications
router.get('/', (req: Request, res: Response) => {
  try {
    recomputeAllUrgencies();
    const db = getDb();
    const { status, followup, urgency } = req.query;

    let sql = `
      SELECT a.*, j.title as job_title, j.company as job_company
      FROM applications a
      LEFT JOIN jobs j ON a.job_id = j.id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (status && typeof status === 'string') {
      sql += ' AND a.status = ?';
      params.push(status);
    }

    if (urgency && typeof urgency === 'string') {
      sql += ' AND a.urgency = ?';
      params.push(urgency);
    }

    if (followup === 'due') {
      sql += " AND a.follow_up_at <= datetime('now') AND a.follow_up_count < 2";
    }

    sql += ' ORDER BY a.applied_at DESC';

    const applications = db.prepare(sql).all(...params);
    res.json(applications);
  } catch (err) {
    console.error('Error fetching applications:', err);
    res.status(500).json({ error: 'Failed to fetch applications' });
  }
});

// GET /api/applications/:id
router.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const app = db
      .prepare(`
        SELECT a.*, j.title as job_title, j.company as job_company
        FROM applications a
        LEFT JOIN jobs j ON a.job_id = j.id
        WHERE a.id = ?
      `)
      .get(req.params.id);

    if (!app) {
      res.status(404).json({ error: 'Application not found' });
      return;
    }
    res.json(app);
  } catch (err) {
    console.error('Error fetching application:', err);
    res.status(500).json({ error: 'Failed to fetch application' });
  }
});

// POST /api/applications
router.post('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { job_id, resume_id, cover_letter, status, notes, follow_up_at } = req.body;

    if (!job_id) {
      res.status(400).json({ error: 'job_id is required' });
      return;
    }

    const id = uuidv4();

    let followUp = follow_up_at;
    if (!followUp) {
      const pref = db
        .prepare("SELECT value FROM preferences WHERE key = 'follow_up_days'")
        .get() as { value: string } | undefined;
      const days = pref ? parseInt(pref.value, 10) : 5;
      followUp = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO applications (id, job_id, resume_id, cover_letter, status, notes, follow_up_at, stage_changed_at, urgency)
      VALUES (?, ?, ?, ?, COALESCE(?, 'applied'), ?, ?, ?, 'low')
    `).run(id, job_id, resume_id, cover_letter, status, notes, followUp, now);

    db.prepare("UPDATE jobs SET status = 'applied' WHERE id = ?").run(job_id);

    const application = db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
    res.status(201).json(application);
  } catch (err) {
    console.error('Error creating application:', err);
    res.status(500).json({ error: 'Failed to create application' });
  }
});

// PATCH /api/applications/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id) as
      | { status: string; applied_at: string | null; days_to_response: number | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Application not found' });
      return;
    }

    const fields = [
      'status',
      'cover_letter',
      'notes',
      'response',
      'follow_up_at',
      'follow_up_count',
      'last_follow_up_at',
      'rejection_reason',
    ];
    const updates: string[] = [];
    const values: unknown[] = [];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
      }
    }

    // Bump stage_changed_at when status actually changes
    const isStatusChange =
      req.body.status !== undefined && req.body.status !== existing.status;
    if (isStatusChange) {
      updates.push('stage_changed_at = ?');
      values.push(new Date().toISOString());

      // Compute days_to_response on first transition out of applied/follow_up_sent
      const becameResponse =
        ['interviewing', 'offered', 'rejected'].includes(req.body.status) &&
        existing.days_to_response == null &&
        existing.applied_at;
      if (becameResponse && existing.applied_at) {
        updates.push('days_to_response = ?');
        values.push(computeDaysToResponse(existing.applied_at));
      }
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'No fields to update' });
      return;
    }

    values.push(req.params.id);
    db.prepare(`UPDATE applications SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    // Recompute this row's urgency after the update
    const row = db
      .prepare(
        'SELECT id, status, applied_at, stage_changed_at, follow_up_count, last_follow_up_at FROM applications WHERE id = ?'
      )
      .get(req.params.id) as {
      id: string;
      status: string;
      applied_at: string | null;
      stage_changed_at: string | null;
      follow_up_count: number | null;
      last_follow_up_at: string | null;
    };
    const newUrgency = computeUrgency(row);
    db.prepare('UPDATE applications SET urgency = ? WHERE id = ?').run(newUrgency, req.params.id);

    const updated = db.prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Error updating application:', err);
    res.status(500).json({ error: 'Failed to update application' });
  }
});

export default router;
