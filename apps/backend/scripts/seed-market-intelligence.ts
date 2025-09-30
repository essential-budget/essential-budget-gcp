#!/usr/bin/env bun

/**
 * Seed Market Intelligence Test Data
 *
 * This script populates the market intelligence tables with test data
 * for development and testing purposes.
 */

import { db } from '../src/lib/db';

async function seed() {
  console.log('🌱 Seeding Market Intelligence data...');

  try {
    // Add test sources
    const sources = await db.query<{ id: string }>(`
      INSERT INTO market_intelligence_sources (source_type, source_identifier, source_name, category)
      VALUES
        ('youtube', '@BudgetingBasics', 'Budgeting Basics Channel', 'education'),
        ('reddit', 'r/personalfinance', 'Personal Finance Reddit', 'community'),
        ('blog', 'mintblog.com', 'Mint Official Blog', 'competitor'),
        ('twitter', '@YNABofficial', 'YNAB Twitter', 'competitor')
      ON CONFLICT (source_type, source_identifier) DO NOTHING
      RETURNING *
    `);
    console.log(`✅ Created ${sources.rows.length} sources`);

    // Add test raw content
    const existingSource = await db.query<{ id: string }>('SELECT id FROM market_intelligence_sources LIMIT 1');
    const sourceId = sources.rows[0]?.id || existingSource.rows[0].id;

    const rawContent = await db.query<{ id: string }>(`
      INSERT INTO market_intelligence_raw_content (
        source_id,
        content_url,
        title,
        content,
        author,
        published_at
      )
      VALUES
        ($1, 'https://example.com/article1', 'Best Budget Apps 2025',
         'Looking for alternatives to Mint? Here are the top budget tracking apps...',
         'Finance Expert', NOW() - INTERVAL '2 days'),
        ($1, 'https://example.com/article2', 'YNAB vs Mint Comparison',
         'Detailed comparison of YNAB and Mint features, pricing, and user experience...',
         'App Reviewer', NOW() - INTERVAL '5 days'),
        ($1, 'https://reddit.com/post1', 'Need help with expense tracking',
         'I have been using spreadsheets but want something more automated...',
         'reddit_user_123', NOW() - INTERVAL '1 day')
      RETURNING *
    `, [sourceId]);
    console.log(`✅ Created ${rawContent.rows.length} raw content items`);

    // Add processed data for the first content
    const processedData = await db.query<{ id: string }>(`
      INSERT INTO market_intelligence_processed (
        raw_content_id,
        key_points,
        sentiment,
        topics,
        competitor_mentions,
        feature_requests,
        pain_points,
        market_trends,
        confidence_score,
        processing_model
      )
      VALUES
        ($1,
         ARRAY['Mint alternatives in demand', 'Users want automatic categorization', 'Privacy concerns growing'],
         'positive',
         ARRAY['budgeting', 'expense-tracking', 'personal-finance'],
         '{"mint": 5, "ynab": 3, "quicken": 2}'::jsonb,
         ARRAY['Automatic bank sync', 'Better mobile app', 'Offline mode'],
         ARRAY['Complex setup', 'Subscription costs', 'Limited customization'],
         ARRAY['Growing demand for privacy-focused apps', 'AI-powered insights trending'],
         0.85,
         'gemini-2.0-flash'
        )
      RETURNING *
    `, [rawContent.rows[0]?.id]);
    console.log(`✅ Created ${processedData.rows.length} processed items`);

    // Add brand mentions
    const brandMentions = await db.query(`
      INSERT INTO market_intelligence_brand_mentions (
        processed_id,
        brand_name,
        mention_context,
        sentiment,
        is_competitor,
        relevance_score
      )
      VALUES
        ($1, 'Mint', 'Mint is shutting down and users are looking for alternatives', 'negative', true, 0.95),
        ($1, 'YNAB', 'YNAB offers great budgeting but expensive subscription', 'mixed', true, 0.88),
        ($1, 'MyEBApp', 'Never heard of MyEBApp but sounds interesting', 'neutral', false, 0.65)
      RETURNING *
    `, [processedData.rows[0]?.id]);
    console.log(`✅ Created ${brandMentions.rows.length} brand mentions`);

    // Add weekly summary
    const weeklySummary = await db.query(`
      INSERT INTO market_intelligence_weekly_summaries (
        week_start,
        week_end,
        executive_summary,
        key_insights,
        top_competitors,
        trending_topics,
        action_items,
        total_content_analyzed,
        total_mentions,
        sentiment_breakdown
      )
      VALUES (
        DATE_TRUNC('week', CURRENT_DATE)::date,
        (DATE_TRUNC('week', CURRENT_DATE) + INTERVAL '6 days')::date,
        'Significant opportunity in the budget tracking market due to Mint shutdown. Users actively seeking alternatives with specific feature requests.',
        ARRAY[
          'Mint shutdown creating market opportunity',
          'Users prioritize automatic bank sync and privacy',
          'Subscription fatigue is a concern'
        ],
        '{"mint": {"mentions": 45, "sentiment": "negative"}, "ynab": {"mentions": 28, "sentiment": "mixed"}}'::jsonb,
        '{"budgeting": 67, "expense-tracking": 54, "mint-alternative": 41}'::jsonb,
        ARRAY[
          'Implement bank sync feature',
          'Create comparison page vs competitors',
          'Launch targeted marketing campaign'
        ],
        150,
        89,
        '{"positive": 45, "neutral": 28, "negative": 16}'::jsonb
      )
      ON CONFLICT (week_start) DO NOTHING
      RETURNING *
    `);
    console.log(`✅ Created ${weeklySummary.rows.length} weekly summaries`);

    console.log('✨ Market Intelligence data seeded successfully!');
  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  } finally {
    await db.end();
  }
}

// Run the seed function
seed();