import { BaseRepository } from './base.repository';
import type { AffiliateWithDetails } from './affiliates.repository';

/**
 * DeterministicOffersRepository
 *
 * Single Responsibility: Detect affiliate offers using deterministic
 * keyword and balance-based matching (no AI).
 *
 * This repository uses fast PostgreSQL queries with GIN indexes and normalized
 * text matching to identify relevant offers in < 100ms.
 */

// ====================================================================
// TYPES
// ====================================================================

export interface BudgetData {
  items: BudgetItem[];
  accounts: BudgetAccount[];
  categories: Map<string, CategoryInfo>;
}

export interface BudgetItem {
  id: string;
  name: string;
  category_name: string | null;
  category_type: 'I' | 'E' | 'T' | null;
  account_name: string | null;
  schedule_amount: number; // in cents
  schedule_repeat: boolean;
  schedule_is_weekly: boolean;
  schedule_interval: number | null;
}

export interface BudgetAccount {
  id: string;
  name: string;
  balance: number; // in cents
}

export interface CategoryInfo {
  name: string;
  type: 'I' | 'E' | 'T';
}

export interface WeightedSearchTerm {
  term: string;
  weight: number;
  source: 'category' | 'item';
}

export interface Classifications {
  // Account classifications
  checkingAccounts: BudgetAccount[];
  savingsAccounts: BudgetAccount[];
  totalCheckingBalance: number; // in cents
  totalSavingsBalance: number; // in cents
  totalBalance: number; // in cents

  // Item classifications
  subscriptions: BudgetItem[];
  totalMonthlySubscriptionCost: number; // in cents

  // Debt classifications
  autoLoans: BudgetItem[];
  mortgages: BudgetItem[];
  studentLoans: BudgetItem[];
  creditCards: BudgetItem[];
  totalMonthlyDebtPayment: number; // in cents
  debtToIncomeRatio: number; // percentage

  // Income/expense metrics
  monthlyIncome: number; // in cents
  monthlyExpenses: number; // in cents
  monthlySurplus: number; // in cents (can be negative)

  // Normalized item names for keyword matching
  normalizedItemNames: string[];
}

export interface OfferMatch {
  affiliate: AffiliateWithDetails;
  matchReason: string;
  matchedKeywords: string[];
  estimatedSavings: number; // in cents
  confidence: number; // 0-1
}

// ====================================================================
// KEYWORD DEFINITIONS (Comprehensive lists from plan)
// ====================================================================

const CHECKING_KEYWORDS = [
  'checking',
  'checking account',
  'chk',
  'check',
  'operating account',
  'primary account',
  'main account',
  'bank account',
];

const SAVINGS_KEYWORDS = [
  'saving',
  'savings',
  'savings account',
  'emergency fund',
  'reserve',
  'rainy day fund',
  'nest egg',
];

const SUBSCRIPTION_KEYWORDS = [
  // Streaming
  'netflix',
  'hulu',
  'disney+',
  'disney plus',
  'hbo max',
  'hbo',
  'max',
  'paramount+',
  'peacock',
  'apple tv+',
  'discovery+',
  'espn+',
  'showtime',
  'starz',
  'crunchyroll',
  'funimation',
  // Music
  'spotify',
  'apple music',
  'youtube premium',
  'youtube music',
  'pandora',
  // Amazon
  'amazon prime',
  'prime video',
  'audible',
  'kindle unlimited',
  // Software
  'adobe',
  'creative cloud',
  'microsoft 365',
  'office 365',
  'dropbox',
  'icloud storage',
  'google one',
  'onedrive',
  // VPN
  'nordvpn',
  'expressvpn',
  'surfshark',
  'vpn',
  // Fitness
  'peloton',
  'noom',
  'fitbit premium',
  'apple fitness',
  'beachbody',
  // Wellness
  'headspace',
  'calm',
  'meditation',
  'yoga',
  // Education
  'masterclass',
  'skillshare',
  'coursera',
  'udemy',
  'linkedin learning',
];

const UTILITY_KEYWORDS = [
  'electric',
  'electricity',
  'power bill',
  'water bill',
  'water',
  'gas bill',
  'natural gas',
  'sewer',
  'trash',
  'garbage',
  'waste',
  'internet',
  'wifi',
  'broadband',
  'phone bill',
  'cell phone',
  'mobile phone',
  'wireless',
];

