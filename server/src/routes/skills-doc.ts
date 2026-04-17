import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// GET /api/skills-doc
router.get('/', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const doc = db
      .prepare('SELECT * FROM skills_doc ORDER BY updated_at DESC LIMIT 1')
      .get();

    if (!doc) {
      res.json({ id: null, content: '', updated_at: null });
      return;
    }
    res.json(doc);
  } catch (err) {
    console.error('Error fetching skills doc:', err);
    res.status(500).json({ error: 'Failed to fetch skills document' });
  }
});

// PUT /api/skills-doc
router.put('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { content } = req.body;

    if (content === undefined) {
      res.status(400).json({ error: 'content is required' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM skills_doc ORDER BY updated_at DESC LIMIT 1')
      .get() as { id: string } | undefined;

    if (existing) {
      db.prepare(
        'UPDATE skills_doc SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(content, existing.id);

      const updated = db.prepare('SELECT * FROM skills_doc WHERE id = ?').get(existing.id);
      res.json(updated);
    } else {
      const id = uuidv4();
      db.prepare('INSERT INTO skills_doc (id, content) VALUES (?, ?)').run(id, content);
      const doc = db.prepare('SELECT * FROM skills_doc WHERE id = ?').get(id);
      res.status(201).json(doc);
    }
  } catch (err) {
    console.error('Error updating skills doc:', err);
    res.status(500).json({ error: 'Failed to update skills document' });
  }
});

export default router;
