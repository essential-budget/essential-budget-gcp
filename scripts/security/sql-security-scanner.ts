#!/usr/bin/env bun
/**
 * SQL Security Scanner - Combined AST + Regex Analysis
 *
 * A comprehensive security scanner that combines:
 * - TypeScript AST parsing (ts-morph) for accurate code structure analysis
 * - SQL AST parsing (pgsql-ast-parser) for query structure understanding
 * - Regex fallbacks for edge cases and additional pattern detection
 * - Dynamic schema analysis (optional) to auto-detect RLS requirements
 *
 * Security Checks:
 * 1. SQL Injection - String concatenation, unsafe templates, .unsafe() misuse
 * 2. Row-Level Security - Missing budget_id/user_id filters, budget_access verification
 * 3. TOCTOU Race Conditions - Check-then-act without transactions/locks
 *
 * Usage:
 *   bun scripts/security/sql-security-scanner.ts [path]
 *   bun scripts/security/sql-security-scanner.ts apps/backend/src
 *   bun scripts/security/sql-security-scanner.ts --dynamic    # Load RLS config from database
 *   bun scripts/security/sql-security-scanner.ts --help
 *
 * @module sql-security-scanner
 */

import { Project, SyntaxKind, SourceFile, Node } from 'ts-morph';
import { parse, Statement } from 'pgsql-ast-parser';
import { relative } from 'path';
import { analyzeSchema, getSecurityConfig } from './schema-analyzer';

// ============================================================================
// SECTION 1: TYPE DEFINITIONS
// ============================================================================

/** Severity levels for vulnerabilities */
type Severity = 'HIGH' | 'MEDIUM' | 'LOW';

/** Categories of security vulnerabilities */
type VulnerabilityCategory =
  | 'SQL_INJECTION'
  | 'RLS_BYPASS'
  | 'TOCTOU'
  | 'UNSAFE_PATTERN';

/** A detected security vulnerability */
interface Vulnerability {
  file: string;
  line: number;
  column: number;
  severity: Severity;
  category: VulnerabilityCategory;
  rule: string;
  message: string;
  code: string;
  recommendation: string;
}

/** Context passed to analysis functions */
interface AnalysisContext {
  filePath: string;
  sourceFile: SourceFile;
  vulnerabilities: Vulnerability[];
}

/** Extracted SQL query with metadata */
interface ExtractedQuery {
  sql: string;
  line: number;
  column: number;
  rawCode: string;
  hasSuppressionComment: boolean;
  isInTransaction: boolean;
  containingMethodName: string | null;
}

/** Result of SQL AST parsing */
interface ParsedSql {
  ast: Statement[];
  tables: TableReference[];
  parseError?: string;
}

/** A table reference with alias mapping */
interface TableReference {
  tableName: string;
  alias: string;
  joinType?: 'FROM' | 'JOIN' | 'LEFT_JOIN' | 'RIGHT_JOIN';
}

// ============================================================================
// SECTION 2: CONFIGURATION
// ============================================================================

/**
 * Table security scope configuration.
 * Can be loaded dynamically from database with --dynamic flag,
 * or uses hardcoded defaults below.
 *
 * IMPORTANT: When adding new tables to the database, either:
 * 1. Use --dynamic flag to auto-detect from database schema
 * 2. Or manually add tables here
 */
let CONFIG = {
  /**
   * Tables that MUST have budget_id filter or budget_access JOIN.
   * These contain budget-specific data accessible to all budget members.
   */
  budgetScopedTables: new Set([
    // Core budget data
    'flows',
    'items', // pre-107 name (kept so scans of migration SQL still classify)
    'accounts',
    'categories',
    'history',
    'history_partitioned',
    // Partitioned tables (active/archived)
    'transactions',
    'transactions_active',
    'transactions_archived',
    'transactions_partitioned',
    'flow_event_changes',
    'item_event_changes', // pre-107 name
    'item_event_changes_partitioned',
    'changes_active',
    'changes_archived',
    // Schedule-related (inherit via item_id → budget_id)
    'schedules',
    'schedule_deleted_positions',
    'schedule_resolved_positions',
    // Item position tracking
    'item_deleted_positions',
    'item_resolved_positions',
    // Other budget-scoped
    'transaction_hashes',
    'history_transactions',
    'budget_custom_icons',
  ]),

  /**
   * Tables that MUST have user_id filter.
   * These contain user-specific data not shared with others.
   */
  userScopedTables: new Set([
    // Identity (uses id = userId, not user_id)
    'users',
    // User preferences and settings
    'user_settings',
    'user_consent',
    'user_budget_sort',
    'email_preferences',
    'user_app_update_dismissals',
    // Notifications
    'notifications',
    'budget_update_notifications', // uses notified_user_id
    // Subscription/billing
    'subscriptions',
    // AI usage tracking
    'ai_sessions',
    'ai_usage',
    'ai_cost_monthly',
    // Plaid occupancy / Balance-call ledgers (unit economics)
    'plaid_account_month',
    'plaid_balance_call_month',
    'subscription_origins',
    // Theme interactions
    'theme_likes',
    'theme_bookmarks',
    'user_theme_list_state',
    // Icon set interactions
    'icon_set_likes',
    'icon_set_bookmarks',
    'user_icon_overrides',
    'user_icon_set_cache_state',
    // Budget interactions
    'budget_likes',
    // User blocking
    'blocked_users',
    // Analytics/reporting (user's own data)
    'affiliate_analytics',
    'frontend_errors',
    // Reporting (reporter_user_id)
    'flagged_budgets',
    // Attestations (when user_id is set)
    'attestations',
    // Support desk (migration 148). Tickets and attachments carry user_id;
    // messages and events are scoped through their ticket (see
    // parentScopedTables). Staff-side statements are suppressed one by one
    // with a justified row-security-ignore comment (slice plan decision 8).
    'support_tickets',
    'support_attachments',
    'support_messages',
    'support_ticket_events',
  ]),

  /**
   * User-scoped tables that have NO user_id column of their own: ownership
   * is the parent row's. A statement on one of these passes the user-id rule
   * when it scopes through the parent, either by joining the parent and
   * filtering the parent's user_id, or with an EXISTS subquery on the parent
   * that filters user_id (the spec §6 shape:
   * `EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = m.ticket_id AND
   * t.user_id = ${pgUserId})`). Without this the only way to write a correct
   * read of a child table would be to suppress the finding, which is the
   * escape hatch this list exists to avoid.
   */
  parentScopedTables: new Map<string, { parent: string }>([
    ['support_messages', { parent: 'support_tickets' }],
    ['support_ticket_events', { parent: 'support_tickets' }],
  ]),

  /** Tables requiring budget_access JOIN for authorization */
  budgetAccessRequiredTables: new Set(['budgets']),

  /**
   * Tables with "owned or public" dual-access model:
   * - Mutations (UPDATE/DELETE): MUST have owner_id filter
   * - Reads (SELECT): owner_id filter OR is_public check OR auth function
   *
   * Security model:
   * - Owner can always read/write their own content
   * - Public items (is_public=true) are readable by anyone
   * - Revoked items (is_revoked=true) are read-only, even for owner
   */
  ownedOrPublicTables: new Map<
    string,
    { ownerColumn: string; authFunction?: string }
  >([
    [
      'user_themes',
      { ownerColumn: 'user_id', authFunction: 'fn_user_can_view_theme' },
    ],
    [
      'icon_sets',
      { ownerColumn: 'creator_id', authFunction: 'fn_user_can_view_icon_set' },
    ],
  ]),

  /**
   * Tables that inherit security from a parent table via foreign key.
   * Security is enforced at the parent level; child queries must include FK filter.
   */
  inheritedSecurityTables: new Map<
    string,
    { parentTable: string; fkColumn: string }
  >([
    // Icon set children
    ['icon_set_items', { parentTable: 'icon_sets', fkColumn: 'icon_set_id' }],
    // Theme children
    ['theme_backgrounds', { parentTable: 'user_themes', fkColumn: 'theme_id' }],
    // AI message children (session has user_id)
    ['ai_messages', { parentTable: 'ai_sessions', fkColumn: 'session_id' }],
    // Schedule children (inherit security from schedules via schedule_id)
    [
      'schedule_monthly_dates',
      { parentTable: 'schedules', fkColumn: 'schedule_id' },
    ],
    [
      'schedule_weekdays',
      { parentTable: 'schedules', fkColumn: 'schedule_id' },
    ],
  ]),

  /**
   * Authorization tables requiring ownership verification for mutations.
   * These are the tables that control access to other resources.
   * Mutations must embed an EXISTS check verifying the actor has owner permission.
   *
   * Pattern: INSERT/UPDATE/DELETE must include:
   *   EXISTS (SELECT 1 FROM budget_access WHERE budget_id = ...
   *           AND shared_with_user_id = <actor> AND permission = 'owner')
   */
  authorizationTables: new Map<string, { budgetIdColumn: string }>([
    ['budget_access', { budgetIdColumn: 'budget_id' }],
    ['public_budget_users', { budgetIdColumn: 'budget_id' }],
  ]),

  /**
   * Tables with no RLS requirements.
   * These are either:
   * - System/admin tables (audit logs, stats)
   * - Public lookup tables (fonts, categories)
   */
  publicTables: new Set([
    // Audit log for authorization changes (read-only analysis)
    'budget_access_audit_log',
    // Audit/system tables
    'audit_logs',
    'stats_aggregates',
    'rate_limit_log',
    'index_performance_baseline',
    'account_deletion_log',
    'ugc_consent_log',
    // Public lookup tables
    'app_updates',
    'google_fonts',
    'icon_categories',
    'affiliates',
    // Feature flags (can be global or per-user, special handling)
    'feature_flags',
  ]),

  /** Suppression comment markers */
  suppressionMarkers: {
    all: 'security-ignore',
    sqlInjection: 'sql-injection-ignore',
    rls: 'row-security-ignore',
    toctou: 'toctou-ignore',
  },

  /** File patterns to skip */
  skipPatterns: [
    /\.test\./,
    /\.spec\./,
    /__tests__/,
    /node_modules/,
    /\.d\.ts$/,
  ],
} as const;