const AUTO_LOAN_KEYWORDS = [
  'car payment',
  'auto loan',
  'vehicle loan',
  'car loan',
  'auto finance',
  'vehicle payment',
  'car note',
  'automobile loan',
  'truck payment',
  'suv payment',
  'lease payment',
  'car lease',
  'vehicle lease',
];

const MORTGAGE_KEYWORDS = [
  'mortgage',
  'home loan',
  'house payment',
  'mortgage payment',
  'home equity',
  'heloc',
  'refinance',
  'home refinance',
  'fha loan',
  'va loan',
  'conventional loan',
  'jumbo loan',
  'reverse mortgage',
];

const STUDENT_LOAN_KEYWORDS = [
  'student loan',
  'student debt',
  'college loan',
  'university loan',
  'federal student loan',
  'private student loan',
  'sallie mae',
  'navient',
  'great lakes',
  'nelnet',
  'grad loan',
  'education loan',
];

const CREDIT_CARD_KEYWORDS = [
  'credit card',
  'visa',
  'mastercard',
  'amex',
  'american express',
  'discover',
  'card payment',
];

// ====================================================================
// REPOSITORY CLASS
// ====================================================================

export class DeterministicOffersRepository extends BaseRepository<unknown> {
  /**
   * Fetch all budget data needed for offer detection
   * SECURITY: Caller must verify budget access before calling this method
   */
  async fetchUserBudgetData(budgetId: string): Promise<BudgetData> {
    // Fetch items with schedules and categories
    // row-security-ignore: budget_id passed from route after budget access verification via ensureBudgetAccess()
    const items = await this.sqlClient<BudgetItem[]>`
      SELECT
        i.id,
        i.name,
        c.name as category_name,
        c.type as category_type,
        a.name as account_name,
        s.amount as schedule_amount,
        s.is_repeating as schedule_repeat,
        s.is_weekly as schedule_is_weekly,
        s.interval_every as schedule_interval
      FROM items i
      LEFT JOIN schedules s ON s.item_id = i.id
      LEFT JOIN categories c ON c.id = i.category_id
      LEFT JOIN accounts a ON a.id = i.account_id
      WHERE i.budget_id = ${budgetId}
    `;

    // row-security-ignore: Called after route-level authorization; caller verifies budget access
    // Fetch accounts
    const accounts = await this.sqlClient<BudgetAccount[]>`
      SELECT id, name, balance
      FROM accounts
      WHERE budget_id = ${budgetId}
    `;

    // Build categories map
    const categories = new Map<string, CategoryInfo>();
    for (const item of items) {
      if (item.category_name && item.category_type) {
        categories.set(item.category_name, {
          name: item.category_name,
          type: item.category_type,
        });
      }
    }

    return { items, accounts, categories };
  }

  /**
   * Classify accounts as checking or savings based on name keywords
   */
  classifyAccounts(accounts: BudgetAccount[]): {
    checkingAccounts: BudgetAccount[];
    savingsAccounts: BudgetAccount[];
    totalCheckingBalance: number;
    totalSavingsBalance: number;
    totalBalance: number;
  } {
    const checkingAccounts: BudgetAccount[] = [];
    const savingsAccounts: BudgetAccount[] = [];
    let totalCheckingBalance = 0;
    let totalSavingsBalance = 0;

    for (const account of accounts) {
      const normalizedName = this.normalizeText(account.name);

      // Check if name contains checking keywords
      const isChecking = CHECKING_KEYWORDS.some((kw) =>
        normalizedName.includes(kw),
      );

      // Check if name contains savings keywords
      const isSavings = SAVINGS_KEYWORDS.some((kw) =>
        normalizedName.includes(kw),
      );

      if (isChecking) {
        checkingAccounts.push(account);
        totalCheckingBalance += account.balance;
      } else if (isSavings) {
        savingsAccounts.push(account);
        totalSavingsBalance += account.balance;
      }
      // If neither, don't classify (could be credit card, investment, etc.)
    }

    const totalBalance = accounts.reduce((sum, a) => sum + a.balance, 0);

    return {
      checkingAccounts,
      savingsAccounts,
      totalCheckingBalance,
      totalSavingsBalance,
      totalBalance,
    };
  }

