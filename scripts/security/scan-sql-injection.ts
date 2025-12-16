#!/usr/bin/env bun
/**
 * SQL Security Scanner
 *
 * Scans TypeScript files for potential SQL security vulnerabilities:
 * 1. SQL injection vulnerabilities
 *    - String concatenation in SQL queries
 *    - Template literals without tagged templates (sql`...`)
 *    - Dynamic identifiers without validation
 *    - Use of .unsafe() without proper parameterization
 * 2. Row-level security issues (application-level authorization)
 *    - Missing budget_id filters on budget-scoped tables
 *    - Missing user_id filters on user-scoped tables
 *    - Budget access without budget_access verification
 *
 * Usage:
 *   bun scripts/security/scan-sql-injection.ts
 *   bun scripts/security/scan-sql-injection.ts --path apps/backend/src
 */

import { readdir, readFile } from 'fs/promises';
import { join, relative } from 'path';

interface Vulnerability {
  file: string;
  line: number;
  column: number;
  type: 'high' | 'medium' | 'low';
  category: string;
  description: string;
  code: string;
  recommendation: string;
}

const vulnerabilities: Vulnerability[] = [];

/**
 * Patterns to detect SQL injection vulnerabilities
 */
const PATTERNS = {
  // High severity: String concatenation with SQL
  stringConcat: [
    // "SELECT * FROM " + tableName
    /["'`]SELECT\s+.*["'`]\s*\+/gi,
    /["'`]INSERT\s+.*["'`]\s*\+/gi,
    /["'`]UPDATE\s+.*["'`]\s*\+/gi,
    /["'`]DELETE\s+.*["'`]\s*\+/gi,
    /["'`]WHERE\s+.*["'`]\s*\+/gi,
    // tableName + " WHERE"
    /\+\s*["'`]\s*SELECT/gi,
    /\+\s*["'`]\s*INSERT/gi,
    /\+\s*["'`]\s*UPDATE/gi,
    /\+\s*["'`]\s*DELETE/gi,
    /\+\s*["'`]\s*WHERE/gi,
    /\+\s*["'`]\s*FROM/gi,
  ],

  // High severity: Template literals without sql tag
  unsafeTemplateLiteral: [
    // const query = `SELECT * FROM ${table}`
    /const\s+\w+\s*=\s*`[^`]*(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)[^`]*\$\{/gi,
    /let\s+\w+\s*=\s*`[^`]*(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)[^`]*\$\{/gi,
    /var\s+\w+\s*=\s*`[^`]*(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)[^`]*\$\{/gi,
  ],

  // Medium severity: .unsafe() usage (needs manual review)
  unsafeMethod: [
    /\.unsafe\s*\(/gi,
    /sql\.unsafe/gi,
    /sqlClient\.unsafe/gi,
  ],

  // Medium severity: sql() as function (for identifiers)
  sqlFunction: [
    /sql\s*\([^)]*\)/g,  // sql(tableName) - not sql`...`
  ],

  // Low severity: Dynamic ORDER BY without validation
  dynamicOrderBy: [
    /ORDER\s+BY\s+\$\{/gi,
  ],

  // Low severity: Dynamic table/column names
  dynamicIdentifiers: [
    /FROM\s+\$\{/gi,
    /JOIN\s+\$\{/gi,
  ],
};

/**
 * Table security scope mappings
 * Defines which tables require budget_id or user_id filters
 */
const TABLE_SCOPES = {
  // Budget-scoped tables: Must have budget_id filter OR budget_access JOIN
  budgetScoped: [
    'items',
    'accounts',
    'categories',
    'history',
    'schedules',
    'schedule_monthly_dates',
    'item_event_changes',
    'history_search_terms',
    'item_deleted_positions',
    'transaction_hashes',
  ],

  // User-scoped tables: Must have user_id filter
  userScoped: [
    'users',
    'user_budget_sort',
    'user_settings',
    'user_preferences',
  ],

  // Tables that use budget_access for authorization
  // Queries on these tables should verify access via budget_access JOIN
  budgetAccessRequired: [
    'budgets',
  ],

  // Public/lookup tables: No filtering required
  // System tables that have explicit access control in their endpoints
  public: [
    'budget_access',
    'public_budget_users',
    'admin_audit_logs',
    'audit_logs', // System logging table - user endpoints filter by user_id, system jobs aggregate across users
    'stats_aggregates', // System analytics table - aggregated from audit_logs
    'market_intelligence_data',
    'intelligence_sources',
    'intelligence_keywords',
  ],
};

/**
 * Extract table name from SQL query
 * Returns null if table name cannot be extracted
 */
function extractTableName(query: string): string | null {
  // Match: FROM table_name, UPDATE table_name, DELETE FROM table_name, INSERT INTO table_name
  const patterns = [
    /FROM\s+([a-z_]+)/i,
    /UPDATE\s+([a-z_]+)/i,
    /DELETE\s+FROM\s+([a-z_]+)/i,
    /INSERT\s+INTO\s+([a-z_]+)/i,
    /JOIN\s+([a-z_]+)/i,
  ];

  for (const pattern of patterns) {
    const match = query.match(pattern);
    if (match && match[1]) {
      return match[1].toLowerCase();
    }
  }

  return null;
}

/**
 * Check if query has budget_id filter
 */
function hasBudgetIdFilter(query: string): boolean {
  // Look for: WHERE ... budget_id = ${...}
  // Or: AND budget_id = ${...}
  // Or: JOIN ... ON ... budget_id = ${...}
  const patterns = [
    /WHERE[^`]*budget_id\s*=/i,
    /AND[^`]*budget_id\s*=/i,
    /ON[^`]*budget_id\s*=/i,
    /budget_id\s*=\s*\$\{/i,
  ];

  return patterns.some(pattern => pattern.test(query));
}

/**
 * Check if query has user_id filter
 * For the users table, WHERE id = ${userId} is equivalent to user_id filter
 * because 'id' IS the user's ID (users can only modify their own record)
 */
function hasUserIdFilter(query: string, tableName?: string): boolean {
  const patterns = [
    /WHERE[^`]*user_id\s*=/i,
    /AND[^`]*user_id\s*=/i,
    /ON[^`]*user_id\s*=/i,
    /user_id\s*=\s*\$\{/i,
    /WHERE[^`]*shared_with_user_id\s*=/i,
    /AND[^`]*shared_with_user_id\s*=/i,
  ];

  // For 'users' table: WHERE id = ${userId} is valid authorization
  // because the user's id IS the primary key they're authorized to modify
  if (tableName === 'users') {
    patterns.push(
      /WHERE[^`]*id\s*=\s*\$\{/i,
      /AND[^`]*id\s*=\s*\$\{/i,
    );
  }

  return patterns.some(pattern => pattern.test(query));
}

/**
 * Check if query has budget_access JOIN for authorization
 */
function hasBudgetAccessJoin(query: string): boolean {
  const patterns = [
    /JOIN\s+budget_access/i,
    /INNER\s+JOIN\s+budget_access/i,
    /LEFT\s+JOIN\s+budget_access/i,
    /FROM\s+budget_access/i,
  ];

  return patterns.some(pattern => pattern.test(query));
}

/**
 * Check if query uses authorization function
 */
function usesAuthorizationFunction(query: string): boolean {
  const patterns = [
    /fn_user_can_access_budget/i,
    /userHasAccess/i,
    /canAccess/i,
    /requireBudgetAccess/i,
  ];

  return patterns.some(pattern => pattern.test(query));
}

/**
 * Check if line has row-security suppression comment
 */
function hasRowSecuritySuppression(lines: string[], lineIndex: number): boolean {
  // Check current line
  if (lines[lineIndex].includes('row-security-ignore')) {
    return true;
  }

  // Check previous line
  if (lineIndex > 0) {
    const prevLine = lines[lineIndex - 1].trim();
    if (prevLine.includes('row-security-ignore')) {
      return true;
    }
  }

  return false;
}

/**
 * Extract full SQL query from line (handles multi-line queries)
 */
function extractSqlQuery(lines: string[], startIndex: number): string {
  let query = lines[startIndex];
  let index = startIndex;

  // Look for sql` or sqlClient` start
  const hasTaggedTemplate = /sql`|sqlClient`|this\.sqlClient`/.test(query);
  if (!hasTaggedTemplate) {
    return query;
  }

  // Find closing backtick
  while (index < lines.length && !query.includes('`;')) {
    index++;
    if (index < lines.length) {
      query += '\n' + lines[index];
    }
  }

  return query;
}

/**
 * Check if line is a comment
 */
function isComment(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

/**
 * Check if line or previous line has SQL injection suppression comment
 */
function hasSuppression(lines: string[], lineIndex: number): boolean {
  // Check current line for inline suppression (anywhere in the line)
  if (lines[lineIndex].includes('sql-injection-ignore')) {
    return true;
  }

  // Check previous line for suppression comment
  if (lineIndex > 0) {
    const prevLine = lines[lineIndex - 1].trim();
    if (prevLine.includes('sql-injection-ignore')) {
      return true;
    }
  }

  return false;
}

/**
 * Check if this is inside a tagged template literal (safe)
 */
function isInsideTaggedTemplate(line: string, matchIndex: number): boolean {
  // Look for sql` or this.sqlClient` before the match
  const beforeMatch = line.substring(0, matchIndex);

  // Check for tagged template patterns
  const taggedTemplatePatterns = [
    /sql\s*`[^`]*$/,           // sql`...
    /sqlClient\s*`[^`]*$/,     // sqlClient`...
    /this\.sqlClient\s*`[^`]*$/,  // this.sqlClient`...
  ];

  return taggedTemplatePatterns.some(pattern => pattern.test(beforeMatch));
}

/**
 * Scan a single file for vulnerabilities
 */
async function scanFile(filePath: string): Promise<void> {
  const content = await readFile(filePath, 'utf-8');
  const lines = content.split('\n');

  lines.forEach((line, lineIndex) => {
    // Skip comments
    if (isComment(line)) {
      return;
    }

    // Skip lines with suppression comment
    if (hasSuppression(lines, lineIndex)) {
      return;
    }

    // Check for string concatenation with SQL
    PATTERNS.stringConcat.forEach(pattern => {
      const matches = line.matchAll(pattern);
      for (const match of matches) {
        if (match.index !== undefined) {
          vulnerabilities.push({
            file: filePath,
            line: lineIndex + 1,
            column: match.index + 1,
            type: 'high',
            category: 'String Concatenation',
            description: 'SQL query uses string concatenation, which is vulnerable to SQL injection',
            code: line.trim(),
            recommendation: 'Use tagged template literals: sql`SELECT * FROM table WHERE id = ${value}`',
          });
        }
      }
    });

    // Check for template literals without sql tag
    PATTERNS.unsafeTemplateLiteral.forEach(pattern => {
      const matches = line.matchAll(pattern);
      for (const match of matches) {
        if (match.index !== undefined && !isInsideTaggedTemplate(line, match.index)) {
          vulnerabilities.push({
            file: filePath,
            line: lineIndex + 1,
            column: match.index + 1,
            type: 'high',
            category: 'Unsafe Template Literal',
            description: 'SQL query in template literal without sql tag - vulnerable to injection',
            code: line.trim(),
            recommendation: 'Use tagged template literal: sql`...` instead of regular template literal `...`',
          });
        }
      }
    });

    // Check for .unsafe() usage
    PATTERNS.unsafeMethod.forEach(pattern => {
      const matches = line.matchAll(pattern);
      for (const match of matches) {
        if (match.index !== undefined) {
          // Check if there's proper parameterization:
          // 1. Query uses $1, $2, etc. placeholders
          // 2. Values array provided as second argument
          const hasPlaceholders = /\$\d+/.test(line);
          const hasValuesParam = /\.unsafe\s*\([^,]+,\s*\[/.test(line);
          const isProperlyParameterized = hasPlaceholders && hasValuesParam;

          // Only flag as issue if NOT properly parameterized
          if (!isProperlyParameterized) {
            // Check if it has values array but missing placeholders (less common)
            const hasMissingPlaceholders = hasValuesParam && !hasPlaceholders;

            vulnerabilities.push({
              file: filePath,
              line: lineIndex + 1,
              column: match.index + 1,
              type: 'high',
              category: '.unsafe() Method',
              description: hasMissingPlaceholders
                ? 'Uses .unsafe() with values array but query has no $1, $2 placeholders - parameters ignored!'
                : 'Uses .unsafe() without parameterization - vulnerable to SQL injection',
              code: line.trim(),
              recommendation: hasMissingPlaceholders
                ? 'Add $1, $2 placeholders to query string to use parameter values'
                : 'Use $1, $2 placeholders with values array: sql.unsafe(`query $1`, [value])',
            });
          }
          // If properly parameterized with $1 and values array, don't flag it (it's safe)
        }
      }
    });

    // Check for sql() as function (potential identifier injection)
    if (!line.includes('sql`')) {  // Exclude tagged templates
      PATTERNS.sqlFunction.forEach(pattern => {
        const matches = line.matchAll(pattern);
        for (const match of matches) {
          if (match.index !== undefined) {
            // Skip if it's a tagged template sql`...`
            const beforeMatch = line.substring(0, match.index);
            if (!beforeMatch.endsWith('await ') && !beforeMatch.endsWith('return ')) {
              vulnerabilities.push({
                file: filePath,
                line: lineIndex + 1,
                column: match.index + 1,
                type: 'medium',
                category: 'sql() Function Call',
                description: 'Using sql() as function (not tagged template) - may insert raw SQL',
                code: line.trim(),
                recommendation: 'If used for identifiers, ensure they are validated. Prefer tagged template sql`...`',
              });
            }
          }
        }
      });
    }

    // Check for dynamic ORDER BY
    PATTERNS.dynamicOrderBy.forEach(pattern => {
      const matches = line.matchAll(pattern);
      for (const match of matches) {
        if (match.index !== undefined && !isInsideTaggedTemplate(line, match.index)) {
          vulnerabilities.push({
            file: filePath,
            line: lineIndex + 1,
            column: match.index + 1,
            type: 'low',
            category: 'Dynamic ORDER BY',
            description: 'Dynamic ORDER BY clause - ensure column name is validated',
            code: line.trim(),
            recommendation: 'Validate column name with whitelist or validateIdentifier()',
          });
        }
      }
    });

    // Check for dynamic table/column names
    PATTERNS.dynamicIdentifiers.forEach(pattern => {
      const matches = line.matchAll(pattern);
      for (const match of matches) {
        if (match.index !== undefined && !isInsideTaggedTemplate(line, match.index)) {
          vulnerabilities.push({
            file: filePath,
            line: lineIndex + 1,
            column: match.index + 1,
            type: 'low',
            category: 'Dynamic Identifier',
            description: 'Dynamic table or column name - ensure it is validated',
            code: line.trim(),
            recommendation: 'Validate identifier with validateIdentifier() or use whitelist',
          });
        }
      }
    });

    // ========== ROW-LEVEL SECURITY CHECKS ==========

    // Skip if row-security suppression is present
    if (hasRowSecuritySuppression(lines, lineIndex)) {
      return;
    }

    // Check if line contains a SQL query (tagged template)
    const hasSqlQuery = /sql`|sqlClient`|this\.sqlClient`/.test(line);
    if (!hasSqlQuery) {
      return;
    }

    // Extract full query (may span multiple lines)
    const fullQuery = extractSqlQuery(lines, lineIndex);

    // Skip if query uses authorization function
    if (usesAuthorizationFunction(fullQuery)) {
      return;
    }

    // Extract table name from query
    const tableName = extractTableName(fullQuery);
    if (!tableName) {
      return;
    }

    // Check budget-scoped tables
    if (TABLE_SCOPES.budgetScoped.includes(tableName)) {
      const hasBudgetFilter = hasBudgetIdFilter(fullQuery);
      const hasBudgetAccess = hasBudgetAccessJoin(fullQuery);

      if (!hasBudgetFilter && !hasBudgetAccess) {
        // Check if it's a SELECT query (high severity for data exposure)
        const isSelect = /SELECT/i.test(fullQuery);
        const isUpdate = /UPDATE/i.test(fullQuery);
        const isDelete = /DELETE/i.test(fullQuery);

        vulnerabilities.push({
          file: filePath,
          line: lineIndex + 1,
          column: 0,
          type: isSelect ? 'high' : 'high',
          category: 'Missing budget_id Filter',
          description: `Query on budget-scoped table '${tableName}' without budget_id filter - allows unauthorized ${isSelect ? 'access' : isUpdate ? 'modification' : isDelete ? 'deletion' : 'operation'}`,
          code: line.trim(),
          recommendation: `Add: WHERE budget_id = \${budgetId} OR join with budget_access table to verify authorization`,
        });
      }
    }

    // Check user-scoped tables
    if (TABLE_SCOPES.userScoped.includes(tableName)) {
      const hasUserFilter = hasUserIdFilter(fullQuery, tableName);

      if (!hasUserFilter) {
        const isSelect = /SELECT/i.test(fullQuery);
        const isUpdate = /UPDATE/i.test(fullQuery);
        const isDelete = /DELETE/i.test(fullQuery);

        vulnerabilities.push({
          file: filePath,
          line: lineIndex + 1,
          column: 0,
          type: 'high',
          category: 'Missing user_id Filter',
          description: `Query on user-scoped table '${tableName}' without user_id filter - allows unauthorized ${isSelect ? 'access' : isUpdate ? 'modification' : isDelete ? 'deletion' : 'operation'}`,
          code: line.trim(),
          recommendation: `Add: WHERE user_id = \${userId} OR WHERE shared_with_user_id = \${userId}`,
        });
      }
    }

    // Check budgets table (requires budget_access JOIN)
    if (TABLE_SCOPES.budgetAccessRequired.includes(tableName)) {
      const hasBudgetAccess = hasBudgetAccessJoin(fullQuery);
      const hasUserFilter = hasUserIdFilter(fullQuery);

      // Budgets table should have either:
      // 1. JOIN with budget_access to verify user access
      // 2. Direct user_id filter (for old queries, but these should migrate)
      if (!hasBudgetAccess && !hasUserFilter) {
        const isSelect = /SELECT/i.test(fullQuery);
        const isUpdate = /UPDATE/i.test(fullQuery);
        const isDelete = /DELETE/i.test(fullQuery);

        vulnerabilities.push({
          file: filePath,
          line: lineIndex + 1,
          column: 0,
          type: isUpdate || isDelete ? 'high' : 'medium',
          category: 'Missing budget_access Verification',
          description: `Query on '${tableName}' table without budget_access verification - may allow unauthorized ${isSelect ? 'access' : isUpdate ? 'modification' : isDelete ? 'deletion' : 'operation'}`,
          code: line.trim(),
          recommendation: `Join with budget_access table: INNER JOIN budget_access ba ON ba.budget_id = b.id WHERE ba.shared_with_user_id = \${userId}`,
        });
      }
    }
  });
}

/**
 * Recursively scan directory for TypeScript files
 */
async function scanDirectory(dirPath: string): Promise<void> {
  const entries = await readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);

    if (entry.isDirectory()) {
      // Skip node_modules, dist, build directories, and test/dev scripts
      if (!['node_modules', 'dist', 'build', '.next', '.turbo', 'scripts', '__tests__'].includes(entry.name)) {
        await scanDirectory(fullPath);
      }
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      // Skip test files and migration files (these are trusted code)
      if (!entry.name.includes('.test.') &&
          !entry.name.includes('.spec.') &&
          !fullPath.includes('/db/migrate.ts')) {
        await scanFile(fullPath);
      }
    }
  }
}

/**
 * Print results
 */
function printResults(baseDir: string): void {
  if (vulnerabilities.length === 0) {
    console.log('✅ No SQL security vulnerabilities found!');
    console.log('   - SQL injection: ✓');
    console.log('   - Row-level security: ✓');
    return;
  }

  // Group by severity
  const high = vulnerabilities.filter(v => v.type === 'high');
  const medium = vulnerabilities.filter(v => v.type === 'medium');
  const low = vulnerabilities.filter(v => v.type === 'low');

  // Group by category
  const sqlInjection = vulnerabilities.filter(v =>
    v.category.includes('Injection') ||
    v.category.includes('Concatenation') ||
    v.category.includes('Template') ||
    v.category.includes('unsafe')
  );
  const rowSecurity = vulnerabilities.filter(v =>
    v.category.includes('budget_id') ||
    v.category.includes('user_id') ||
    v.category.includes('budget_access')
  );

  console.log('\n🔍 SQL Security Scan Results\n');
  console.log('='.repeat(80));

  // Summary
  console.log(`\n📊 Summary:`);
  console.log(`   🔴 High Severity:   ${high.length}`);
  console.log(`   🟡 Medium Severity: ${medium.length}`);
  console.log(`   🟢 Low Severity:    ${low.length}`);
  console.log(`   Total:              ${vulnerabilities.length}`);
  console.log(`\n   By Category:`);
  console.log(`   💉 SQL Injection:        ${sqlInjection.length}`);
  console.log(`   🔒 Row-Level Security:   ${rowSecurity.length}`);
  console.log(`   ⚙️  Other:                ${vulnerabilities.length - sqlInjection.length - rowSecurity.length}\n`);

  // Print vulnerabilities by severity
  const printVulnerabilities = (vulns: Vulnerability[], emoji: string) => {
    vulns.forEach((v, i) => {
      const relPath = relative(baseDir, v.file);
      console.log(`\n${emoji} [${v.type.toUpperCase()}] ${v.category}`);
      console.log(`   File: ${relPath}:${v.line}:${v.column}`);
      console.log(`   Issue: ${v.description}`);
      console.log(`   Code: ${v.code}`);
      console.log(`   Fix: ${v.recommendation}`);
    });
  };

  if (high.length > 0) {
    console.log('\n' + '='.repeat(80));
    console.log('🔴 HIGH SEVERITY VULNERABILITIES (Fix immediately!)');
    console.log('='.repeat(80));
    printVulnerabilities(high, '🔴');
  }

  if (medium.length > 0) {
    console.log('\n' + '='.repeat(80));
    console.log('🟡 MEDIUM SEVERITY (Review and verify)');
    console.log('='.repeat(80));
    printVulnerabilities(medium, '🟡');
  }

  if (low.length > 0) {
    console.log('\n' + '='.repeat(80));
    console.log('🟢 LOW SEVERITY (Verify validation exists)');
    console.log('='.repeat(80));
    printVulnerabilities(low, '🟢');
  }

  console.log('\n' + '='.repeat(80));
  console.log(`\n🎯 Action Required:`);
  if (high.length > 0) {
    console.log(`   1. Fix ${high.length} HIGH severity issue(s) immediately`);
  }
  if (medium.length > 0) {
    console.log(`   2. Review ${medium.length} MEDIUM severity issue(s) for proper validation`);
  }
  if (low.length > 0) {
    console.log(`   3. Verify ${low.length} LOW severity issue(s) have validation in place`);
  }
  console.log('');

  // Exit with error code if high severity issues found
  if (high.length > 0) {
    process.exit(1);
  }
}

/**
 * Main function
 */
async function main() {
  const args = process.argv.slice(2);
  const pathArg = args.find(arg => arg.startsWith('--path='))?.split('=')[1];

  const scanPath = pathArg || 'apps/backend/src';
  const baseDir = process.cwd();
  const fullPath = join(baseDir, scanPath);

  console.log(`🔍 Scanning for SQL security vulnerabilities...\n`);
  console.log(`   Checks: SQL Injection + Row-Level Security`);
  console.log(`   Path: ${scanPath}`);
  console.log(`   Base: ${baseDir}\n`);

  await scanDirectory(fullPath);

  printResults(baseDir);
}

main().catch(error => {
  console.error('❌ Error:', error);
  process.exit(1);
});
