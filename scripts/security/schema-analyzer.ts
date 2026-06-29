#!/usr/bin/env bun
/**
 * Schema Analyzer - Dynamic RLS Requirement Detection
 *
 * Analyzes PostgreSQL schema to automatically determine RLS requirements
 * by traversing foreign key relationships to find security anchor columns.
 *
 * Security Anchors:
 * - user_id → User-scoped table
 * - budget_id → Budget-scoped table (requires budget_access check)
 * - creator_id/owner_id + is_public → Owned-or-public table
 *
 * Usage:
 *   bun scripts/security/schema-analyzer.ts
 *   bun scripts/security/schema-analyzer.ts --output json
 *   bun scripts/security/schema-analyzer.ts --generate-config
 *
 * @module schema-analyzer
 */

import postgres from 'postgres';

// ============================================================================
// SECTION 1: TYPE DEFINITIONS
// ============================================================================

/** A database table with its columns */
interface TableInfo {
  name: string;
  columns: ColumnInfo[];
  foreignKeys: ForeignKeyInfo[];
}

/** A column in a table */
interface ColumnInfo {
  name: string;
  dataType: string;
  isNullable: boolean;
  hasDefault: boolean;
}

/** A foreign key relationship */
interface ForeignKeyInfo {
  columnName: string;
  referencedTable: string;
  referencedColumn: string;
  constraintName: string;
}

/** Security classification for a table */
type SecurityModel =
  | 'user-scoped'
  | 'budget-scoped'
  | 'owned-or-public'
  | 'inherited'
  | 'public'
  | 'unknown';

