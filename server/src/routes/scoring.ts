import { Router, Request, Response } from 'express';
import { getDb } from '../db.js';
import { scoreJob, scoreJobsBatch } from '../services/job-scorer.js';

const router = Router();

// POST /api/jobs/:id/score — Score a single job
router.post('/:id/score', async (req: Request, res: Response) => {
  try {
    const db = getDb();
    const jobId = req.params.id as string;
    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const breakdown = await scoreJob(jobId);
    const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);

    res.json({ job: updated, breakdown });
  } catch (err) {
    console.error('Error scoring job:', err);
    res.status(500).json({ error: 'Failed to score job' });
  }
});

// POST /api/jobs/score-batch — Score multiple jobs
router.post('/score-batch', async (req: Request, res: Response) => {
  try {
    const { job_ids } = req.body;

    if (!Array.isArray(job_ids) || job_ids.length === 0) {
      res.status(400).json({ error: 'job_ids must be a non-empty array' });
      return;
    }

    // Cap batch size
    const ids = job_ids.slice(0, 50);
    const results = await scoreJobsBatch(ids);

    res.json({ scored: Object.keys(results).length, results });
  } catch (err) {
    console.error('Error batch scoring:', err);
    res.status(500).json({ error: 'Failed to batch score jobs' });
  }
});

// GET /api/jobs/scores/stats — Scoring statistics
router.get('/scores/stats', (_req: Request, res: Response) => {
  try {
    const db = getDb();

    const avgScore = db
      .prepare('SELECT AVG(fit_score) as avg_score FROM jobs WHERE fit_score IS NOT NULL')
      .get() as { avg_score: number | null };

    const scored = db
      .prepare('SELECT COUNT(*) as count FROM jobs WHERE fit_score IS NOT NULL')
      .get() as { count: number };

    const unscored = db
      .prepare("SELECT COUNT(*) as count FROM jobs WHERE fit_score IS NULL AND status = 'new'")
      .get() as { count: number };

    const topMatches = db
      .prepare(
        "SELECT id, title, company, location, fit_score, score_breakdown FROM jobs WHERE fit_score IS NOT NULL AND status IN ('new', 'saved') ORDER BY fit_score DESC LIMIT 5"
      )
      .all();

    res.json({
      avg_score: avgScore.avg_score ? Math.round(avgScore.avg_score * 10) / 10 : null,
      scored_count: scored.count,
      unscored_new: unscored.count,
      top_matches: topMatches,
    });
  } catch (err) {
    console.error('Error fetching score stats:', err);
    res.status(500).json({ error: 'Failed to fetch score stats' });
  }
});

export default router;
