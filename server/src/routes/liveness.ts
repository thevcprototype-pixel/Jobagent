import { Router, Request, Response } from 'express';
import { getDb } from '../db.js';
import {
  checkAndPersistLiveness,
  checkAndPersistLivenessBatch,
} from '../services/liveness-checker.js';

const router = Router();

// POST /api/jobs/:id/liveness — Run rule-based liveness inference
router.post('/:id/liveness', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const jobId = req.params.id as string;
    const job = db.prepare('SELECT id FROM jobs WHERE id = ?').get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const result = checkAndPersistLiveness(jobId);
    const updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
    res.json({ job: updated, liveness: result });
  } catch (err) {
    console.error('Error checking liveness:', err);
    res.status(500).json({ error: 'Failed to check liveness' });
  }
});

// POST /api/jobs/liveness-batch — Batch liveness inference
router.post('/liveness-batch', (req: Request, res: Response) => {
  try {
    const { job_ids } = req.body;

    if (!Array.isArray(job_ids) || job_ids.length === 0) {
      res.status(400).json({ error: 'job_ids must be a non-empty array' });
      return;
    }

    const ids = job_ids.slice(0, 100);
    const results = checkAndPersistLivenessBatch(ids);
    res.json({ checked: Object.keys(results).length, results });
  } catch (err) {
    console.error('Error batch checking liveness:', err);
    res.status(500).json({ error: 'Failed to batch check liveness' });
  }
});

export default router;