  /**
   * Identify subscriptions from recurring expenses
   * Excludes utilities, loans, and insurance
   */
  identifySubscriptions(recurringExpenses: BudgetItem[]): {
    subscriptions: BudgetItem[];
    totalMonthlySubscriptionCost: number;
  } {
    const subscriptions: BudgetItem[] = [];
    let totalMonthlySubscriptionCost = 0;

    for (const item of recurringExpenses) {
      const normalizedName = this.normalizeText(item.name);

      // Check if it's a utility (exclude from subscriptions)
      const isUtility = UTILITY_KEYWORDS.some((kw) =>
        normalizedName.includes(kw),
      );
      if (isUtility) continue;

      // Check if it's a loan (exclude from subscriptions)
      const isLoan = [
        ...AUTO_LOAN_KEYWORDS,
        ...MORTGAGE_KEYWORDS,
        ...STUDENT_LOAN_KEYWORDS,
      ].some((kw) => normalizedName.includes(kw));
      if (isLoan) continue;

      // Check if it contains subscription keywords
      const isSubscription = SUBSCRIPTION_KEYWORDS.some((kw) =>
        normalizedName.includes(kw),
      );

      if (isSubscription) {
        subscriptions.push(item);
        totalMonthlySubscriptionCost += Math.abs(item.schedule_amount);
      }
    }

    return { subscriptions, totalMonthlySubscriptionCost };
  }

  /**
   * Identify debt payments from recurring expenses
   */
  identifyDebtPayments(
    recurringExpenses: BudgetItem[],
    monthlyIncome: number,
  ): {
    autoLoans: BudgetItem[];
    mortgages: BudgetItem[];
    studentLoans: BudgetItem[];
    creditCards: BudgetItem[];
    totalMonthlyDebtPayment: number;
    debtToIncomeRatio: number;
  } {
    const autoLoans: BudgetItem[] = [];
    const mortgages: BudgetItem[] = [];
    const studentLoans: BudgetItem[] = [];
    const creditCards: BudgetItem[] = [];
    let totalMonthlyDebtPayment = 0;

    for (const item of recurringExpenses) {
      const normalizedName = this.normalizeText(item.name);
      const amount = Math.abs(item.schedule_amount);

      // Check each debt category
      if (AUTO_LOAN_KEYWORDS.some((kw) => normalizedName.includes(kw))) {
        autoLoans.push(item);
        totalMonthlyDebtPayment += amount;
      } else if (MORTGAGE_KEYWORDS.some((kw) => normalizedName.includes(kw))) {
        mortgages.push(item);
        totalMonthlyDebtPayment += amount;
      } else if (
        STUDENT_LOAN_KEYWORDS.some((kw) => normalizedName.includes(kw))
      ) {
        studentLoans.push(item);
        totalMonthlyDebtPayment += amount;
      } else if (
        CREDIT_CARD_KEYWORDS.some((kw) => normalizedName.includes(kw))
      ) {
        creditCards.push(item);
        totalMonthlyDebtPayment += amount;
      }
    }

    // Calculate debt-to-income ratio
    const debtToIncomeRatio =
      monthlyIncome > 0 ? (totalMonthlyDebtPayment / monthlyIncome) * 100 : 0;

    return {
      autoLoans,
      mortgages,
      studentLoans,
      creditCards,
      totalMonthlyDebtPayment,
      debtToIncomeRatio,
    };
  }