// ============================================================================
// SECTION 3: UTILITY FUNCTIONS
// ============================================================================

/**
 * Check if a line has a suppression comment.
 * Scans up to 10 lines above to handle multi-line comments.
 */
function hasSuppression(
  sourceFile: SourceFile,
  line: number,
  marker: string,
): boolean {
  const fullText = sourceFile.getFullText();
  const lines = fullText.split('\n');

  // Check current line and up to 10 previous lines
  // This handles multi-line comments that explain the suppression
  const startLine = Math.max(0, line - 11);
  const checkLines = lines.slice(startLine, line).filter(Boolean);

  return checkLines.some(
    (l) => l?.includes(marker) || l?.includes(CONFIG.suppressionMarkers.all),
  );
}

/**
 * Get the code snippet for a line
 */
function getCodeAtLine(sourceFile: SourceFile, line: number): string {
  const fullText = sourceFile.getFullText();
  const lines = fullText.split('\n');
  return lines[line - 1]?.trim() || '';
}

/**
 * Check if node is inside a transaction block
 */
function isInsideTransaction(node: Node): boolean {
  let current: Node | undefined = node;

  while (current) {
    const text = current.getText();

    // Check for transaction patterns
    if (
      text.includes('executeInTransaction') ||
      text.includes('.transaction(') ||
      text.includes('BEGIN')
    ) {
      return true;
    }

    current = current.getParent();
  }

  return false;
}

/**
 * Get the name of the containing method/function for a node.
 * Used to scope TOCTOU analysis to the same method.
 */
function getContainingMethodName(node: Node): string | null {
  let current: Node | undefined = node;

  while (current) {
    // Check for method declaration (class methods)
    if (current.getKind() === SyntaxKind.MethodDeclaration) {
      const methodNode = current as import('ts-morph').MethodDeclaration;
      return methodNode.getName();
    }

    // Check for function declaration
    if (current.getKind() === SyntaxKind.FunctionDeclaration) {
      const funcNode = current as import('ts-morph').FunctionDeclaration;
      return funcNode.getName() || null;
    }

    // Check for arrow function or function expression (often assigned to variables)
    if (
      current.getKind() === SyntaxKind.ArrowFunction ||
      current.getKind() === SyntaxKind.FunctionExpression
    ) {
      // Try to get the variable/property name this is assigned to
      const parent = current.getParent();
      if (parent?.getKind() === SyntaxKind.VariableDeclaration) {
        const varDecl = parent as import('ts-morph').VariableDeclaration;
        return varDecl.getName();
      }
      if (parent?.getKind() === SyntaxKind.PropertyAssignment) {
        const propAssign = parent as import('ts-morph').PropertyAssignment;
        return propAssign.getName();
      }
    }

    current = current.getParent();
  }

  return null;
}

/**
 * Add a vulnerability to the context
 */
function addVulnerability(
  ctx: AnalysisContext,
  vuln: Omit<Vulnerability, 'file'>,
): void {
  ctx.vulnerabilities.push({
    ...vuln,
    file: ctx.filePath,
  });
}

// ============================================================================
// SECTION 4: SQL AST PARSER
// ============================================================================

/**
 * Parse SQL string into AST and extract table references.
 * Handles template variable replacement for parsing.
 */
function parseSqlQuery(sql: string): ParsedSql {
  try {
    // Replace TypeScript template variables with SQL placeholders
    const parseableSql = sql.replace(/\$\{[^}]+\}/g, '$1');

    const ast = parse(parseableSql);
    const tables = extractTableReferences(ast);

    return { ast, tables };
  } catch (error) {
    return {
      ast: [],
      tables: [],
      parseError: (error as Error).message.split('\n')[0],
    };
  }
}

/**
 * The alias on a `table` node, or null when the reference is unaliased.
 *
 * `pgsql-ast-parser` puts the alias on the NAME node as a plain string:
 * `FROM categories c` parses to `{ type: 'table', name: { name: 'categories',
 * alias: 'c' } }`, with nothing at all at `node.alias`. Reading `node.alias.name`
 * (the shape this used to assume) therefore yielded undefined for every aliased
 * table and the caller silently fell back to the table's own name, so a
 * `c.budget_id = ...` filter was never recognized and correctly scoped queries
 * were reported as RLS bypasses (defect D-024). Both shapes are accepted here
 * so a future parser change in either direction cannot re-break it, and
 * `extract-table-references.test.ts` pins the behaviour.
 */
function aliasOf(node: any): string | null {
  const candidates = [node?.name?.alias, node?.alias?.name, node?.alias];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) {
      return candidate.toLowerCase();
    }
  }
  return null;
}

