import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

// GET /api/contacts
router.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { company } = req.query;

    let sql = 'SELECT * FROM contacts WHERE 1=1';
    const params: unknown[] = [];

    if (company && typeof company === 'string') {
      sql += ' AND company LIKE ?';
      params.push(`%${company}%`);
    }

    sql += ' ORDER BY discovered_at DESC';

    const contacts = db.prepare(sql).all(...params);
    res.json(contacts);
  } catch (err) {
    console.error('Error fetching contacts:', err);
    res.status(500).json({ error: 'Failed to fetch contacts' });
  }
});

// POST /api/contacts
router.post('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { name, title, company, email, linkedin_url, source } = req.body;

    const id = uuidv4();
    db.prepare(`
      INSERT INTO contacts (id, name, title, company, email, linkedin_url, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, title, company, email, linkedin_url, source);

    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
    res.status(201).json(contact);
  } catch (err) {
    console.error('Error creating contact:', err);
    res.status(500).json({ error: 'Failed to create contact' });
  }
});

// PATCH /api/contacts/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }

    const fields = ['name', 'title', 'company', 'email', 'linkedin_url', 'source'];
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
    db.prepare(`UPDATE contacts SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    const updated = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Error updating contact:', err);
    res.status(500).json({ error: 'Failed to update contact' });
  }
});

// DELETE /api/contacts/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const result = db.prepare('DELETE FROM contacts WHERE id = ?').run(req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting contact:', err);
    res.status(500).json({ error: 'Failed to delete contact' });
  }
});

export default router;