  /**
   * Classify all budget data
   */
  classifyBudgetData(budgetData: BudgetData): Classifications {
    // Classify accounts
    const accountClassifications = this.classifyAccounts(budgetData.accounts);

    // Calculate income and expenses
    const recurringExpenses = budgetData.items.filter(
      (i) => i.category_type === 'E' && i.schedule_repeat,
    );
    const recurringIncome = budgetData.items.filter(
      (i) => i.category_type === 'I' && i.schedule_repeat,
    );

    const monthlyIncome = recurringIncome.reduce(
      (sum, i) => sum + i.schedule_amount,
      0,
    );
    const monthlyExpenses = recurringExpenses.reduce(
      (sum, i) => sum + Math.abs(i.schedule_amount),
      0,
    );
    const monthlySurplus = monthlyIncome - monthlyExpenses;

    // Identify subscriptions
    const subscriptionData = this.identifySubscriptions(recurringExpenses);

    // Identify debt
    const debtData = this.identifyDebtPayments(
      recurringExpenses,
      monthlyIncome,
    );

    // Normalize all item names for keyword matching
    const normalizedItemNames = budgetData.items.map((i) =>
      this.normalizeText(i.name),
    );

    return {
      ...accountClassifications,
      ...subscriptionData,
      ...debtData,
      monthlyIncome,
      monthlyExpenses,
      monthlySurplus,
      normalizedItemNames,
    };
  }

  /**
   * Detect offers for a budget (high-level orchestration method)
   * @param userId PostgreSQL user ID (not used for now, but reserved for future personalization)
   * @param budgetId Budget ID to analyze
   * @returns Array of matched affiliates
   */
  async detectOffers(
    userId: string,
    budgetId: string,
  ): Promise<AffiliateWithDetails[]> {
    // Step 1: Fetch budget data
    const budgetData = await this.fetchUserBudgetData(budgetId);

    // Step 2: Classify budget data
    const classifications = this.classifyBudgetData(budgetData);

    // Step 3: Match affiliates based on classifications
    // TODO: Use userId for tier determination when MAU tracking is implemented
    const tier = 0; // Default tier for now
    return await this.matchAffiliates(classifications, tier);
  }

  /**
   * Match affiliates based on classifications
   * Returns affiliates that meet trigger criteria
   *
   * Fallback: If no matches found, returns top 8 offers by commission
   * to ensure users always see relevant offers
   */
  async matchAffiliates(
    classifications: Classifications,
    tier: number = 0,
  ): Promise<AffiliateWithDetails[]> {
    // row-security-ignore: System operation - affiliates table is public catalog data
    // Query affiliates that match criteria using fast GIN/B-tree indexes
    const matchedAffiliates = await this.sqlClient<AffiliateWithDetails[]>`
      SELECT *
      FROM affiliates
      WHERE enabled = true
        AND tier <= ${tier}
        AND (
          -- Balance-based triggers
          (trigger_min_total_balance IS NOT NULL
           AND trigger_min_total_balance <= ${classifications.totalBalance})
          OR
          (trigger_min_checking_balance IS NOT NULL
           AND trigger_min_checking_balance <= ${classifications.totalCheckingBalance})
          OR
          (trigger_min_savings_balance IS NOT NULL
           AND trigger_min_savings_balance <= ${classifications.totalSavingsBalance})
          OR
          (trigger_min_monthly_surplus IS NOT NULL
           AND trigger_min_monthly_surplus <= ${classifications.monthlySurplus})
          OR
          -- Keyword-based triggers (array overlap using GIN index)
          (trigger_keywords IS NOT NULL
           AND array_length(trigger_keywords, 1) > 0
           AND trigger_keywords && ${classifications.normalizedItemNames})
        )
      ORDER BY commission_amount DESC, ui_priority ASC
      LIMIT 20
    `;

    // Fallback: If no matches found, return top offers by commission
    // This ensures users always see at least 5-8 offers
    if (matchedAffiliates.length === 0) {
      // row-security-ignore: System operation - affiliates table is public catalog data
      const topOffers = await this.sqlClient<AffiliateWithDetails[]>`
        SELECT *
        FROM affiliates
        WHERE enabled = true
          AND tier <= ${tier}
        ORDER BY commission_amount DESC, ui_priority ASC
        LIMIT 8
      `;
      return topOffers;
    }

    return matchedAffiliates;
  }

  /**
   * Get distinct expense category names from user's budget
   * Used for Amazon product matching via full-text search
   *
   * @param budgetId - Budget ID to get categories from
   * @returns Array of unique expense category names
   */
  async getUserCategoryNames(budgetId: string): Promise<string[]> {
    const categories = await this.sqlClient<Array<{ name: string }>>`
      SELECT DISTINCT name
      FROM categories
      WHERE budget_id = ${budgetId}
        AND type = 'E'
        AND name IS NOT NULL
        AND name != ''
      ORDER BY name
    `;

    return categories.map((c) => c.name);
  }