/** The join kind of a `from[]` entry: FROM-list, inner, or an outer join. */
function joinKindOf(fromEntry: any): TableReference['joinType'] {
  const kind: string | undefined = fromEntry?.join?.type;
  if (!kind) return 'FROM';
  const upper = kind.toUpperCase();
  if (upper.startsWith('LEFT')) return 'LEFT_JOIN';
  if (upper.startsWith('RIGHT') || upper.startsWith('FULL'))
    return 'RIGHT_JOIN';
  return 'JOIN';
}

/**
 * Extract all table references from SQL AST with alias resolution
 */
function extractTableReferences(statements: Statement[]): TableReference[] {
  const refs: TableReference[] = [];

  const visit = (node: any, joinType?: TableReference['joinType']) => {
    if (!node) return;

    // Handle table references
    if (node.type === 'table') {
      const tableName = node.name?.name?.toLowerCase();
      if (tableName) {
        refs.push({
          tableName,
          alias: aliasOf(node) ?? tableName,
          joinType,
        });
      }
    }

    // Traverse common AST properties. pgsql-ast-parser puts every joined
    // table in `from[]` with a `join: { type, on }` property, so the join
    // kind is read there: an outer join's ON predicate does not restrict the
    // other side's rows and must not be credited as one (code review F4c).
    if (Array.isArray(node.from)) {
      node.from.forEach((n: any) => visit(n, joinKindOf(n)));
    }
    if (Array.isArray(node.join)) {
      node.join.forEach((n: any) => {
        visit(n.table, n.type?.toUpperCase() || 'JOIN');
      });
    }
    if (node.left) visit(node.left);
    if (node.right) visit(node.right);
  };

  statements.forEach((stmt) => visit(stmt));
  return refs;
}

/** A predicate a statement filters on, and what it is allowed to scope. */
interface StatementPredicate {
  expr: any;
  /**
   * null for the WHERE clause, which restricts every table in the statement.
   * Set for a JOIN's ON condition, which is credited ONLY to the table that
   * join attaches. That restriction is deliberate: in a LEFT JOIN, an ON
   * predicate naming the LEFT table does not remove any of its rows, so
   * counting it as that table's RLS filter would be a false negative, and a
   * security scanner must fail toward the false positive.
   */
  joinedTable: { tableName: string; alias: string } | null;
}

/**
 * Every predicate a statement filters on: the WHERE clause plus each JOIN's ON
 * condition.
 *
 * Only the WHERE clause used to be consulted (defect D-027), so a budget filter
 * written into a JOIN's ON condition was invisible and the joined table read as
 * unscoped. `FROM a JOIN b ON ...` puts the join on the JOINED table's node, so
 * the ON expression is reached from the same `from` walk that collects table
 * references.
 */
function collectPredicates(stmt: any): StatementPredicate[] {
  const predicates: StatementPredicate[] = [];
  if (stmt?.where) predicates.push({ expr: stmt.where, joinedTable: null });

  const joinedTableOf = (node: any) => {
    const tableName = node?.name?.name?.toLowerCase();
    if (!tableName) return null;
    return { tableName, alias: aliasOf(node) ?? tableName };
  };

  const visitFrom = (node: any) => {
    if (!node) return;
    if (node.join?.on) {
      predicates.push({
        expr: node.join.on,
        joinedTable: joinedTableOf(node),
      });
    }
    // Defensive: accept an array of joins hung off a parent node too, the
    // shape `extractTableReferences` already tolerates.
    if (Array.isArray(node.join)) {
      for (const join of node.join) {
        if (join?.on) {
          predicates.push({
            expr: join.on,
            joinedTable: joinedTableOf(join.table),
          });
        }
      }
    }
    if (Array.isArray(node.from)) node.from.forEach(visitFrom);
    visitFrom(node.left);
    visitFrom(node.right);
  };
  if (Array.isArray(stmt?.from)) stmt.from.forEach(visitFrom);

  return predicates;
}

/**
 * Whether the statement filters `table` on `columnName`, considering the WHERE
 * clause and the table's own JOIN ON condition.
 */
function filtersOn(
  stmt: any,
  columnName: string,
  table: TableReference,
  validAliases: Set<string>,
): boolean {
  return collectPredicates(stmt).some((predicate) => {
    const scope = predicate.joinedTable;
    if (
      scope &&
      (scope.tableName !== table.tableName || scope.alias !== table.alias)
    ) {
      return false;
    }
    return hasColumnFilter(predicate.expr, columnName, validAliases);
  });
}

/**
 * Check if WHERE/ON clause contains a filter for the specified column
 */
function hasColumnFilter(
  whereClause: any,
  columnName: string,
  validAliases: Set<string>,
): boolean {
  if (!whereClause) return false;

  const checkNode = (node: any): boolean => {
    if (!node) return false;

    // Binary expression (e.g., budget_id = $1)
    if (node.type === 'binary') {
      const isTargetColumn = (n: any): boolean => {
        if (n?.type === 'ref') {
          const col = n.name?.toLowerCase();
          const table = n.table?.name?.toLowerCase();

          // Direct column match (no alias)
          if (col === columnName && !table) return true;

          // Aliased column match
          if (col === columnName && table && validAliases.has(table))
            return true;
        }
        return false;
      };

      // Check for equality or IN comparisons
      if (['=', 'IN', 'ANY'].includes(node.op)) {
        if (isTargetColumn(node.left) || isTargetColumn(node.right)) {
          return true;
        }
      }

      // Recurse into AND/OR
      if (node.op === 'AND' || node.op === 'OR') {
        return checkNode(node.left) || checkNode(node.right);
      }
    }

    return false;
  };

  return checkNode(whereClause);
}

/**
 * Whether a statement on a child table (CONFIG.parentScopedTables) scopes its
 * rows through `parent`: the parent is joined in this statement and filtered
 * on user_id, or an EXISTS subquery on the parent filters user_id. The AST
 * walk never descends into subqueries (the tables inside an EXISTS are
 * neither checked nor credited), so the EXISTS form is matched on the query
 * text, the same way `hasExistsBudgetAccessCheck` matches budget_access.
 */
function scopedThroughParent(
  stmt: any,
  sqlText: string,
  parent: string,
  tables: TableReference[],
): boolean {
  // A joined parent counts only when the join restricts the child's rows:
  // an inner join or the FROM list. A LEFT/RIGHT JOIN's ON predicate nulls the
  // parent's columns and returns every child row (code review F4c).
  const joinedParentFiltered = tables
    .filter(
      (t) =>
        t.tableName === parent &&
        (t.joinType === undefined ||
          t.joinType === 'FROM' ||
          t.joinType === 'JOIN'),
    )
    .some((p) =>
      filtersOn(stmt, 'user_id', p, new Set([p.alias, p.tableName])),
    );
  if (joinedParentFiltered) return true;

  // The EXISTS form is matched on the text with comments removed (the
  // `hasExistsBudgetAccessCheck` precedent) and the `user_id =` must sit
  // INSIDE that subquery's parentheses (one nested level allowed), not
  // anywhere later in the statement (code review F4a, F4b).
  const existsOnParent = new RegExp(
    `EXISTS\\s*\\(\\s*SELECT\\s+1\\s+FROM\\s+${parent}\\b((?:[^()]|\\([^()]*\\))*)\\)`,
    'gis',
  );
  const text = stripSqlComments(sqlText);
  for (const match of text.matchAll(existsOnParent)) {
    if (/\buser_id\s*=/i.test(match[1] ?? '')) return true;
  }
  return false;
}

