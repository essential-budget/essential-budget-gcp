#!/usr/bin/env bun
/**
 * SQL Injection Vulnerability Scanner
 *
 * Scans TypeScript files for potential SQL injection vulnerabilities:
 * 1. String concatenation in SQL queries
 * 2. Template literals without tagged templates (sql`...`)
 * 3. Dynamic identifiers without validation
 * 4. Use of .unsafe() without proper parameterization
 * 5. Direct string interpolation in query builders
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
    console.log('✅ No SQL injection vulnerabilities found!');
    return;
  }

  // Group by severity
  const high = vulnerabilities.filter(v => v.type === 'high');
  const medium = vulnerabilities.filter(v => v.type === 'medium');
  const low = vulnerabilities.filter(v => v.type === 'low');

  console.log('\n🔍 SQL Injection Vulnerability Scan Results\n');
  console.log('='.repeat(80));

  // Summary
  console.log(`\n📊 Summary:`);
  console.log(`   🔴 High Severity:   ${high.length}`);
  console.log(`   🟡 Medium Severity: ${medium.length}`);
  console.log(`   🟢 Low Severity:    ${low.length}`);
  console.log(`   Total:              ${vulnerabilities.length}\n`);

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

  console.log(`🔍 Scanning for SQL injection vulnerabilities...\n`);
  console.log(`   Path: ${scanPath}`);
  console.log(`   Base: ${baseDir}\n`);

  await scanDirectory(fullPath);

  printResults(baseDir);
}

main().catch(error => {
  console.error('❌ Error:', error);
  process.exit(1);
});