  /**
   * Get weighted search terms from categories and top items
   * Categories get higher base weight, items weighted by amount
   *
   * @param pgUserId - PostgreSQL user ID for RLS
   * @param budgetId - Budget ID to analyze
   * @returns Array of search terms with weights, sorted by weight desc
   */
  async getWeightedSearchTerms(
    pgUserId: string,
    budgetId: string,
  ): Promise<WeightedSearchTerm[]> {
    // Get expense categories with item count as weight factor
    const categories = await this.sqlClient<
      Array<{ name: string; item_count: string }>
    >`
      SELECT c.name, COUNT(i.id)::text as item_count
      FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      LEFT JOIN items i ON i.category_id = c.id AND i.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND c.type = 'E'
        AND c.name IS NOT NULL
        AND c.name != ''
      GROUP BY c.id, c.name
      ORDER BY COUNT(i.id) DESC
    `;

    // Get top 25 expense items by monthly amount
    // Amount is in schedules table, recurrence is is_weekly + interval_every
    const items = await this.sqlClient<
      Array<{ name: string; category_name: string; monthly_amount: string }>
    >`
      SELECT DISTINCT ON (i.id)
        i.name,
        c.name as category_name,
        ABS(s.amount * CASE
          WHEN NOT s.is_repeating THEN 0.083  -- one-time, treat as yearly
          WHEN s.is_weekly AND COALESCE(s.interval_every, 1) = 1 THEN 4.33  -- weekly
          WHEN s.is_weekly AND COALESCE(s.interval_every, 1) = 2 THEN 2.17  -- biweekly
          WHEN NOT s.is_weekly AND COALESCE(s.interval_every, 1) = 1 THEN 1  -- monthly
          WHEN NOT s.is_weekly AND COALESCE(s.interval_every, 1) = 3 THEN 0.33  -- quarterly
          WHEN NOT s.is_weekly AND COALESCE(s.interval_every, 1) = 12 THEN 0.083  -- yearly
          ELSE 1
        END)::text as monthly_amount
      FROM items i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      JOIN categories c ON c.id = i.category_id AND c.budget_id = i.budget_id
      JOIN schedules s ON s.item_id = i.id
      WHERE i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND c.type = 'E'
        AND i.name IS NOT NULL
        AND i.name != ''
      ORDER BY i.id, ABS(s.amount) DESC
      LIMIT 25
    `;

    const terms: WeightedSearchTerm[] = [];
    const seenTerms = new Set<string>();

    // Add categories with base weight 10, +1 per item in category
    for (const cat of categories) {
      const normalized = cat.name.toLowerCase().trim();
      if (!seenTerms.has(normalized)) {
        seenTerms.add(normalized);
        terms.push({
          term: cat.name,
          weight: 10 + parseInt(cat.item_count, 10),
          source: 'category',
        });
      }
    }

    // Add item names with weight based on monthly amount (max 8)
    const maxAmount =
      items.length > 0
        ? Math.max(...items.map((i) => parseFloat(i.monthly_amount)))
        : 1;

    for (const item of items) {
      const normalized = item.name.toLowerCase().trim();
      if (!seenTerms.has(normalized)) {
        seenTerms.add(normalized);
        // Weight 1-8 based on relative amount
        const relativeWeight = Math.ceil(
          (parseFloat(item.monthly_amount) / maxAmount) * 8,
        );
        terms.push({
          term: item.name,
          weight: Math.max(1, relativeWeight),
          source: 'item',
        });
      }
    }

    // Sort by weight descending
    return terms.sort((a, b) => b.weight - a.weight);
  }

  /**
   * Normalize text for case-insensitive matching
   * (lowercase + trim + single spaces)
   */
  private normalizeText(text: string): string {
    return text.toLowerCase().trim().replace(/\s+/g, ' ');
  }
}

/**
 * Factory function to create repository instance
 */
export function createDeterministicOffersRepository(
  options?: import('./base.repository').RepositoryOptions,
): DeterministicOffersRepository {
  return new DeterministicOffersRepository(options);
}
