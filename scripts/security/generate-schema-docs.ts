#!/usr/bin/env bun
/**
 * Schema Documentation Generator
 *
 * Generates markdown documentation showing:
 * - Database relationship graph (Mermaid diagram)
 * - Tables grouped by security model
 * - Foreign key relationship chains
 *
 * Usage:
 *   bun scripts/security/generate-schema-docs.ts
 *   bun scripts/security/generate-schema-docs.ts --output path/to/output.md
 *
 * @module generate-schema-docs
 */

import { analyzeSchema } from './schema-analyzer';
import { writeFile } from 'fs/promises';
import { join } from 'path';

// ============================================================================
// SECTION 1: TYPE DEFINITIONS
// ============================================================================

interface TableSecurityInfo {
  tableName: string;
  securityModel: string;
  securityColumn?: string;
  inheritedFrom?: string;
  inheritedVia?: string;
  pathToAnchor?: string[];
  ownerColumn?: string;
  hasIsPublic?: boolean;
  hasIsRevoked?: boolean;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

interface TableInfo {
  name: string;
  columns: { name: string; dataType: string }[];
  foreignKeys: {
    columnName: string;
    referencedTable: string;
    referencedColumn: string;
  }[];
}

interface SchemaAnalysis {
  tables: Map<string, TableInfo>;
  security: Map<string, TableSecurityInfo>;
  relationships: Map<string, Set<string>>;
  reverseRelationships: Map<string, Set<string>>;
}

// ============================================================================
// SECTION 2: MERMAID DIAGRAM GENERATION
// ============================================================================

/**
 * Generate a Mermaid ER diagram for a specific security model (vertical layout)
 */
function generateErDiagramForModel(
  schema: SchemaAnalysis,
  model: string,
  coreTables: string[],
): string {
  const lines: string[] = ['erDiagram'];
  const addedRelationships = new Set<string>();
  const relevantTables = new Set(coreTables);

  // Find tables matching this security model
  for (const [tableName, info] of schema.security) {
    if (info.securityModel === model) {
      relevantTables.add(tableName);
    }
  }

  // Add relationships only for relevant tables
  for (const [tableName, table] of schema.tables) {
    if (!relevantTables.has(tableName)) continue;

    for (const fk of table.foreignKeys) {
      // Only include if both tables are relevant
      if (!relevantTables.has(fk.referencedTable)) continue;

      const relKey = `${tableName}--${fk.referencedTable}`;
      if (addedRelationships.has(relKey)) continue;
      addedRelationships.add(relKey);

      lines.push(
        `    ${fk.referencedTable} ||--o{ ${tableName} : "${fk.columnName}"`,
      );
    }
  }

  return lines.join('\n');
}

/**
 * Generate separate diagrams for each security scope
 */
function generateScopeDiagrams(schema: SchemaAnalysis): {
  budgetDiagram: string;
  userDiagram: string;
  ownedDiagram: string;
} {
  // Collect data
  const budgetScoped: string[] = [];
  const userScoped: string[] = [];
  const ownedOrPublic: string[] = [];

  for (const [tableName, info] of schema.security) {
    if (tableName === 'users' || tableName === 'budgets') continue;

    switch (info.securityModel) {
      case 'budget-scoped':
        budgetScoped.push(tableName);
        break;
      case 'user-scoped':
        userScoped.push(tableName);
        break;
      case 'owned-or-public':
        ownedOrPublic.push(tableName);
        break;
    }
  }

  // Budget-scoped diagram
  const budgetLines: string[] = ['flowchart TB'];
  budgetLines.push(
    '    classDef anchor fill:none,stroke:#f57f17,stroke-width:3px',
  );
  budgetLines.push(
    '    classDef table fill:none,stroke:#01579b,stroke-width:2px',
  );
  budgetLines.push('');
  budgetLines.push('    budgets[("💰 budgets")]:::anchor');
  for (const table of budgetScoped) {
    const safe = table.replace(/-/g, '_');
    budgetLines.push(`    budgets --> ${safe}["${table}"]:::table`);
  }

  // User-scoped diagram
  const userLines: string[] = ['flowchart TB'];
  userLines.push(
    '    classDef anchor fill:none,stroke:#f57f17,stroke-width:3px',
  );
  userLines.push(
    '    classDef table fill:none,stroke:#1b5e20,stroke-width:2px',
  );
  userLines.push('');
  userLines.push('    users[("👤 users")]:::anchor');
  for (const table of userScoped) {
    const safe = table.replace(/-/g, '_');
    userLines.push(`    users --> ${safe}["${table}"]:::table`);
  }

  // Owned-or-public diagram
  const ownedLines: string[] = ['flowchart TB'];
  ownedLines.push(
    '    classDef anchor fill:none,stroke:#f57f17,stroke-width:3px',
  );
  ownedLines.push(
    '    classDef table fill:none,stroke:#e65100,stroke-width:2px',
  );
  ownedLines.push('');
  ownedLines.push('    users[("👤 users")]:::anchor');
  for (const table of ownedOrPublic) {
    const safe = table.replace(/-/g, '_');
    ownedLines.push(`    users -.-> ${safe}["${table}"]:::table`);
  }

  return {
    budgetDiagram: budgetLines.join('\n'),
    userDiagram: userLines.join('\n'),
    ownedDiagram: ownedLines.join('\n'),
  };
}

/**
 * Generate inheritance chain diagram (vertical)
 */
function generateInheritanceChainDiagram(schema: SchemaAnalysis): string {
  const lines: string[] = ['flowchart TB'];
  lines.push('    classDef parent fill:none,stroke:#1565c0,stroke-width:2px');
  lines.push('    classDef child fill:none,stroke:#7b1fa2,stroke-width:2px');
  lines.push('');

  // Build inheritance chains
  const chains: Array<{
    table: string;
    parent: string;
    via: string;
    rootModel: string;
  }> = [];

  for (const [tableName, info] of schema.security) {
    if (info.securityModel === 'inherited' && info.inheritedVia) {
      const table = schema.tables.get(tableName);
      const directParent = table?.foreignKeys.find(
        (fk) => fk.columnName === info.inheritedVia,
      )?.referencedTable;
      if (directParent) {
        const parentInfo = schema.security.get(directParent);
        chains.push({
          table: tableName,
          parent: directParent,
          via: info.inheritedVia,
          rootModel: parentInfo?.securityModel || 'unknown',
        });
      }
    }
  }

  // Group by parent
  const byParent = new Map<string, typeof chains>();
  for (const chain of chains) {
    const list = byParent.get(chain.parent) || [];
    list.push(chain);
    byParent.set(chain.parent, list);
  }

  // Generate diagram
  for (const [parent, children] of byParent) {
    const safeParent = parent.replace(/-/g, '_');
    lines.push(`    ${safeParent}["${parent}"]:::parent`);
    for (const child of children) {
      const safeChild = child.table.replace(/-/g, '_');
      lines.push(
        `    ${safeParent} -->|${child.via}| ${safeChild}["${child.table}"]:::child`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

// ============================================================================
// SECTION 3: MARKDOWN GENERATION
// ============================================================================

/**
 * Generate the complete markdown documentation
 */
function generateMarkdown(schema: SchemaAnalysis): string {
  const now = new Date().toISOString().split('T')[0];
  const sections: string[] = [];

  // Header
  sections.push(`# Database Schema Relationships

> Auto-generated on ${now} by \`scripts/security/generate-schema-docs.ts\`

This document provides a comprehensive view of the database schema, including:
- Security model classification for each table
- Foreign key relationships
- Security inheritance chains

---

## Quick Stats

| Metric | Count |
|--------|-------|
| Total Tables | ${schema.tables.size} |
| Budget-Scoped | ${countByModel(schema, 'budget-scoped')} |
| User-Scoped | ${countByModel(schema, 'user-scoped')} |
| Owned-or-Public | ${countByModel(schema, 'owned-or-public')} |
| Inherited Security | ${countByModel(schema, 'inherited')} |
| Public/System | ${countByModel(schema, 'public')} |

---
`);

  // Generate scope diagrams
  const scopeDiagrams = generateScopeDiagrams(schema);

  // Budget-Scoped Tables with diagram
  sections.push(`
## 💰 Budget-Scoped Tables

These tables contain a \`budget_id\` column and require budget ownership or sharing verification.
All queries must include a \`budget_id\` filter and verify access via \`budget_access\` table.

\`\`\`mermaid
${scopeDiagrams.budgetDiagram}
\`\`\`

${generateSecurityTable(schema, 'budget-scoped')}

---
`);

  // User-Scoped Tables with diagram
  sections.push(`
## 👤 User-Scoped Tables

These tables contain a \`user_id\` column (or variant) and belong directly to a user.
All queries must include a \`user_id = \${currentUserId}\` filter.

\`\`\`mermaid
${scopeDiagrams.userDiagram}
\`\`\`

${generateSecurityTable(schema, 'user-scoped')}

---
`);

  // Owned-or-Public Tables with diagram
  sections.push(`
## 🔓 Owned-or-Public Tables

These tables have both an owner column (\`user_id\` or \`creator_id\`) AND an \`is_public\` flag.
Queries must either match the owner OR check that \`is_public = true\`.

\`\`\`mermaid
${scopeDiagrams.ownedDiagram}
\`\`\`

${generateSecurityTable(schema, 'owned-or-public')}

---
`);

  // Inherited Security Tables
  sections.push(generateInheritedSection(schema));

  // Public Tables
  sections.push(
    generateSecuritySection(
      schema,
      'public',
      '🌐',
      `
These tables are publicly accessible or are system tables that don't require row-level security.
`,
    ),
  );

  // Inheritance Chain Diagram
  sections.push(`
---

## Inheritance Chain Diagram

Tables that inherit security through foreign key relationships:

\`\`\`mermaid
${generateInheritanceChainDiagram(schema)}
\`\`\`

---

## Budget-Scoped Relationships

Core budget tables and their relationships:

\`\`\`mermaid
${generateErDiagramForModel(schema, 'budget-scoped', ['budgets', 'users'])}
\`\`\`

---

## Foreign Key Reference

`);

  // FK table by source table
  sections.push(generateFkTable(schema));

  // Footer
  sections.push(`
---

## Regenerating This Document

\`\`\`bash
bun scripts/security/generate-schema-docs.ts
\`\`\`

Or with a custom output path:

\`\`\`bash
bun scripts/security/generate-schema-docs.ts --output docs/my-schema.md
\`\`\`
`);

  return sections.join('\n');
}

/**
 * Count tables by security model
 */
function countByModel(schema: SchemaAnalysis, model: string): number {
  let count = 0;
  for (const info of schema.security.values()) {
    if (info.securityModel === model) count++;
  }
  return count;
}

/**
 * Generate just the table for a security model (no header)
 */
function generateSecurityTable(schema: SchemaAnalysis, model: string): string {
  const tables: TableSecurityInfo[] = [];
  for (const info of schema.security.values()) {
    if (info.securityModel === model) {
      tables.push(info);
    }
  }
  tables.sort((a, b) => a.tableName.localeCompare(b.tableName));

  if (tables.length === 0) return '';

  let section = `| Table | Security Column | Confidence |
|-------|-----------------|------------|
`;

  for (const t of tables) {
    const col = t.securityColumn || t.ownerColumn || '-';
    const conf =
      t.confidence === 'high' ? '✅' : t.confidence === 'medium' ? '⚠️' : '❓';
    section += `| \`${t.tableName}\` | \`${col}\` | ${conf} |\n`;
  }

  return section;
}

/**
 * Generate a section for a security model
 */
function generateSecuritySection(
  schema: SchemaAnalysis,
  model: string,
  icon: string,
  description: string,
): string {
  const tables: TableSecurityInfo[] = [];
  for (const info of schema.security.values()) {
    if (info.securityModel === model) {
      tables.push(info);
    }
  }
  tables.sort((a, b) => a.tableName.localeCompare(b.tableName));

  if (tables.length === 0) return '';

  const modelTitle = model
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('-');

  let section = `
## ${icon} ${modelTitle} Tables (${tables.length})

${description.trim()}

| Table | Security Column | Confidence | Notes |
|-------|-----------------|------------|-------|
`;

  for (const t of tables) {
    const col = t.securityColumn || t.ownerColumn || '-';
    const conf =
      t.confidence === 'high'
        ? '✅ High'
        : t.confidence === 'medium'
          ? '⚠️ Medium'
          : '❓ Low';
    const notes = t.hasIsPublic ? 'Has is_public flag' : '-';
    section += `| \`${t.tableName}\` | \`${col}\` | ${conf} | ${notes} |\n`;
  }

  return section;
}

/**
 * Generate inherited security section with paths
 */
function generateInheritedSection(schema: SchemaAnalysis): string {
  const tables: TableSecurityInfo[] = [];
  for (const info of schema.security.values()) {
    if (info.securityModel === 'inherited') {
      tables.push(info);
    }
  }
  tables.sort((a, b) => a.tableName.localeCompare(b.tableName));

  if (tables.length === 0) return '';

  let section = `
## 🔗 Inherited Security Tables (${tables.length})

These tables inherit their security model through foreign key relationships.
The security is enforced by ensuring the parent table's security is verified.

| Table | Inherits From | Via Column | Security Path | Confidence |
|-------|---------------|------------|---------------|------------|
`;

  for (const t of tables) {
    const parent = t.inheritedFrom || '-';
    const via = t.inheritedVia || '-';
    const path = t.pathToAnchor ? t.pathToAnchor.join(' → ') : '-';
    const conf =
      t.confidence === 'high' ? '✅' : t.confidence === 'medium' ? '⚠️' : '❓';
    section += `| \`${t.tableName}\` | \`${parent}\` | \`${via}\` | ${path} | ${conf} |\n`;
  }

  return section;
}

/**
 * Generate FK reference table
 */
function generateFkTable(schema: SchemaAnalysis): string {
  const rows: string[] = [];

  for (const [tableName, table] of [...schema.tables].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (table.foreignKeys.length === 0) continue;

    for (const fk of table.foreignKeys) {
      rows.push(
        `| \`${tableName}\` | \`${fk.columnName}\` | \`${fk.referencedTable}\` | \`${fk.referencedColumn}\` |`,
      );
    }
  }

  if (rows.length === 0) return '';

  return `| Source Table | FK Column | References Table | References Column |
|--------------|-----------|------------------|-------------------|
${rows.join('\n')}`;
}

// ============================================================================
// SECTION 4: CLI
// ============================================================================

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // Parse --output flag
  const outputIndex = args.indexOf('--output');
  const outputPath =
    outputIndex >= 0 && args[outputIndex + 1]
      ? args[outputIndex + 1]
      : join(
          process.cwd(),
          'docs/core-platform/database/schema-relationships.md',
        );

  // Get database URL
  const databaseUrl =
    process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';

  console.log('\n📊 Schema Documentation Generator');
  console.log('═'.repeat(60));
  console.log(`🔌 Database: ${databaseUrl.replace(/:[^:@]+@/, ':***@')}`);
  console.log(`📄 Output: ${outputPath}`);
  console.log('');

  try {
    // Analyze schema
    console.log('🔍 Analyzing schema...');
    const schema = await analyzeSchema(databaseUrl);
    console.log(`   ✓ Found ${schema.tables.size} tables`);

    // Generate markdown
    console.log('📝 Generating documentation...');
    const markdown = generateMarkdown(schema);

    // Write file
    await writeFile(outputPath, markdown, 'utf-8');
    console.log(`   ✓ Written to ${outputPath}`);

    console.log('\n✅ Done!');
  } catch (error) {
    console.error('\n❌ Error:', (error as Error).message);
    process.exit(1);
  }
}

// Run CLI
main().catch(console.error);
