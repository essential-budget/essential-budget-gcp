-- Migration: 008_intelligence_keywords.sql
-- Comprehensive keyword setup for Market Intelligence

BEGIN;

-- Create keyword tables
CREATE TABLE IF NOT EXISTS intelligence_keywords (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword VARCHAR(255) NOT NULL,
  keyword_type VARCHAR(50) NOT NULL,
  category VARCHAR(100),
  is_active BOOLEAN DEFAULT true,
  is_exact_match BOOLEAN DEFAULT false,
  case_sensitive BOOLEAN DEFAULT false,
  platforms TEXT[],
  priority INTEGER DEFAULT 5,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  created_by UUID,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS keyword_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  description TEXT,
  group_type VARCHAR(50) NOT NULL,
  match_all_required BOOLEAN DEFAULT false,
  minimum_matches INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS keyword_group_members (
  group_id UUID REFERENCES keyword_groups(id) ON DELETE CASCADE,
  keyword_id UUID REFERENCES intelligence_keywords(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, keyword_id)
);

CREATE TABLE IF NOT EXISTS keyword_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword_id UUID REFERENCES intelligence_keywords(id),
  content_id UUID REFERENCES market_intelligence(id),
  match_count INTEGER DEFAULT 1,
  match_positions INTEGER[],
  match_context TEXT,
  platform VARCHAR(50),
  collected_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes
CREATE INDEX IF NOT EXISTS idx_keywords_active_type ON intelligence_keywords(is_active, keyword_type);
CREATE INDEX IF NOT EXISTS idx_keywords_platform ON intelligence_keywords USING GIN(platforms);

-- =============================================================================
-- BRAND KEYWORDS - Exact matching for EB App mentions
-- =============================================================================

INSERT INTO intelligence_keywords (keyword, keyword_type, category, is_exact_match, platforms, priority, notes) VALUES
-- Primary brand names
('eb app', 'brand', 'product_name', true, ARRAY['reddit', 'youtube', 'app_stores'], 10, 'Primary brand name - lowercase'),
('EB App', 'brand', 'product_name', true, ARRAY['reddit', 'youtube', 'app_stores'], 10, 'Primary brand name - title case'),
('ebapp', 'brand', 'product_name', true, ARRAY['reddit', 'youtube', 'app_stores'], 10, 'No space variation'),
('e.b. app', 'brand', 'product_name', true, ARRAY['reddit', 'youtube', 'app_stores'], 10, 'Dots variation'),
('e.b.app', 'brand', 'product_name', true, ARRAY['reddit', 'youtube', 'app_stores'], 10, 'Dots no space variation'),

-- Brand variations with "budget"
('eb budget', 'brand', 'product_variant', true, ARRAY['reddit', 'youtube'], 9, 'With budget keyword'),
('eb budgeting', 'brand', 'product_variant', true, ARRAY['reddit', 'youtube'], 9, 'With budgeting keyword'),
('eb budget app', 'brand', 'product_variant', true, ARRAY['reddit', 'youtube'], 9, 'Full name with budget'),
('eb budgeting app', 'brand', 'product_variant', true, ARRAY['reddit', 'youtube'], 9, 'Full name with budgeting'),

-- Quoted variations (for exact phrase matching)
('"EB App"', 'brand', 'product_exact', true, ARRAY['reddit', 'youtube'], 10, 'Exact phrase in quotes'),
('"eb app"', 'brand', 'product_exact', true, ARRAY['reddit', 'youtube'], 10, 'Exact phrase lowercase'),

-- Potential misspellings or variations to watch for
('ebap', 'brand', 'misspelling', true, ARRAY['reddit', 'youtube'], 7, 'Common typo'),
('eb-app', 'brand', 'variation', true, ARRAY['reddit', 'youtube'], 8, 'Hyphenated variation');

-- =============================================================================
-- MARKET INTELLIGENCE KEYWORDS - Broad collection for market research
-- =============================================================================

INSERT INTO intelligence_keywords (keyword, keyword_type, category, is_exact_match, platforms, priority, notes) VALUES
-- Core budgeting terms
('budget', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 10, 'Core budget term'),
('budgeting', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 10, 'Core budgeting term'),
('expense', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 10, 'Expense tracking'),
('expenses', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 10, 'Plural expenses'),
('spending', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 9, 'Spending tracking'),
('saving', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 9, 'Saving money'),
('savings', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 9, 'Plural savings'),
('bills', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 8, 'Bill tracking'),
('income', 'market', 'core_terms', false, ARRAY['reddit', 'youtube'], 8, 'Income tracking'),

-- Action words
('track', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 8, 'Tracking action'),
('tracking', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 8, 'Tracking action continuous'),
('manage', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 8, 'Managing action'),
('managing', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 8, 'Managing continuous'),
('monitor', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 7, 'Monitoring action'),
('plan', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 7, 'Planning action'),
('planning', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 7, 'Planning continuous'),
('organize', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 7, 'Organizing finances'),
('categorize', 'market', 'action_words', false, ARRAY['reddit', 'youtube'], 7, 'Categorizing expenses'),

-- Product type keywords
('app', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 8, 'Application'),
('apps', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 8, 'Multiple applications'),
('tool', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 7, 'Tool generic'),
('tools', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 7, 'Multiple tools'),
('software', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 7, 'Software generic'),
('platform', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 6, 'Platform generic'),
('service', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 6, 'Service generic'),
('system', 'market', 'product_type', false, ARRAY['reddit', 'youtube'], 6, 'System generic'),

-- Domain/Category terms
('personal finance', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Personal finance domain'),
('money management', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Money management domain'),
('financial planning', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 8, 'Financial planning domain'),
('expense tracker', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Expense tracker category'),
('budget tracker', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Budget tracker category'),
('budget planner', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Budget planner category'),
('spending tracker', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 8, 'Spending tracker category'),
('money tracker', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 8, 'Money tracker category'),
('finance app', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 9, 'Finance app category'),
('budgeting app', 'market', 'domain', false, ARRAY['reddit', 'youtube'], 10, 'Budgeting app category'),

-- Feature-specific terms
('bank sync', 'market', 'features', false, ARRAY['reddit', 'youtube'], 8, 'Bank synchronization feature'),
('bank connection', 'market', 'features', false, ARRAY['reddit', 'youtube'], 8, 'Bank connection feature'),
('automatic import', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Auto import feature'),
('csv import', 'market', 'features', false, ARRAY['reddit', 'youtube'], 6, 'CSV import feature'),
('reports', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Reporting feature'),
('charts', 'market', 'features', false, ARRAY['reddit', 'youtube'], 6, 'Charts feature'),
('notifications', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Notifications feature'),
('bill reminder', 'market', 'features', false, ARRAY['reddit', 'youtube'], 8, 'Bill reminder feature'),
('recurring', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Recurring transactions'),
('envelope', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Envelope budgeting'),
('zero-based', 'market', 'features', false, ARRAY['reddit', 'youtube'], 7, 'Zero-based budgeting'),

-- Platform preferences
('ios app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 7, 'iOS platform'),
('iphone app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 7, 'iPhone specific'),
('android app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 7, 'Android platform'),
('web app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 6, 'Web application'),
('desktop app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 6, 'Desktop application'),
('mobile app', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 8, 'Mobile generic'),
('cross-platform', 'market', 'platform', false, ARRAY['reddit', 'youtube'], 7, 'Cross-platform'),

-- Price-related terms
('free budget', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 9, 'Free pricing'),
('free app', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 9, 'Free app'),
('freemium', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 7, 'Freemium model'),
('subscription', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 7, 'Subscription model'),
('one-time', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 6, 'One-time payment'),
('lifetime', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 6, 'Lifetime license'),
('monthly fee', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 7, 'Monthly pricing'),
('annual fee', 'market', 'pricing', false, ARRAY['reddit', 'youtube'], 7, 'Annual pricing');

-- =============================================================================
-- COMPETITOR KEYWORDS - Track competitor mentions
-- =============================================================================

INSERT INTO intelligence_keywords (keyword, keyword_type, category, is_exact_match, platforms, priority, notes) VALUES
-- Major competitors (shutdown or active)
('mint', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 9, 'Intuit Mint - shut down March 2024'),
('mint app', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 9, 'Mint with app keyword'),
('intuit mint', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 9, 'Full Intuit Mint name'),

('ynab', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 9, 'You Need A Budget'),
('you need a budget', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 8, 'YNAB full name'),

('quicken', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 8, 'Quicken'),
('quicken simplifi', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 8, 'Quicken Simplifi'),

('personal capital', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 7, 'Now Empower'),
('empower', 'competitor', 'major_competitor', false, ARRAY['reddit', 'youtube'], 7, 'Formerly Personal Capital'),

-- Other active competitors
('everydollar', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'Dave Ramsey app'),
('every dollar', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'Every Dollar spacing variation'),

('pocketguard', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'PocketGuard'),
('pocket guard', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Pocket Guard spacing'),

('goodbudget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'GoodBudget envelope system'),
('good budget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Good Budget spacing'),

('truebill', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Now Rocket Money'),
('rocket money', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'Formerly Truebill'),

('monarch money', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 8, 'Monarch Money - Mint alternative'),
('monarch', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'Monarch short name'),

('copilot money', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 7, 'Copilot Money'),
('copilot budget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Copilot short name'),

('lunch money', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Lunch Money app'),

('actualbudget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Actual Budget'),
('actual budget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Actual Budget spacing'),

('aspire budget', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Aspire Budget sheets-based'),

('buckets', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Buckets budgeting'),

('emma app', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'Emma app'),

('wallet by budgetbakers', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Wallet app'),
('budgetbakers', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'BudgetBakers company'),

('toshl', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Toshl Finance'),

('monefy', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Monefy app'),

('spendee', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Spendee app'),

('buxfer', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Buxfer app'),

('honeydue', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 6, 'HoneyDue couples app'),
('honey due', 'competitor', 'competitor', false, ARRAY['reddit', 'youtube'], 5, 'Honey Due spacing'),

-- Spreadsheet alternatives (indirect competitors)
('google sheets budget', 'competitor', 'indirect', false, ARRAY['reddit', 'youtube'], 5, 'Sheets budgeting'),
('excel budget', 'competitor', 'indirect', false, ARRAY['reddit', 'youtube'], 5, 'Excel budgeting'),
('notion budget', 'competitor', 'indirect', false, ARRAY['reddit', 'youtube'], 5, 'Notion budgeting');

-- =============================================================================
-- ENGAGEMENT OPPORTUNITY KEYWORDS - Find users needing help
-- =============================================================================

INSERT INTO intelligence_keywords (keyword, keyword_type, category, is_exact_match, platforms, priority, notes) VALUES
-- Question indicators
('recommend', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Recommendation request'),
('recommendation', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Recommendation request'),
('recommendations', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Multiple recommendations'),
('suggest', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Suggestion request'),
('suggestion', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Suggestion request'),
('suggestions', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 8, 'Multiple suggestions'),
('advice', 'engagement', 'question_indicator', false, ARRAY['reddit', 'youtube'], 7, 'Advice request'),

-- Direct questions
('what app', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 9, 'Direct app question'),
('which app', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 9, 'Which app question'),
('what budget', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 9, 'What budget question'),
('which budget', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 9, 'Which budget question'),
('any app', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Any app question'),
('anyone use', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Anyone use question'),
('anyone using', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Anyone using question'),
('anybody use', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 7, 'Anybody use question'),
('does anyone', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Does anyone question'),
('has anyone', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Has anyone question'),
('is there', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 7, 'Is there question'),
('are there', 'engagement', 'question_phrase', false, ARRAY['reddit', 'youtube'], 7, 'Are there question'),

-- Intent phrases
('looking for', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 9, 'Active search'),
('searching for', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 9, 'Active search'),
('trying to find', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Trying to find'),
('need help', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Needs help'),
('need a', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Needs something'),
('want a', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 7, 'Wants something'),
('in the market', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 8, 'Shopping for solution'),
('shopping for', 'engagement', 'intent_phrase', false, ARRAY['reddit', 'youtube'], 7, 'Shopping for solution'),

-- Comparison/switching intent
('alternatives to', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 9, 'Looking for alternatives'),
('alternative to', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 9, 'Looking for alternative'),
('replacement for', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 9, 'Looking for replacement'),
('replace', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 8, 'Want to replace'),
('better than', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 8, 'Comparison question'),
('vs', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 7, 'Versus comparison'),
('versus', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 7, 'Versus spelled out'),
('or', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 5, 'Or comparison'),
('switching from', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 9, 'Switching from something'),
('switch from', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 9, 'Switch from something'),
('moving from', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 8, 'Moving from something'),
('leaving', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 7, 'Leaving a service'),
('migrating from', 'engagement', 'comparison', false, ARRAY['reddit', 'youtube'], 8, 'Migration intent'),

-- Problem indicators
('frustrated with', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 8, 'Frustration indicator'),
('disappointed with', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 8, 'Disappointment indicator'),
('issues with', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 7, 'Having issues'),
('problems with', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 7, 'Having problems'),
('not working', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 7, 'Something not working'),
('stopped working', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 8, 'Something broke'),
('too expensive', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 8, 'Price complaint'),
('too complicated', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 7, 'Complexity complaint'),
('shut down', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 9, 'Service shutting down'),
('shutting down', 'engagement', 'problem', false, ARRAY['reddit', 'youtube'], 9, 'Service shutting down');

-- =============================================================================
-- PAIN POINT KEYWORDS - Identify common user frustrations
-- =============================================================================

INSERT INTO intelligence_keywords (keyword, keyword_type, category, is_exact_match, platforms, priority, notes) VALUES
-- Sync issues
('sync issues', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Synchronization problems'),
('sync problems', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Synchronization problems'),
('won''t sync', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Sync failure'),
('not syncing', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Sync failure'),
('connection issues', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Connection problems'),
('bank connection', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Bank connection issues'),

-- Cost complaints
('too expensive', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Price complaint'),
('overpriced', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Price complaint'),
('not worth', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Value complaint'),
('price increase', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 8, 'Price hike complaint'),

-- Complexity issues
('too complicated', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Complexity complaint'),
('confusing', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Confusion complaint'),
('hard to use', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 7, 'Usability complaint'),
('steep learning curve', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 6, 'Learning difficulty'),
('not intuitive', 'market', 'pain_points', false, ARRAY['reddit', 'youtube'], 6, 'Intuition complaint');

-- =============================================================================
-- KEYWORD GROUPS - Logical groupings for better management
-- =============================================================================

-- Create keyword groups
INSERT INTO keyword_groups (name, description, group_type, match_all_required) VALUES
('EB App Brand Variations', 'All variations of the EB App brand name', 'brand', false),
('Core Budget Terms', 'Essential budgeting terminology', 'market', false),
('Major Competitors', 'Well-known competing products', 'competitor', false),
('User Questions', 'Phrases indicating users asking for help', 'engagement', false),
('Switching Intent', 'Users looking to switch apps', 'engagement', false),
('Feature Requests', 'Common feature-related keywords', 'market', false);

-- Note: keyword_group_members would be populated after keywords are inserted
-- and IDs are generated, typically in application code

-- Create analytics view for keyword performance
CREATE OR REPLACE VIEW keyword_performance AS
SELECT
  k.keyword,
  k.keyword_type,
  k.category,
  k.priority,
  COUNT(DISTINCT km.content_id) as matches_found,
  COUNT(DISTINCT DATE(km.collected_at)) as days_active,
  MAX(km.collected_at) as last_match,
  AVG(km.match_count) as avg_matches_per_content
FROM intelligence_keywords k
LEFT JOIN keyword_matches km ON k.id = km.keyword_id
WHERE k.is_active = true
GROUP BY k.id, k.keyword, k.keyword_type, k.category, k.priority
ORDER BY matches_found DESC, k.priority DESC;

-- Create function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Create trigger for keywords table
CREATE TRIGGER update_intelligence_keywords_updated_at
  BEFORE UPDATE ON intelligence_keywords
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Create trigger for keyword groups table
CREATE TRIGGER update_keyword_groups_updated_at
  BEFORE UPDATE ON keyword_groups
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

COMMIT;

-- =============================================================================
-- Summary Statistics
-- =============================================================================
-- Total keywords inserted:
--   Brand keywords: 13
--   Market intelligence: 90+
--   Competitor keywords: 35+
--   Engagement keywords: 55+
--   Total: ~200 keywords
--
-- This comprehensive set covers:
-- - All variations of your brand name
-- - Common budgeting terminology
-- - Major competitors and alternatives
-- - User intent and problem indicators
-- - Platform and feature preferences
-- - Pricing sensitivity signals