/** SQL with line (`--`) and block comments removed, for text-level pattern checks. */
function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Check if query has a JOIN with budget_access or public_budget_users table.
 * Both are valid RLS verification patterns:
 * - budget_access: for shared budgets (owner/editor/viewer)
 * - public_budget_users: for public budgets (subscribed viewers)
 */
function hasBudgetAccessJoin(tables: TableReference[]): boolean {
  return tables.some(
    (t) =>
      t.tableName === 'budget_access' || t.tableName === 'public_budget_users',
  );
}

/**
 * Check if query has an EXISTS subquery checking budget_access or public_budget_users for RLS.
 * Patterns:
 * - EXISTS (SELECT 1 FROM budget_access ba WHERE ba.budget_id = ... AND ba.shared_with_user_id = ...)
 * - EXISTS (SELECT 1 FROM public_budget_users pbu WHERE pbu.budget_id = ... AND pbu.user_id = ...)
 * Also handles SQL comments between EXISTS and SELECT.
 */
function hasExistsBudgetAccessCheck(sql: string): boolean {
  const sqlNoComments = stripSqlComments(sql);
  // Match EXISTS subquery with budget_access that checks shared_with_user_id
  const budgetAccessPattern =
    /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+budget_access\b.*?\bshared_with_user_id\s*=/is;
  // Match EXISTS subquery with public_budget_users that checks user_id
  const publicBudgetPattern =
    /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+public_budget_users\b.*?\buser_id\s*=/is;
  return (
    budgetAccessPattern.test(sqlNoComments) ||
    publicBudgetPattern.test(sqlNoComments)
  );
}

/**
 * Check if query has FOR UPDATE lock
 */
function hasForUpdateLock(sql: string): boolean {
  return /FOR\s+UPDATE/i.test(sql);
}

/**
 * Check if a mutation on an authorization table has an embedded ownership check.
 * The pattern should verify the actor has 'owner' permission on the budget.
 *
 * Valid patterns:
 * - EXISTS (SELECT 1 FROM budget_access WHERE ... permission = 'owner' AND shared_with_user_id = ...)
 * - WHERE ... permission = 'owner' (for direct updates on budget_access)
 *
 * Note: Multiple users can be owners, so we check permission = 'owner', not a specific owner_id.
 */
function hasOwnershipCheck(sql: string): boolean {
  const sqlNormalized = sql.replace(/\s+/g, ' ').toLowerCase();

  // Pattern 1: EXISTS subquery checking owner permission on budget_access
  // Matches: EXISTS (SELECT 1 FROM budget_access ... permission = 'owner' ... shared_with_user_id = ...)
  const existsOwnerPattern =
    /exists\s*\(\s*select\s+1\s+from\s+budget_access\b[^)]*permission\s*=\s*'owner'[^)]*shared_with_user_id\s*=/i;

  // Pattern 2: Same but with fields in different order
  const existsOwnerPattern2 =
    /exists\s*\(\s*select\s+1\s+from\s+budget_access\b[^)]*shared_with_user_id\s*=[^)]*permission\s*=\s*'owner'/i;

  // Pattern 3: Direct WHERE clause with owner permission (for UPDATE/DELETE on budget_access itself)
  // This would be used when modifying an existing budget_access row
  const directOwnerPattern =
    /where\b[^;]*permission\s*=\s*'owner'[^;]*shared_with_user_id\s*=/i;

  const directOwnerPattern2 =
    /where\b[^;]*shared_with_user_id\s*=[^;]*permission\s*=\s*'owner'/i;

  return (
    existsOwnerPattern.test(sql) ||
    existsOwnerPattern2.test(sql) ||
    directOwnerPattern.test(sqlNormalized) ||
    directOwnerPattern2.test(sqlNormalized)
  );
}

// ============================================================================
// SECTION 5: TYPESCRIPT AST SCANNER
// ============================================================================

/**
 * Extract all SQL queries from a TypeScript source file
 */
function extractSqlQueries(ctx: AnalysisContext): ExtractedQuery[] {
  const queries: ExtractedQuery[] = [];
  const { sourceFile } = ctx;

  // Find all tagged template expressions
  const templates = sourceFile.getDescendantsOfKind(
    SyntaxKind.TaggedTemplateExpression,
  );

  for (const template of templates) {
    const tag = template.getTag().getText();

    // Only process sql-tagged templates
    if (!tag.includes('sql') && !tag.includes('sqlClient')) {
      continue;
    }

    const line = template.getStartLineNumber();
    const column = template.getStart() - template.getStartLinePos();
    const rawCode = getCodeAtLine(sourceFile, line);

    // Reconstruct the SQL string
    const sql = reconstructSqlFromTemplate(template);

    queries.push({
      sql,
      line,
      column,
      rawCode,
      hasSuppressionComment: hasSuppression(
        sourceFile,
        line,
        CONFIG.suppressionMarkers.all,
      ),
      isInTransaction: isInsideTransaction(template),
      containingMethodName: getContainingMethodName(template),
    });
  }

  return queries;
}

/**
 * Reconstruct SQL string from a tagged template expression
 */
function reconstructSqlFromTemplate(template: Node): string {
  const templateNode = template.getLastChild();
  if (!templateNode) return '';

  // No substitution template: sql`SELECT 1`
  if (templateNode.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral) {
    const text = templateNode.getText();
    return text.slice(1, -1); // Remove backticks
  }

  // Template with expressions: sql`SELECT * FROM ${table}`
  let sql = '';

  // Process all descendants to handle nested structure
  // TemplateExpression contains: TemplateHead, SyntaxList (containing TemplateSpans)
  const processNode = (node: Node): void => {
    const kind = node.getKind();

    if (kind === SyntaxKind.TemplateHead) {
      // `SELECT * FROM ${
      const text = node.getText();
      sql += text.slice(1, -2); // Remove ` and ${
      sql += '${PARAM}';
    } else if (kind === SyntaxKind.TemplateMiddle) {
      // }...text...${
      const text = node.getText();
      sql += text.slice(1, -2); // Remove } and ${
      sql += '${PARAM}';
    } else if (kind === SyntaxKind.TemplateTail) {
      // }...text...`
      const text = node.getText();
      sql += text.slice(1, -1); // Remove } and `
    } else {
      // Recurse into children (for SyntaxList, TemplateSpan, etc.)
      for (const child of node.getChildren()) {
        processNode(child);
      }
    }
  };

  processNode(templateNode);
  return sql;
}

// ============================================================================
// SECTION 6: SECURITY RULES - SQL INJECTION
// ============================================================================

/**
 * Regex patterns for SQL injection detection (fallback/supplementary)
 */
