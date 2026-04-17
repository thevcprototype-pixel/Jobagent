import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// GET /api/outreach
router.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { contact_id, job_id } = req.query;

    let sql = `
      SELECT o.*, c.name as contact_name, c.company as contact_company
      FROM outreach o
      LEFT JOIN contacts c ON o.contact_id = c.id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (contact_id && typeof contact_id === 'string') {
      sql += ' AND o.contact_id = ?';
      params.push(contact_id);
    }
    if (job_id && typeof job_id === 'string') {
      sql += ' AND o.job_id = ?';
      params.push(job_id);
    }

    sql += ' ORDER BY o.sent_at DESC';

    const outreach = db.prepare(sql).all(...params);
    res.json(outreach);
  } catch (err) {
    console.error('Error fetching outreach:', err);
    res.status(500).json({ error: 'Failed to fetch outreach' });
  }
});

// POST /api/outreach
router.post('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { contact_id, job_id, type, subject, body, status } = req.body;

    if (!contact_id) {
      res.status(400).json({ error: 'contact_id is required' });
      return;
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO outreach (id, contact_id, job_id, type, subject, body, status)
      VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, 'sent'))
    `).run(id, contact_id, job_id, type, subject, body, status);

    const outreach = db.prepare('SELECT * FROM outreach WHERE id = ?').get(id);
    res.status(201).json(outreach);
  } catch (err) {
    console.error('Error creating outreach:', err);
    res.status(500).json({ error: 'Failed to create outreach' });
  }
});

// PATCH /api/outreach/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM outreach WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Outreach not found' });
      return;
    }

    const fields = ['type', 'subject', 'body', 'status'];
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
    db.prepare(`UPDATE outreach SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    const updated = db.prepare('SELECT * FROM outreach WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Error updating outreach:', err);
    res.status(500).json({ error: 'Failed to update outreach' });
  }
});

export default router;
