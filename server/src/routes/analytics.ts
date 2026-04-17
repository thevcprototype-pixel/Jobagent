import { Router, Request, Response } from 'express';
import { getFunnel, getPatterns, getRecommendations } from '../services/analytics.js';

const router = Router();

function getRange(req: Request): string | undefined {
  const r = req.query.range;
  if (typeof r === 'string') return r;
  return undefined;
}

// GET /api/analytics/funnel
router.get('/funnel', (req: Request, res: Response) => {
  try {
    res.json(getFunnel(getRange(req)));
  } catch (err) {
    console.error('Error computing funnel:', err);
    res.status(500).json({ error: 'Failed to compute funnel' });
  }
});

// GET /api/analytics/patterns
router.get('/patterns', (req: Request, res: Response) => {
  try {
    res.json(getPatterns(getRange(req)));
  } catch (err) {
    console.error('Error computing patterns:', err);
    res.status(500).json({ error: 'Failed to compute patterns' });
  }
});

// GET /api/analytics/recommendations
router.get('/recommendations', (req: Request, res: Response) => {
  try {
    res.json({ recommendations: getRecommendations(getRange(req)) });
  } catch (err) {
    console.error('Error computing recommendations:', err);
    res.status(500).json({ error: 'Failed to compute recommendations' });
  }
});

export default router;
