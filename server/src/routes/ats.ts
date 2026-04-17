import { Router, Request, Response } from 'express';
import { getDb } from '../db.js';
import {
  normalizeForATS,
  findBannedPhrases,
  extractKeywords,
} from '../services/ats-normalizer.js';

const router = Router();

interface JobRow {
  id: string;
  title: string;
  description: string | null;
}

interface ResumeRow {
  raw_text: string | null;
  skills: string | null;
}

function getBannedPhrases(): string[] {
  const db = getDb();
  const row = db
    .prepare('SELECT value FROM preferences WHERE key = ?')
    .get('banned_phrases') as { value: string } | undefined;
  if (!row?.value) return [];
  return row.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// POST /api/ats/normalize — Normalize arbitrary text
router.post('/ats/normalize', (req: Request, res: Response) => {
  try {
    const { text } = req.body;
    if (typeof text !== 'string') {
      res.status(400).json({ error: 'text must be a string' });
      return;
    }
    const normalized = normalizeForATS(text);
    const banned = findBannedPhrases(normalized, getBannedPhrases());
    res.json({ normalized, banned_phrases_found: banned });
  } catch (err) {
    console.error('Error normalizing text:', err);
    res.status(500).json({ error: 'Failed to normalize text' });
  }
});

// POST /api/ats/check — Check text for banned phrases + normalization issues
router.post('/ats/check', (req: Request, res: Response) => {
  try {
    const { text } = req.body;
    if (typeof text !== 'string') {
      res.status(400).json({ error: 'text must be a string' });
      return;
    }
    const normalized = normalizeForATS(text);
    const banned = findBannedPhrases(text, getBannedPhrases());
    const changed = normalized !== text;
    res.json({
      has_issues: changed || banned.length > 0,
      needs_normalization: changed,
      banned_phrases_found: banned,
      char_diff: text.length - normalized.length,
    });
  } catch (err) {
    console.error('Error checking text:', err);
    res.status(500).json({ error: 'Failed to check text' });
  }
});

// GET /api/jobs/:id/keywords — Extract ranked keywords from job description
router.get('/jobs/:id/keywords', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const jobId = req.params.id as string;
    const job = db
      .prepare('SELECT id, title, description FROM jobs WHERE id = ?')
      .get(jobId) as JobRow | undefined;

    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const resume = db
      .prepare('SELECT raw_text, skills FROM resumes WHERE is_active = 1 LIMIT 1')
      .get() as ResumeRow | undefined;

    const jdText = `${job.title || ''}\n${job.description || ''}`;
    const resumeText = resume ? `${resume.raw_text || ''}\n${resume.skills || ''}` : '';

    const topNParam = req.query.top as string | undefined;
    const topN = topNParam ? Math.max(5, Math.min(50, parseInt(topNParam, 10) || 20)) : 20;

    const result = extractKeywords(jdText, resumeText, topN);
    res.json(result);
  } catch (err) {
    console.error('Error extracting keywords:', err);
    res.status(500).json({ error: 'Failed to extract keywords' });
  }
});

export default router;