const SQL_INJECTION_PATTERNS = {
  /** String concatenation with SQL keywords */
  stringConcat: [
    /["'`](?:SELECT|INSERT|UPDATE|DELETE|WHERE)\s+.*["'`]\s*\+/gi,
    /\+\s*["'`]\s*(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)/gi,
  ],

  /** Untagged template literals with SQL */
  unsafeTemplate: [
    /(?:const|let|var)\s+\w+\s*=\s*`[^`]*(?:SELECT|INSERT|UPDATE|DELETE)[^`]*\$\{/gi,
  ],

  /** Unsafe method calls */
  unsafeMethod: [/\.unsafe\s*\(/gi],
};

/**
 * Check for SQL injection vulnerabilities using regex (supplementary check)
 */
function checkSqlInjectionRegex(ctx: AnalysisContext): void {
  const lines = ctx.sourceFile.getFullText().split('\n');

  lines.forEach((line, index) => {
    const lineNum = index + 1;
    const trimmed = line.trim();

    // Skip comments
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;

    // Skip suppressed lines
    if (
      hasSuppression(
        ctx.sourceFile,
        lineNum,
        CONFIG.suppressionMarkers.sqlInjection,
      )
    ) {
      return;
    }

    // Check string concatenation
    for (const pattern of SQL_INJECTION_PATTERNS.stringConcat) {
      if (pattern.test(line)) {
        addVulnerability(ctx, {
          line: lineNum,
          column: 0,
          severity: 'HIGH',
          category: 'SQL_INJECTION',
          rule: 'no-string-concat',
          message: 'SQL query uses string concatenation',
          code: trimmed,
          recommendation:
            'Use tagged template literals: sql`SELECT * FROM table WHERE id = ${value}`',
        });
      }
    }

    // Check untagged templates
    for (const pattern of SQL_INJECTION_PATTERNS.unsafeTemplate) {
      if (pattern.test(line)) {
        addVulnerability(ctx, {
          line: lineNum,
          column: 0,
          severity: 'HIGH',
          category: 'SQL_INJECTION',
          rule: 'no-untagged-template',
          message: 'SQL in template literal without sql tag',
          code: trimmed,
          recommendation: 'Use sql`...` instead of `...`',
        });
      }
    }

    // Check .unsafe() usage
    if (/\.unsafe\s*\(/.test(line)) {
      // Check if properly parameterized: .unsafe(`... $1`, [value])
      const hasPlaceholders = /\$\d+/.test(line);
      const hasValuesArray = /\.unsafe\s*\([^,]+,\s*\[/.test(line);

      if (!hasPlaceholders || !hasValuesArray) {
        addVulnerability(ctx, {
          line: lineNum,
          column: 0,
          severity: 'HIGH',
          category: 'SQL_INJECTION',
          rule: 'unsafe-method-misuse',
          message: '.unsafe() without proper parameterization',
          code: trimmed,
          recommendation:
            'Use placeholders with values: sql.unsafe(`SELECT $1`, [value])',
        });
      }
    }
  });
}

// ============================================================================
// SECTION 7: SECURITY RULES - ROW-LEVEL SECURITY
// ============================================================================

/**
 * Check RLS compliance for a parsed SQL query
 */
function checkRowLevelSecurity(
  ctx: AnalysisContext,
  query: ExtractedQuery,
  parsed: ParsedSql,
): void {
  // Skip if suppressed
  if (
    query.hasSuppressionComment ||
    hasSuppression(ctx.sourceFile, query.line, CONFIG.suppressionMarkers.rls)
  ) {
    return;
  }

  // If parsing failed, fall back to regex check
  if (parsed.parseError) {
    checkRlsRegexFallback(ctx, query);
    return;
  }

  // Check each statement
  for (const stmt of parsed.ast) {
    if (!['select', 'update', 'delete', 'insert'].includes(stmt.type)) {
      continue;
    }

    const tables = extractTableReferences([stmt]);
    // Check for budget_access via JOIN or EXISTS subquery
    const hasBudgetAccess =
      hasBudgetAccessJoin(tables) || hasExistsBudgetAccessCheck(query.sql);

    for (const table of tables) {
      const { tableName, alias } = table;
      // Both names a column can legitimately be qualified with: the alias when
      // the reference has one, and the table's own name when it does not.
      // Including the table name is not a loosening - an aliased table cannot
      // be referenced by its bare name in Postgres, so `categories.budget_id`
      // only ever matches a genuinely unaliased `FROM categories`.
      const aliasSet = new Set([alias, tableName]);

      // Skip public tables
      if (CONFIG.publicTables.has(tableName)) continue;

      // Check authorization tables (budget_access, public_budget_users)
      // Mutations on these tables require embedded ownership verification
      const authConfig = CONFIG.authorizationTables.get(tableName);
      if (authConfig) {
        const isMutation = ['insert', 'update', 'delete'].includes(stmt.type);

        if (isMutation) {
          // Mutations MUST have an embedded ownership check
          // Pattern: EXISTS (SELECT 1 FROM budget_access WHERE permission = 'owner' AND shared_with_user_id = ...)
          if (!hasOwnershipCheck(query.sql)) {
            addVulnerability(ctx, {
              line: query.line,
              column: query.column,
              severity: 'HIGH',
              category: 'RLS_BYPASS',
              rule: 'require-owner-for-auth-table',
              message: `${stmt.type.toUpperCase()} on authorization table '${tableName}' without embedded ownership check`,
              code: query.rawCode,
              recommendation:
                "Add EXISTS (SELECT 1 FROM budget_access WHERE budget_id = ... AND shared_with_user_id = ${actorId} AND permission = 'owner')",
            });
          }
        }
        // SELECTs on authorization tables are allowed (needed for permission checks)
        continue;
      }

      // Check budget-scoped tables
      if (CONFIG.budgetScopedTables.has(tableName)) {
        const hasFilter =
          filtersOn(stmt, 'budget_id', table, aliasSet) || hasBudgetAccess;

        // DEBUG: Uncomment to trace false positives
        // if (query.line === 380 && ctx.filePath.includes('item.repository')) {
        //   console.log('DEBUG: item.repository.ts:380');
        //   console.log('  hasBudgetAccess:', hasBudgetAccess);
        //   console.log('  hasExistsCheck:', hasExistsBudgetAccessCheck(query.sql));
        //   console.log('  query.sql length:', query.sql.length);
        //   console.log('  query.sql includes budget_access:', query.sql.includes('budget_access'));
        //   console.log('  query.sql first 300:', query.sql.slice(0, 300));
        // }

        if (!hasFilter) {
          addVulnerability(ctx, {
            line: query.line,
            column: query.column,
            severity: 'HIGH',
            category: 'RLS_BYPASS',
            rule: 'require-budget-id',
            message: `Table '${tableName}' (alias: '${alias}') missing budget_id filter`,
            code: query.rawCode,
            recommendation:
              'Add WHERE budget_id = ${budgetId} or JOIN budget_access',
          });
        }
      }

      // Check user-scoped tables
      if (CONFIG.userScopedTables.has(tableName)) {
        const hasUserFilter = filtersOn(stmt, 'user_id', table, aliasSet);

        // For 'users' table, WHERE id = ... is also valid
        const hasIdFilter =
          tableName === 'users' && filtersOn(stmt, 'id', table, aliasSet);

        // A child table without user_id is scoped through its parent
        const parent = CONFIG.parentScopedTables.get(tableName)?.parent;
        const hasParentFilter =
          parent !== undefined &&
          scopedThroughParent(stmt, query.sql, parent, tables);

        if (!hasUserFilter && !hasIdFilter && !hasParentFilter) {
          addVulnerability(ctx, {
            line: query.line,
            column: query.column,
            severity: 'HIGH',
            category: 'RLS_BYPASS',
            rule: 'require-user-id',
            message: parent
              ? `Table '${tableName}' missing user_id filter (scoped through '${parent}')`
              : `Table '${tableName}' missing user_id filter`,
            code: query.rawCode,
            recommendation: parent
              ? `JOIN ${parent} and filter its user_id = \${userId}, or add EXISTS (SELECT 1 FROM ${parent} ... user_id = \${userId})`
              : 'Add WHERE user_id = ${userId}',
          });
        }
      }

      // Check budget_access required tables
      if (CONFIG.budgetAccessRequiredTables.has(tableName)) {
        const hasUserFilter = filtersOn(stmt, 'user_id', table, aliasSet);

        if (!hasBudgetAccess && !hasUserFilter) {
          addVulnerability(ctx, {
            line: query.line,
            column: query.column,
            severity: 'HIGH',
            category: 'RLS_BYPASS',
            rule: 'require-budget-access',
            message: `Table '${tableName}' requires budget_access verification`,
            code: query.rawCode,
            recommendation:
              'JOIN budget_access ba ON ba.budget_id = b.id WHERE ba.shared_with_user_id = ${userId}',
          });
        }
      }

      // Check owned-or-public tables (themes, icon_sets)
      const ownedConfig = CONFIG.ownedOrPublicTables.get(tableName);
      if (ownedConfig) {
        const { ownerColumn, authFunction } = ownedConfig;
        const isMutation = ['update', 'delete'].includes(stmt.type);
        const isInsert = stmt.type === 'insert';

        // Check for owner filter
        const hasOwnerFilter = filtersOn(stmt, ownerColumn, table, aliasSet);

        // Check for is_public filter (only valid for reads)
        const hasPublicFilter =
          !isMutation && filtersOn(stmt, 'is_public', table, aliasSet);

        // Check for auth function in query
        const hasAuthFunction =
          authFunction && query.sql.includes(authFunction);

        if (isMutation) {
          // Mutations MUST have owner filter
          if (!hasOwnerFilter) {
            addVulnerability(ctx, {
              line: query.line,
              column: query.column,
              severity: 'HIGH',
              category: 'RLS_BYPASS',
              rule: 'require-owner-for-mutation',
              message: `${stmt.type.toUpperCase()} on '${tableName}' without ${ownerColumn} filter`,
              code: query.rawCode,
              recommendation: `Add WHERE ${ownerColumn} = \${userId} to prevent unauthorized modifications`,
            });
          }
        } else if (!isInsert) {
          // Reads need owner filter OR is_public OR auth function
          if (!hasOwnerFilter && !hasPublicFilter && !hasAuthFunction) {
            addVulnerability(ctx, {
              line: query.line,
              column: query.column,
              severity: 'MEDIUM',
              category: 'RLS_BYPASS',
              rule: 'require-owner-or-public',
              message: `SELECT on '${tableName}' without ${ownerColumn}, is_public, or ${authFunction || 'auth function'}`,
              code: query.rawCode,
              recommendation: `Add WHERE ${ownerColumn} = \${userId} OR is_public = TRUE, or use ${authFunction || 'authorization function'}`,
            });
          }
        }
      }

      // Check inherited security tables (icon_set_items inherits from icon_sets)
      const inheritedConfig = CONFIG.inheritedSecurityTables.get(tableName);
      if (inheritedConfig) {
        const { fkColumn } = inheritedConfig;
        const isMutation = ['update', 'delete', 'insert'].includes(stmt.type);

        // Check if FK column is parameterized (safe) vs missing
        const hasFkFilter = filtersOn(stmt, fkColumn, table, aliasSet);

        // For inherited tables, we check that the FK is present
        // The actual authorization should be handled by the parent query
        if (isMutation && !hasFkFilter) {
          addVulnerability(ctx, {
            line: query.line,
            column: query.column,
            severity: 'MEDIUM',
            category: 'RLS_BYPASS',
            rule: 'require-parent-fk',
            message: `${stmt.type.toUpperCase()} on '${tableName}' without ${fkColumn} filter`,
            code: query.rawCode,
            recommendation: `Ensure ${fkColumn} is validated and parent authorization is checked`,
          });
        }
      }
    }
  }
}

/**
 * Fallback RLS check using regex when SQL parsing fails
 */
function checkRlsRegexFallback(
  ctx: AnalysisContext,
  query: ExtractedQuery,
): void {
  const sql = query.sql.toLowerCase();

  // Extract table name with regex
  const tableMatch = sql.match(/(?:from|update|into|join)\s+([a-z_]+)/i);
  if (!tableMatch) return;

  const tableName = tableMatch[1].toLowerCase();

  // Skip public tables
  if (CONFIG.publicTables.has(tableName)) return;

  // Check authorization tables (regex fallback)
  const authConfig = CONFIG.authorizationTables.get(tableName);
  if (authConfig) {
    const isMutation = /\b(insert|update|delete)\b/i.test(sql);

    if (isMutation && !hasOwnershipCheck(query.sql)) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'HIGH',
        category: 'RLS_BYPASS',
        rule: 'require-owner-for-auth-table',
        message: `Mutation on authorization table '${tableName}' without ownership check (regex check)`,
        code: query.rawCode,
        recommendation:
          "Add EXISTS (SELECT 1 FROM budget_access WHERE permission = 'owner' AND shared_with_user_id = ...)",
      });
    }
    return;
  }

  // Check budget-scoped tables
  if (CONFIG.budgetScopedTables.has(tableName)) {
    const hasBudgetFilter =
      sql.includes('budget_id') ||
      sql.includes('budget_access') ||
      sql.includes('public_budget_users') ||
      hasExistsBudgetAccessCheck(sql);
    if (!hasBudgetFilter) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'HIGH',
        category: 'RLS_BYPASS',
        rule: 'require-budget-id',
        message: `Table '${tableName}' appears to be missing budget_id filter (regex check)`,
        code: query.rawCode,
        recommendation: 'Add WHERE budget_id = ${budgetId}',
      });
    }
  }

  // Check user-scoped tables
  if (CONFIG.userScopedTables.has(tableName)) {
    const hasUserFilter =
      sql.includes('user_id') ||
      (tableName === 'users' && /where.*\bid\s*=/.test(sql));

    if (!hasUserFilter) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'HIGH',
        category: 'RLS_BYPASS',
        rule: 'require-user-id',
        message: `Table '${tableName}' appears to be missing user_id filter (regex check)`,
        code: query.rawCode,
        recommendation: 'Add WHERE user_id = ${userId}',
      });
    }
  }

  // Check owned-or-public tables (regex fallback)
  const ownedConfig = CONFIG.ownedOrPublicTables.get(tableName);
  if (ownedConfig) {
    const { ownerColumn, authFunction } = ownedConfig;
    const isMutation = /\b(update|delete)\b/i.test(sql);

    const hasOwnerFilter = sql.includes(ownerColumn);
    const hasPublicFilter = sql.includes('is_public');
    const hasAuthFunction =
      authFunction && sql.includes(authFunction.toLowerCase());

    if (isMutation && !hasOwnerFilter) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'HIGH',
        category: 'RLS_BYPASS',
        rule: 'require-owner-for-mutation',
        message: `Mutation on '${tableName}' without ${ownerColumn} filter (regex check)`,
        code: query.rawCode,
        recommendation: `Add WHERE ${ownerColumn} = \${userId}`,
      });
    } else if (
      !isMutation &&
      !hasOwnerFilter &&
      !hasPublicFilter &&
      !hasAuthFunction
    ) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'MEDIUM',
        category: 'RLS_BYPASS',
        rule: 'require-owner-or-public',
        message: `SELECT on '${tableName}' without authorization (regex check)`,
        code: query.rawCode,
        recommendation: `Add ${ownerColumn} or is_public filter, or use ${authFunction || 'auth function'}`,
      });
    }
  }

  // Check inherited security tables (regex fallback)
  const inheritedConfig = CONFIG.inheritedSecurityTables.get(tableName);
  if (inheritedConfig) {
    const { fkColumn } = inheritedConfig;
    const isMutation = /\b(update|delete|insert)\b/i.test(sql);

    if (isMutation && !sql.includes(fkColumn)) {
      addVulnerability(ctx, {
        line: query.line,
        column: query.column,
        severity: 'MEDIUM',
        category: 'RLS_BYPASS',
        rule: 'require-parent-fk',
        message: `Mutation on '${tableName}' without ${fkColumn} filter (regex check)`,
        code: query.rawCode,
        recommendation: `Ensure ${fkColumn} is validated`,
      });
    }
  }
}

// ============================================================================
// SECTION 8: SECURITY RULES - TOCTOU
// ============================================================================

/** Represents a SQL operation in a function for TOCTOU analysis */
interface SqlOperation {
  query: ExtractedQuery;
  type: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';
  isAuthCheck: boolean;
  hasForUpdate: boolean;
}

/**
 * Check for TOCTOU (Time-of-Check to Time-of-Use) vulnerabilities.
 * Only analyzes queries within the same method/function - queries in different
 * methods are independent code paths and cannot have TOCTOU issues between them.
 */
function checkToctou(ctx: AnalysisContext, queries: ExtractedQuery[]): void {
  // Classify all operations
  const operations = queries
    .map((q) => classifySqlOperation(q))
    .filter((op): op is SqlOperation => op !== null);

  // Group operations by their containing method
  const operationsByMethod = new Map<string | null, SqlOperation[]>();
  for (const op of operations) {
    const methodName = op.query.containingMethodName;
    const existing = operationsByMethod.get(methodName) || [];
    existing.push(op);
    operationsByMethod.set(methodName, existing);
  }

  // Analyze TOCTOU within each method independently
  for (const [_methodName, methodOps] of operationsByMethod) {
    // Find check-then-act patterns within this method
    for (let i = 0; i < methodOps.length; i++) {
      const op = methodOps[i];

      // Skip if suppressed
      if (
        op.query.hasSuppressionComment ||
        hasSuppression(
          ctx.sourceFile,
          op.query.line,
          CONFIG.suppressionMarkers.toctou,
        )
      ) {
        continue;
      }

      // Look for SELECT auth checks followed by mutations
      if (op.type !== 'SELECT' || !op.isAuthCheck) continue;
      if (op.hasForUpdate) continue; // Properly locked

      // Find subsequent mutations within the SAME method
      for (let j = i + 1; j < methodOps.length; j++) {
        const nextOp = methodOps[j];
        if (nextOp.type === 'SELECT') continue;

        // Check if in transaction
        if (op.query.isInTransaction) {
          // In transaction but no FOR UPDATE
          addVulnerability(ctx, {
            line: op.query.line,
            column: op.query.column,
            severity: 'MEDIUM',
            category: 'TOCTOU',
            rule: 'missing-for-update',
            message: `SELECT in transaction without FOR UPDATE before ${nextOp.type} at line ${nextOp.query.line}`,
            code: op.query.rawCode,
            recommendation:
              'Add FOR UPDATE to lock the row: SELECT ... FOR UPDATE',
          });
        } else {
          // Not in transaction at all
          addVulnerability(ctx, {
            line: op.query.line,
            column: op.query.column,
            severity: 'HIGH',
            category: 'TOCTOU',
            rule: 'check-then-act',
            message: `Auth check followed by ${nextOp.type} (line ${nextOp.query.line}) without transaction`,
            code: op.query.rawCode,
            recommendation:
              'Wrap in executeInTransaction() with FOR UPDATE, or embed check in WHERE clause',
          });
        }

        break; // Only report once per check
      }
    }
  }
}

/**
 * Classify a SQL query into an operation type for TOCTOU analysis.
 * Uses SQL AST when possible for accurate detection, falls back to regex.
 */
function classifySqlOperation(query: ExtractedQuery): SqlOperation | null {
  const parsed = parseSqlQuery(query.sql);

  let type: SqlOperation['type'] | null = null;

  // Use AST if parsing succeeded - this is the most accurate approach
  if (!parsed.parseError && parsed.ast.length > 0) {
    // Get the PRIMARY statement type from AST
    // Note: INSERT...SELECT has type 'insert', not 'select'
    const stmtType = parsed.ast[0].type;
    switch (stmtType) {
      case 'select':
        type = 'SELECT';
        break;
      case 'insert':
        type = 'INSERT';
        break;
      case 'update':
        type = 'UPDATE';
        break;
      case 'delete':
        type = 'DELETE';
        break;
    }
  }

  // Fall back to regex if AST parsing failed
  if (!type) {
    const sql = query.sql.toUpperCase();

    // Check compound statements first (INSERT...SELECT, etc.)
    if (/INSERT\s+INTO\s+.*\s+SELECT\b/s.test(sql)) {
      type = 'INSERT';
    } else if (/UPDATE\s+.*\s+FROM\s+.*\s+SELECT\b/s.test(sql)) {
      type = 'UPDATE';
    } else if (/DELETE\s+.*\s+USING\s+.*\s+SELECT\b/s.test(sql)) {
      type = 'DELETE';
    } else if (sql.includes('INSERT')) {
      type = 'INSERT';
    } else if (sql.includes('UPDATE')) {
      type = 'UPDATE';
    } else if (sql.includes('DELETE')) {
      type = 'DELETE';
    } else if (sql.includes('SELECT')) {
      type = 'SELECT';
    }
  }

  if (!type) return null;

  // Detect authorization checks (only relevant for pure SELECT statements)
  const authPatterns = [
    /WHERE\s+.*(?:permission|role|owner|is_owner|can_|has_|access)/i,
    /WHERE\s+.*(?:user_id|owner_id|created_by)\s*=/i,
    /SELECT\s+(?:1|count\(\*\)|exists)/i,
  ];

  const isAuthCheck =
    type === 'SELECT' && authPatterns.some((p) => p.test(query.sql));

  return {
    query,
    type,
    isAuthCheck,
    hasForUpdate: hasForUpdateLock(query.sql),
  };
}

// ============================================================================
// SECTION 9: MAIN SCANNER
// ============================================================================

/**
 * Scan a single TypeScript file for security vulnerabilities
 */
function scanFile(sourceFile: SourceFile): Vulnerability[] {
  const filePath = relative(process.cwd(), sourceFile.getFilePath());

  // Skip test files and other excluded patterns
  if (CONFIG.skipPatterns.some((p) => p.test(filePath))) {
    return [];
  }

  const ctx: AnalysisContext = {
    filePath,
    sourceFile,
    vulnerabilities: [],
  };

  // 1. Extract all SQL queries using TypeScript AST
  const queries = extractSqlQueries(ctx);

  // 2. Analyze each query with SQL AST parser
  for (const query of queries) {
    if (query.hasSuppressionComment) continue;

    const parsed = parseSqlQuery(query.sql);
    checkRowLevelSecurity(ctx, query, parsed);
  }

  // 3. Check for TOCTOU patterns
  checkToctou(ctx, queries);

  // 4. Supplementary regex checks for SQL injection
  checkSqlInjectionRegex(ctx);

  return ctx.vulnerabilities;
}

/**
 * Main scanner entry point
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  const useDynamic = args.includes('--dynamic');
  const targetPath = args.find((a) => !a.startsWith('-')) || 'apps/backend/src';

  console.log('\n🛡️  SQL Security Scanner');
  console.log('═'.repeat(60));
  console.log(`📂 Scanning: ${targetPath}`);
  console.log(`🔍 Checks: SQL Injection | RLS | TOCTOU`);

  // Load dynamic config from database if requested
  if (useDynamic) {
    const dbUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    console.log(`🔄 Loading RLS config dynamically from database...`);

    try {
      const schema = await analyzeSchema(dbUrl);
      const dynamicConfig = getSecurityConfig(schema);

      // Replace CONFIG values with dynamically loaded ones
      CONFIG.budgetScopedTables = dynamicConfig.budgetScopedTables;
      CONFIG.userScopedTables = dynamicConfig.userScopedTables;
      CONFIG.ownedOrPublicTables = dynamicConfig.ownedOrPublicTables;
      CONFIG.inheritedSecurityTables = dynamicConfig.inheritedSecurityTables;
      CONFIG.publicTables = dynamicConfig.publicTables;

      console.log(
        `   ✓ Budget-scoped tables: ${CONFIG.budgetScopedTables.size}`,
      );
      console.log(`   ✓ User-scoped tables: ${CONFIG.userScopedTables.size}`);
      console.log(
        `   ✓ Owned-or-public tables: ${CONFIG.ownedOrPublicTables.size}`,
      );
      console.log(
        `   ✓ Inherited security tables: ${CONFIG.inheritedSecurityTables.size}`,
      );
      console.log(`   ✓ Public tables: ${CONFIG.publicTables.size}`);
    } catch (error) {
      console.error(`\n❌ Failed to load dynamic config: ${error}`);
      console.log('   Falling back to hardcoded configuration...');
    }
  } else {
    console.log(
      `📋 Using hardcoded RLS config (use --dynamic for auto-detection)`,
    );
  }
  console.log('');

  // Initialize TypeScript project
  // Try to find tsconfig, but don't require it
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: {
      allowJs: true,
      target: 99, // ESNext
      module: 99, // ESNext
    },
  });

  // Add source files
  project.addSourceFilesAtPaths([
    `${targetPath}/**/*.ts`,
    `!${targetPath}/**/*.test.ts`,
    `!${targetPath}/**/*.spec.ts`,
    `!${targetPath}/**/__tests__/**`,
  ]);

  const sourceFiles = project.getSourceFiles();
  console.log(`📄 Found ${sourceFiles.length} files to analyze\n`);

  // Scan all files
  const allVulnerabilities: Vulnerability[] = [];

  for (const sourceFile of sourceFiles) {
    const vulns = scanFile(sourceFile);
    allVulnerabilities.push(...vulns);
  }

  // Report results
  printResults(allVulnerabilities);

  // Exit with error if HIGH severity issues found
  const highCount = allVulnerabilities.filter(
    (v) => v.severity === 'HIGH',
  ).length;
  if (highCount > 0) {
    process.exit(1);
  }
}

// ============================================================================
// SECTION 10: REPORTING
// ============================================================================

/**
 * Print scan results to console
 */
function printResults(vulnerabilities: Vulnerability[]): void {
  if (vulnerabilities.length === 0) {
    console.log('✅ No security vulnerabilities found!');
    console.log('   • SQL Injection: ✓');
    console.log('   • Row-Level Security: ✓');
    console.log('   • TOCTOU Race Conditions: ✓\n');
    return;
  }

  // Group by severity
  const high = vulnerabilities.filter((v) => v.severity === 'HIGH');
  const medium = vulnerabilities.filter((v) => v.severity === 'MEDIUM');
  const low = vulnerabilities.filter((v) => v.severity === 'LOW');

  // Group by category
  const byCategory = vulnerabilities.reduce(
    (acc, v) => {
      acc[v.category] = (acc[v.category] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  // Summary
  console.log('📊 Summary');
  console.log('─'.repeat(60));
  console.log(`   🔴 HIGH:   ${high.length}`);
  console.log(`   🟡 MEDIUM: ${medium.length}`);
  console.log(`   🟢 LOW:    ${low.length}`);
  console.log(`   Total:    ${vulnerabilities.length}\n`);

  console.log('   By Category:');
  Object.entries(byCategory).forEach(([cat, count]) => {
    const icon =
      cat === 'SQL_INJECTION' ? '💉' : cat === 'RLS_BYPASS' ? '🔓' : '⏱️';
    console.log(`   ${icon} ${cat}: ${count}`);
  });

  // Print vulnerabilities by severity
  const printVulns = (vulns: Vulnerability[], emoji: string, label: string) => {
    if (vulns.length === 0) return;

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`${emoji} ${label}`);
    console.log('═'.repeat(60));

    vulns.forEach((v) => {
      console.log(`\n${emoji} [${v.rule}] ${v.category}`);
      console.log(`   File: ${v.file}:${v.line}:${v.column}`);
      console.log(`   Issue: ${v.message}`);
      console.log(`   Code: ${v.code}`);
      console.log(`   Fix: ${v.recommendation}`);
    });
  };

  printVulns(high, '🔴', 'HIGH SEVERITY (Fix immediately!)');
  printVulns(medium, '🟡', 'MEDIUM SEVERITY (Review required)');
  printVulns(low, '🟢', 'LOW SEVERITY (Verify validation)');

  // Action summary
  console.log(`\n${'═'.repeat(60)}`);
  console.log('🎯 Required Actions:');
  if (high.length > 0) {
    console.log(`   1. Fix ${high.length} HIGH severity issue(s) immediately`);
  }
  if (medium.length > 0) {
    console.log(`   2. Review ${medium.length} MEDIUM severity issue(s)`);
  }
  if (low.length > 0) {
    console.log(`   3. Verify ${low.length} LOW severity issue(s)`);
  }
  console.log('');
}

/**
 * Print help message
 */
function printHelp(): void {
  console.log(`
SQL Security Scanner - Combined AST + Regex Analysis

Usage:
  bun scripts/security/sql-security-scanner.ts [path] [options]

Arguments:
  path          Directory to scan (default: apps/backend/src)

Options:
  -h, --help    Show this help message
  --dynamic     Load RLS config dynamically from database instead of hardcoded
                Uses DATABASE_URL env var, or defaults to my_eb_app_dev

Security Checks:
  1. SQL Injection
     - String concatenation in SQL
     - Untagged template literals
     - Misuse of .unsafe() method

  2. Row-Level Security (RLS)
     - Missing budget_id filters on budget-scoped tables
     - Missing user_id filters on user-scoped tables
     - Missing budget_access verification

  3. TOCTOU Race Conditions
     - Check-then-act without transactions
     - Missing FOR UPDATE locks

Suppression Comments:
  // security-ignore        - Suppress all checks
  // sql-injection-ignore   - Suppress SQL injection check
  // row-security-ignore    - Suppress RLS check
  // toctou-ignore          - Suppress TOCTOU check

Examples:
  bun scripts/security/sql-security-scanner.ts
  bun scripts/security/sql-security-scanner.ts apps/backend/src/repositories
  bun scripts/security/sql-security-scanner.ts --dynamic
  bun scripts/security/sql-security-scanner.ts --dynamic apps/backend/src/repositories
  DATABASE_URL=postgres://... bun scripts/security/sql-security-scanner.ts --dynamic
`);
}

// Run scanner
main().catch((error) => {
  console.error('❌ Scanner error:', error);
  process.exit(1);
});