/** Security analysis result for a table */
interface TableSecurityInfo {
  tableName: string;
  securityModel: SecurityModel;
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

/** Complete schema analysis result */
interface SchemaAnalysis {
  tables: Map<string, TableInfo>;
  security: Map<string, TableSecurityInfo>;
  relationships: Map<string, Set<string>>; // table -> tables it references
  reverseRelationships: Map<string, Set<string>>; // table -> tables that reference it
}

// ============================================================================
// SECTION 2: CONFIGURATION
// ============================================================================

/**
 * Known security anchor columns.
 * Tables with these columns are considered security roots.
 */
const SECURITY_ANCHORS = {
  /** Columns that indicate user-scoped security */
  userColumns: new Set([
    'user_id',
    'creator_id',
    'owner_id',
    'shared_with_user_id',
    'notified_user_id',
    'reporter_user_id',
    'affected_user_id',
    'actor_user_id',
    'blocked_user_id',
  ]),

  /** Columns that indicate budget-scoped security */
  budgetColumns: new Set(['budget_id']),

  /** Columns indicating owned-or-public model */
  publicIndicators: new Set(['is_public']),
  revokedIndicators: new Set(['is_revoked']),

  /** Owner column patterns for owned-or-public tables */
  ownerPatterns: [/^(user_id|creator_id|owner_id)$/],
};

/**
 * Tables to exclude from analysis (system tables, auth tables, etc.)
 */
const EXCLUDED_TABLES = new Set([
  // PostgreSQL system
  'migrations',
  'schema_migrations',
  // Auth tables (special handling)
  'budget_access',
  'budget_access_audit_log',
  'public_budget_users',
  // Audit/system tables
  'audit_logs',
  'rate_limit_log',
  'account_deletion_log',
  'ugc_consent_log',
  'index_performance_baseline',
  'stats_aggregates',
  // Public lookup tables
  'app_updates',
  'google_fonts',
  'icon_categories',
  'affiliates',
  'feature_flags',
]);

/**
 * Tables with known special handling
 */
const SPECIAL_TABLES: Record<string, Partial<TableSecurityInfo>> = {
  // Identity table uses `id` not `user_id`
  users: {
    securityModel: 'user-scoped',
    securityColumn: 'id',
    confidence: 'high',
    reason: 'Identity table - filter by id = userId',
  },
  // Budget requires budget_access JOIN
  budgets: {
    securityModel: 'budget-scoped',
    securityColumn: 'id',
    confidence: 'high',
    reason: 'Requires JOIN budget_access for authorization',
  },
};

// ============================================================================
// SECTION 3: DATABASE QUERIES
// ============================================================================

/**
 * Query all tables in the public schema
 */
async function queryTables(sql: postgres.Sql): Promise<string[]> {
  const result = await sql<{ table_name: string }[]>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `;
  return result.map((r) => r.table_name);
}

/**
 * Query columns for a table
 */
async function queryColumns(
  sql: postgres.Sql,
  tableName: string,
): Promise<ColumnInfo[]> {
  const result = await sql<
    {
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }[]
  >`
    SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = ${tableName}
    ORDER BY ordinal_position
  `;

  return result.map((r) => ({
    name: r.column_name,
    dataType: r.data_type,
    isNullable: r.is_nullable === 'YES',
    hasDefault: r.column_default !== null,
  }));
}

/**
 * Query foreign keys for a table
 */
async function queryForeignKeys(
  sql: postgres.Sql,
  tableName: string,
): Promise<ForeignKeyInfo[]> {
  const result = await sql<
    {
      column_name: string;
      foreign_table_name: string;
      foreign_column_name: string;
      constraint_name: string;
    }[]
  >`
    SELECT
      kcu.column_name,
      ccu.table_name AS foreign_table_name,
      ccu.column_name AS foreign_column_name,
      tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
      AND tc.table_name = ${tableName}
  `;

  return result.map((r) => ({
    columnName: r.column_name,
    referencedTable: r.foreign_table_name,
    referencedColumn: r.foreign_column_name,
    constraintName: r.constraint_name,
  }));
}

// ============================================================================
// SECTION 4: SCHEMA ANALYSIS
// ============================================================================

/**
 * Load complete schema from database
 */
async function loadSchema(sql: postgres.Sql): Promise<SchemaAnalysis> {
  const tables = new Map<string, TableInfo>();
  const relationships = new Map<string, Set<string>>();
  const reverseRelationships = new Map<string, Set<string>>();

  // Get all tables
  const tableNames = await queryTables(sql);

  // Load columns and FKs for each table
  for (const tableName of tableNames) {
    // Skip partition tables (e.g., history_p000, changes_archived_p001)
    if (/_p\d+$/.test(tableName)) continue;
    // Skip legacy tables (e.g., history_old, transactions_old)
    if (/_old$/.test(tableName)) continue;

    const columns = await queryColumns(sql, tableName);
    const foreignKeys = await queryForeignKeys(sql, tableName);

    tables.set(tableName, { name: tableName, columns, foreignKeys });

    // Build relationship graphs
    const refs = new Set<string>();
    for (const fk of foreignKeys) {
      refs.add(fk.referencedTable);

      // Add reverse relationship
      if (!reverseRelationships.has(fk.referencedTable)) {
        reverseRelationships.set(fk.referencedTable, new Set());
      }
      reverseRelationships.get(fk.referencedTable)!.add(tableName);
    }
    relationships.set(tableName, refs);
  }

  return {
    tables,
    security: new Map(),
    relationships,
    reverseRelationships,
  };
}

/**
 * Check if a table has a direct security anchor column
 */
function findDirectSecurityAnchor(table: TableInfo): {
  type: SecurityModel;
  column: string;
  ownerColumn?: string;
  hasIsPublic?: boolean;
  hasIsRevoked?: boolean;
} | null {
  const columnNames = new Set(table.columns.map((c) => c.name));

  // Check for budget_id (higher priority for budget-scoped)
  for (const col of SECURITY_ANCHORS.budgetColumns) {
    if (columnNames.has(col)) {
      return { type: 'budget-scoped', column: col };
    }
  }

  // Check for owned-or-public BEFORE user-scoped
  // (tables with is_public + owner column are owned-or-public, not just user-scoped)
  const ownedCheck = isOwnedOrPublic(table);
  if (ownedCheck.isOwned && ownedCheck.ownerColumn) {
    return {
      type: 'owned-or-public',
      column: ownedCheck.ownerColumn,
      ownerColumn: ownedCheck.ownerColumn,
      hasIsPublic: ownedCheck.hasIsPublic,
      hasIsRevoked: ownedCheck.hasIsRevoked,
    };
  }

  // Check for user_id variants (only if not owned-or-public)
  for (const col of SECURITY_ANCHORS.userColumns) {
    if (columnNames.has(col)) {
      return { type: 'user-scoped', column: col };
    }
  }

  return null;
}

/**
 * Check if a table follows the owned-or-public pattern
 */
function isOwnedOrPublic(table: TableInfo): {
  isOwned: boolean;
  ownerColumn?: string;
  hasIsPublic: boolean;
  hasIsRevoked: boolean;
} {
  const columnNames = new Set(table.columns.map((c) => c.name));

  const hasIsPublic = [...SECURITY_ANCHORS.publicIndicators].some((c) =>
    columnNames.has(c),
  );
  const hasIsRevoked = [...SECURITY_ANCHORS.revokedIndicators].some((c) =>
    columnNames.has(c),
  );

  // Find owner column
  let ownerColumn: string | undefined;
  for (const pattern of SECURITY_ANCHORS.ownerPatterns) {
    for (const col of columnNames) {
      if (pattern.test(col)) {
        ownerColumn = col;
        break;
      }
    }
    if (ownerColumn) break;
  }

  const isOwned = hasIsPublic && !!ownerColumn;

  return { isOwned, ownerColumn, hasIsPublic, hasIsRevoked };
}

/**
 * Find security path through FK relationships using BFS
 */
function findSecurityPath(
  tableName: string,
  schema: SchemaAnalysis,
  visited: Set<string> = new Set(),
): { path: string[]; anchor: TableSecurityInfo } | null {
  if (visited.has(tableName)) return null;
  visited.add(tableName);

  const table = schema.tables.get(tableName);
  if (!table) return null;

  // Check if this table has a direct security anchor
  const directAnchor = findDirectSecurityAnchor(table);
  if (directAnchor) {
    if (directAnchor.type === 'owned-or-public') {
      return {
        path: [tableName],
        anchor: {
          tableName,
          securityModel: 'owned-or-public',
          securityColumn: directAnchor.column,
          ownerColumn: directAnchor.ownerColumn,
          hasIsPublic: directAnchor.hasIsPublic,
          hasIsRevoked: directAnchor.hasIsRevoked,
          confidence: 'high',
          reason: `Owned-or-public: ${directAnchor.ownerColumn} + is_public`,
        },
      };
    }
    return {
      path: [tableName],
      anchor: {
        tableName,
        securityModel: directAnchor.type,
        securityColumn: directAnchor.column,
        confidence: 'high',
        reason: `Has direct ${directAnchor.column} column`,
      },
    };
  }

  // Follow FK relationships
  for (const fk of table.foreignKeys) {
    const result = findSecurityPath(fk.referencedTable, schema, visited);
    if (result) {
      return {
        path: [tableName, ...result.path],
        anchor: result.anchor,
      };
    }
  }

  return null;
}

/**
 * Analyze security model for all tables
 */
function analyzeTableSecurity(schema: SchemaAnalysis): void {
  for (const [tableName, table] of schema.tables) {
    // Skip excluded tables
    if (EXCLUDED_TABLES.has(tableName)) {
      schema.security.set(tableName, {
        tableName,
        securityModel: 'public',
        confidence: 'high',
        reason: 'Excluded from RLS (system/public table)',
      });
      continue;
    }

    // Check for special handling
    if (SPECIAL_TABLES[tableName]) {
      schema.security.set(tableName, {
        tableName,
        ...SPECIAL_TABLES[tableName],
      } as TableSecurityInfo);
      continue;
    }

    // Find security path
    const result = findSecurityPath(tableName, schema);

    if (result) {
      if (result.path.length === 1) {
        // Direct security anchor
        schema.security.set(tableName, result.anchor);
      } else {
        // Inherited security
        const inheritedFrom = result.path[1];
        const fk = table.foreignKeys.find(
          (f) => f.referencedTable === inheritedFrom,
        );

        schema.security.set(tableName, {
          tableName,
          securityModel: 'inherited',
          inheritedFrom: result.anchor.tableName,
          inheritedVia: fk?.columnName,
          pathToAnchor: result.path,
          securityColumn: result.anchor.securityColumn,
          confidence: result.path.length <= 3 ? 'high' : 'medium',
          reason: `Inherits ${result.anchor.securityModel} via ${result.path.join(' → ')}`,
        });
      }
    } else {
      // No security path found
      schema.security.set(tableName, {
        tableName,
        securityModel: 'unknown',
        confidence: 'low',
        reason: 'No security anchor found - needs manual review',
      });
    }
  }
}

// ============================================================================
// SECTION 5: OUTPUT FORMATTERS
// ============================================================================

/**
 * Generate scanner CONFIG from analysis
 */
function generateScannerConfig(schema: SchemaAnalysis): string {
  const budgetScoped: string[] = [];
  const userScoped: string[] = [];
  const ownedOrPublic: { table: string; ownerColumn: string }[] = [];
  const inherited: { table: string; parent: string; fkColumn: string }[] = [];
  const publicTables: string[] = [];
  const unknown: string[] = [];

  for (const [tableName, info] of schema.security) {
    switch (info.securityModel) {
      case 'budget-scoped':
        budgetScoped.push(tableName);
        break;
      case 'user-scoped':
        userScoped.push(tableName);
        break;
      case 'owned-or-public':
        ownedOrPublic.push({
          table: tableName,
          ownerColumn: info.ownerColumn || 'user_id',
        });
        break;
      case 'inherited':
        if (info.inheritedVia && info.inheritedFrom) {
          // Only add direct parent inheritance
          const table = schema.tables.get(tableName);
          const directParent = table?.foreignKeys.find(
            (fk) => fk.columnName === info.inheritedVia,
          )?.referencedTable;
          if (directParent) {
            inherited.push({
              table: tableName,
              parent: directParent,
              fkColumn: info.inheritedVia,
            });
          }
        }
        break;
      case 'public':
        publicTables.push(tableName);
        break;
      case 'unknown':
        unknown.push(tableName);
        break;
    }
  }

  // Sort all arrays
  budgetScoped.sort();
  userScoped.sort();
  ownedOrPublic.sort((a, b) => a.table.localeCompare(b.table));
  inherited.sort((a, b) => a.table.localeCompare(b.table));
  publicTables.sort();
  unknown.sort();

  return `/**
 * AUTO-GENERATED by schema-analyzer.ts
 * Run: bun scripts/security/schema-analyzer.ts --generate-config
 * Generated: ${new Date().toISOString()}
 */

const CONFIG = {
  budgetScopedTables: new Set([
${budgetScoped.map((t) => `    '${t}',`).join('\n')}
  ]),

  userScopedTables: new Set([
${userScoped.map((t) => `    '${t}',`).join('\n')}
  ]),

  budgetAccessRequiredTables: new Set(['budgets']),

  ownedOrPublicTables: new Map([
${ownedOrPublic.map((t) => `    ['${t.table}', { ownerColumn: '${t.ownerColumn}' }],`).join('\n')}
  ]),

  inheritedSecurityTables: new Map([
${inherited.map((t) => `    ['${t.table}', { parentTable: '${t.parent}', fkColumn: '${t.fkColumn}' }],`).join('\n')}
  ]),

  publicTables: new Set([
${publicTables.map((t) => `    '${t}',`).join('\n')}
  ]),

  // Tables needing manual review (no security anchor found)
  unknownTables: [
${unknown.map((t) => `    '${t}',`).join('\n')}
  ],
};
`;
}

/**
 * Print analysis summary
 */
function printSummary(schema: SchemaAnalysis): void {
  const bySecurity = new Map<SecurityModel, TableSecurityInfo[]>();

  for (const info of schema.security.values()) {
    const list = bySecurity.get(info.securityModel) || [];
    list.push(info);
    bySecurity.set(info.securityModel, list);
  }

  console.log('\n🔍 Schema Security Analysis');
  console.log('═'.repeat(70));
  console.log(`📊 Total tables analyzed: ${schema.tables.size}`);
  console.log('');

  const order: SecurityModel[] = [
    'budget-scoped',
    'user-scoped',
    'owned-or-public',
    'inherited',
    'public',
    'unknown',
  ];

  const icons: Record<SecurityModel, string> = {
    'budget-scoped': '💰',
    'user-scoped': '👤',
    'owned-or-public': '🔓',
    inherited: '🔗',
    public: '🌐',
    unknown: '❓',
  };

  for (const model of order) {
    const tables = bySecurity.get(model) || [];
    if (tables.length === 0) continue;

    console.log(`${icons[model]} ${model.toUpperCase()} (${tables.length})`);
    console.log('─'.repeat(70));

    for (const info of tables.sort((a, b) =>
      a.tableName.localeCompare(b.tableName),
    )) {
      const confidence =
        info.confidence === 'high'
          ? '✓'
          : info.confidence === 'medium'
            ? '~'
            : '?';
      const column = info.securityColumn
        ? ` [${info.securityColumn}]`
        : info.ownerColumn
          ? ` [${info.ownerColumn}]`
          : '';
      const path = info.pathToAnchor
        ? ` via ${info.pathToAnchor.join(' → ')}`
        : '';

      console.log(`  ${confidence} ${info.tableName}${column}${path}`);
    }
    console.log('');
  }
}

/**
 * Print detailed JSON output
 */
function printJson(schema: SchemaAnalysis): void {
  const output = {
    generatedAt: new Date().toISOString(),
    tableCount: schema.tables.size,
    security: Object.fromEntries(schema.security),
    relationships: Object.fromEntries(
      [...schema.relationships].map(([k, v]) => [k, [...v]]),
    ),
  };
  console.log(JSON.stringify(output, null, 2));
}

// ============================================================================
// SECTION 6: EXPORTS FOR SCANNER INTEGRATION
// ============================================================================

/**
 * Load and analyze schema, returning configuration object
 */
export async function analyzeSchema(
  connectionString: string,
): Promise<SchemaAnalysis> {
  const sql = postgres(connectionString);

  try {
    const schema = await loadSchema(sql);
    analyzeTableSecurity(schema);
    return schema;
  } finally {
    await sql.end();
  }
}

/**
 * Get scanner-compatible configuration from schema analysis
 */
export function getSecurityConfig(schema: SchemaAnalysis): {
  budgetScopedTables: Set<string>;
  userScopedTables: Set<string>;
  ownedOrPublicTables: Map<
    string,
    { ownerColumn: string; authFunction?: string }
  >;
  inheritedSecurityTables: Map<
    string,
    { parentTable: string; fkColumn: string }
  >;
  publicTables: Set<string>;
} {
  const budgetScopedTables = new Set<string>();
  const userScopedTables = new Set<string>();
  const ownedOrPublicTables = new Map<string, { ownerColumn: string }>();
  const inheritedSecurityTables = new Map<
    string,
    { parentTable: string; fkColumn: string }
  >();
  const publicTables = new Set<string>();

  for (const [tableName, info] of schema.security) {
    switch (info.securityModel) {
      case 'budget-scoped':
        budgetScopedTables.add(tableName);
        break;
      case 'user-scoped':
        userScopedTables.add(tableName);
        break;
      case 'owned-or-public':
        if (info.ownerColumn) {
          ownedOrPublicTables.set(tableName, {
            ownerColumn: info.ownerColumn,
          });
        }
        break;
      case 'inherited':
        if (info.inheritedVia) {
          const table = schema.tables.get(tableName);
          const directParent = table?.foreignKeys.find(
            (fk) => fk.columnName === info.inheritedVia,
          )?.referencedTable;
          if (directParent) {
            inheritedSecurityTables.set(tableName, {
              parentTable: directParent,
              fkColumn: info.inheritedVia,
            });
          }
        }
        break;
      case 'public':
        publicTables.add(tableName);
        break;
    }
  }

  return {
    budgetScopedTables,
    userScopedTables,
    ownedOrPublicTables,
    inheritedSecurityTables,
    publicTables,
  };
}

// ============================================================================
// SECTION 7: CLI
// ============================================================================

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  const outputJson = args.includes('--output') && args.includes('json');
  const generateConfig = args.includes('--generate-config');

  // Get database URL from environment or default to local
  const databaseUrl =
    process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';

  console.log(
    `\n📊 Connecting to: ${databaseUrl.replace(/:[^:@]+@/, ':***@')}`,
  );

  const sql = postgres(databaseUrl);

  try {
    // Test connection
    await sql`SELECT 1`;
    console.log('✓ Connected\n');

    // Load and analyze schema
    const schema = await loadSchema(sql);
    analyzeTableSecurity(schema);

    if (outputJson) {
      printJson(schema);
    } else if (generateConfig) {
      console.log(generateScannerConfig(schema));
    } else {
      printSummary(schema);

      // Print config generation hint
      console.log('═'.repeat(70));
      console.log('💡 To generate scanner config:');
      console.log(
        '   bun scripts/security/schema-analyzer.ts --generate-config > config.ts',
      );
    }
  } catch (error) {
    console.error('❌ Error:', (error as Error).message);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

// Run if executed directly
if (import.meta.main) {
  main();
}
