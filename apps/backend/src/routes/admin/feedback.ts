/**
 * Admin Feedback API Routes
 *
 * Manages user feedback collection and analysis
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { FeedbackRepository } from '../../repositories/admin-feedback.repository';
import { aiProvider } from '../../lib/ai-providers';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply admin authentication to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

// Feedback submission schema
const feedbackSchema = z.object({
  userId: z.string().uuid(),
  rawText: z.string().min(1).max(5000),
});

/**
 * POST /api/admin/feedback/submit
 * Submit and process feedback with AI
 */
app.post('/submit', async (c) => {
  try {
    const body = await c.req.json();
    const validated = feedbackSchema.parse(body);

    // Process feedback with AI to extract insights
    const aiAnalysis = await analyzeFeedbackWithAI(validated.rawText);

    // Store feedback in database using repository
    const feedbackRepo = new FeedbackRepository();
    const feedback = await feedbackRepo.create({
      userId: validated.userId,
      rawText: validated.rawText,
      aiTitle: aiAnalysis.title,
      aiType: aiAnalysis.type,
      aiSentiment: aiAnalysis.sentiment,
      aiFeatures: aiAnalysis.features,
      processedAt: new Date(),
    });

    return c.json({
      success: true,
      feedbackId: feedback.id,
      analysis: aiAnalysis,
    });
  } catch (error) {
    console.error('Feedback submission error:', error);
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid feedback data', details: error.issues }, 400);
    }
    return c.json({ error: 'Failed to submit feedback' }, 500);
  }
});

/**
 * GET /api/admin/feedback/analysis
 * Get AI-aggregated feedback insights
 */
app.get('/analysis', async (c) => {
  try {
    const timeRange = c.req.query('range') as '24h' | '7d' | '30d' | '90d' || '7d';

    const feedbackRepo = new FeedbackRepository();
    const analysis = await feedbackRepo.getAnalysis(timeRange);

    return c.json({
      summary: {
        types: analysis.types,
      },
      insights: {
        topConcerns: analysis.topConcerns,
        topPraise: analysis.topPraise,
        featureRequests: analysis.featureRequests,
      },
    });
  } catch (error) {
    console.error('Feedback analysis error:', error);
    return c.json({ error: 'Failed to fetch feedback analysis' }, 500);
  }
});

/**
 * GET /api/admin/feedback/trends
 * Get sentiment and category trends over time
 */
app.get('/trends', async (c) => {
  try {
    const days = parseInt(c.req.query('days') || '30');

    const feedbackRepo = new FeedbackRepository();
    const trends = await feedbackRepo.getTrends(days);

    const trendsByDate = trends.reduce((acc: Record<string, {
      date: string;
      types: Record<string, number>;
      avgSentiment: number;
      totalCount: number;
    }>, curr) => {
      const date = curr.date;
      if (!acc[date]) {
        acc[date] = {
          date,
          types: {},
          avgSentiment: 0,
          totalCount: 0,
        };
      }
      acc[date].types[curr.type] = curr.count;
      acc[date].avgSentiment =
        (acc[date].avgSentiment * acc[date].totalCount +
         curr.avgSentiment * curr.count) /
        (acc[date].totalCount + curr.count);
      acc[date].totalCount += curr.count;
      return acc;
    }, {});

    return c.json({
      trends: Object.values(trendsByDate),
    });
  } catch (error) {
    console.error('Feedback trends error:', error);
    return c.json({ error: 'Failed to fetch feedback trends' }, 500);
  }
});

/**
 * GET /api/admin/feedback/list
 * Get paginated list of feedback
 */
app.get('/list', async (c) => {
  try {
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '20');
    const type = c.req.query('type');
    const minSentiment = c.req.query('minSentiment');

    const feedbackRepo = new FeedbackRepository();
    const { feedback, total } = await feedbackRepo.findAll({
      page,
      limit,
      type,
      minSentiment: minSentiment ? parseInt(minSentiment) : undefined,
    });

    return c.json({
      feedback,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Feedback list error:', error);
    return c.json({ error: 'Failed to fetch feedback list' }, 500);
  }
});

// Helper function to analyze feedback with AI
async function analyzeFeedbackWithAI(text: string) {
  try {
    const prompt = `Analyze the following user feedback and extract:
1. A short title (max 50 chars)
2. Type: bug, feature, general, complaint, praise
3. Sentiment: 1-5 rating (1=very negative, 5=very positive)
4. Features: list of app features mentioned

Feedback: ${text}

Response format:
{
  "title": "...",
  "type": "...",
  "sentiment": 3,
  "features": ["feature1", "feature2"]
}`;

    const response = await aiProvider.getCompletion([
      { role: 'system', content: 'You are a feedback analysis assistant. Respond only with valid JSON.' },
      { role: 'user', content: prompt }
    ], 'low', 0.3);

    return JSON.parse(response.content || '{}');
  } catch (error) {
    console.error('AI feedback analysis error:', error);
    // Return default values if AI fails
    return {
      title: text.substring(0, 50),
      type: 'general',
      sentiment: 3,
      features: [],
    };
  }
}


export default app;