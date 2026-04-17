import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';
import { parseResumePdf, extractSkills } from '../services/resume-parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const resumesDir = path.resolve(__dirname, '../../../storage/resumes');

// Windows reserved device names (case-insensitive, with or without extension).
const WINDOWS_RESERVED = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

function sanitizeFilename(raw: string): string {
  // Strip any directory components the client sent us.
  const base = path.basename(raw).replace(/\\/g, '');
  // Drop characters illegal on Windows (< > : " / \ | ? *) and control chars.
  // eslint-disable-next-line no-control-regex
  let safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  // Collapse whitespace and trim trailing dots/spaces (Windows strips them).
  safe = safe.replace(/\s+/g, ' ').replace(/[. ]+$/g, '');
  // Guard against reserved device names.
  const stem = safe.replace(/\.[^.]*$/, '').toLowerCase();
  if (WINDOWS_RESERVED.has(stem)) {
    safe = `_${safe}`;
  }
  // Cap length so Date.now() prefix + ext stays under typical limits.
  if (safe.length > 120) {
    const ext = path.extname(safe);
    safe = safe.slice(0, 120 - ext.length) + ext;
  }
  return safe || 'resume';
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, resumesDir),
  filename: (_req, file, cb) => {
    const uniqueName = `${Date.now()}-${sanitizeFilename(file.originalname)}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.docx', '.doc', '.txt'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${ext}`));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

const router = Router();

// GET /api/resumes/active — must be before /:id
router.get('/active', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const resume = db.prepare('SELECT * FROM resumes WHERE is_active = 1').get();
    if (!resume) {
      res.status(404).json({ error: 'No active resume found' });
      return;
    }
    res.json(resume);
  } catch (err) {
    console.error('Error fetching active resume:', err);
    res.status(500).json({ error: 'Failed to fetch active resume' });
  }
});

// GET /api/resumes
router.get('/', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const resumes = db
      .prepare('SELECT * FROM resumes ORDER BY created_at DESC')
      .all();
    res.json(resumes);
  } catch (err) {
    console.error('Error fetching resumes:', err);
    res.status(500).json({ error: 'Failed to fetch resumes' });
  }
});

// POST /api/resumes/upload
router.post('/upload', upload.single('resume'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const db = getDb();
    const id = uuidv4();
    let rawText = '';

    const ext = path.extname(req.file.originalname).toLowerCase();
    if (ext === '.pdf') {
      const fs = await import('node:fs');
      const buffer = fs.readFileSync(req.file.path);
      rawText = await parseResumePdf(buffer);
    } else if (ext === '.txt') {
      const fs = await import('node:fs');
      rawText = fs.readFileSync(req.file.path, 'utf-8');
    }

    const skills = extractSkills(rawText) || null;
    db.prepare(`
      INSERT INTO resumes (id, filename, content, raw_text, skills, is_active, is_tailored)
      VALUES (?, ?, ?, ?, ?, 0, 0)
    `).run(id, req.file.originalname, req.file.filename, rawText, skills);

    const resume = db.prepare('SELECT * FROM resumes WHERE id = ?').get(id);
    res.status(201).json(resume);
  } catch (err) {
    console.error('Error uploading resume:', err);
    res.status(500).json({ error: 'Failed to upload resume' });
  }
});

// PUT /api/resumes/tailored — save a tailored resume version
router.put('/tailored', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { filename, content, raw_text, skills, tailored_for_job_id } = req.body;

    if (!tailored_for_job_id) {
      res.status(400).json({ error: 'tailored_for_job_id is required' });
      return;
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO resumes (id, filename, content, raw_text, skills, is_active, is_tailored, tailored_for_job_id)
      VALUES (?, ?, ?, ?, ?, 0, 1, ?)
    `).run(id, filename || 'tailored-resume', content, raw_text, skills, tailored_for_job_id);

    const resume = db.prepare('SELECT * FROM resumes WHERE id = ?').get(id);
    res.status(201).json(resume);
  } catch (err) {
    console.error('Error saving tailored resume:', err);
    res.status(500).json({ error: 'Failed to save tailored resume' });
  }
});

// POST /api/resumes/:id/extract-skills — re-derive the skills column from raw_text
router.post('/:id/extract-skills', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT id, raw_text FROM resumes WHERE id = ?')
      .get(req.params.id) as { id: string; raw_text?: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Resume not found' });
      return;
    }
    if (!row.raw_text) {
      res.status(400).json({ error: 'Resume has no raw_text to extract from' });
      return;
    }
    const skills = extractSkills(row.raw_text);
    db.prepare('UPDATE resumes SET skills = ? WHERE id = ?').run(skills || null, row.id);
    res.json({ id: row.id, skills });
  } catch (err) {
    console.error('Error extracting skills:', err);
    res.status(500).json({ error: 'Failed to extract skills' });
  }
});

// PATCH /api/resumes/:id/activate
router.patch('/:id/activate', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM resumes WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Resume not found' });
      return;
    }

    const activateTx = db.transaction(() => {
      db.prepare('UPDATE resumes SET is_active = 0').run();
      db.prepare('UPDATE resumes SET is_active = 1 WHERE id = ?').run(req.params.id);
    });
    activateTx();

    const resume = db.prepare('SELECT * FROM resumes WHERE id = ?').get(req.params.id);
    res.json(resume);
  } catch (err) {
    console.error('Error activating resume:', err);
    res.status(500).json({ error: 'Failed to activate resume' });
  }
});

// DELETE /api/resumes/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const result = db.prepare('DELETE FROM resumes WHERE id = ?').run(req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Resume not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting resume:', err);
    res.status(500).json({ error: 'Failed to delete resume' });
  }
});

export default router;
