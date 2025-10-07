import postgres from 'postgres'; // v3.4.7
import { Connector, AuthTypes } from '@google-cloud/cloud-sql-connector';

// Database connection configuration
// For Cloud SQL IAM auth, we need to use connection options instead of URL
// because service account emails contain @ which breaks URL parsing
const connectionString = process.env.DATABASE_URL;

// Determine if we're connecting to localhost (local development)
const isLocalhost = connectionString?.includes('localhost') || connectionString?.includes('127.0.0.1');

// Optimized postgres v3.4.7 configuration for performance
// DB_POOL_SIZE environment variable allows configuring pool size without code changes
// Recommended: 10 for beta (Cloud SQL 628 MB RAM), scale up as needed
const poolSize = parseInt(process.env.DB_POOL_SIZE || '10', 10);

// Cloud SQL Connector for IAM authentication
let connector: Connector | null = null;

// For Cloud SQL IAM authentication via unix socket, use Cloud SQL Connector
// which automatically handles OAuth token management
const getConnectionConfig = async (): Promise<string | postgres.Options<Record<string, never>>> => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // If it's a simple localhost connection, use the URL string directly
  if (isLocalhost) {
    return connectionString;
  }

  // For Cloud SQL unix socket with IAM auth, use Cloud SQL Connector
  // Expected format: postgresql://USER@/DATABASE?host=/cloudsql/CONNECTION
  // Extract the connection name from the host parameter

  // Extract database name (everything after @/ and before ?)
  const databaseMatch = connectionString.match(/@\/([^?]+)/);
  if (!databaseMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected: postgresql://USER@/DATABASE?host=...');
  }
  const database = databaseMatch[1];

  // Extract connection name from host parameter
  // Format: /cloudsql/PROJECT:REGION:INSTANCE -> PROJECT:REGION:INSTANCE
  const hostMatch = connectionString.match(/[?&]host=\/cloudsql\/([^&]+)/);
  if (!hostMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE');
  }
  const instanceConnectionName = decodeURIComponent(hostMatch[1]);

  // Initialize connector if not already initialized
  if (!connector) {
    connector = new Connector();
  }

  // Get connection options from Cloud SQL Connector
  // This automatically handles IAM authentication and token refresh
  const clientOpts = await connector.getOptions({
    instanceConnectionName,
    authType: AuthTypes.IAM,
  });

  return {
    ...clientOpts,
    database,
  };
};

// Initialize connection - use top-level await (ES modules)
const connectionConfig = isLocalhost
  ? connectionString!
  : await getConnectionConfig();

// TypeScript has trouble with the union type here, but both string and Options are valid
// This is safe because postgres() has overloads for both string and Options
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const sql = postgres(connectionConfig as any, {
  max: poolSize, // Connection pool size (configurable via DB_POOL_SIZE env var)
  idle_timeout: 20,
  connect_timeout: 10,
  max_lifetime: 60 * 30, // Close connections after 30 minutes (prevents stale connections)
  // SSL configuration:
  // - Local development (localhost): no SSL needed
  // - Cloud SQL via proxy (localhost:5433): no SSL needed (proxy handles encryption)
  // - Production Cloud Run: SSL handled by Cloud SQL Connector
  ssl: isLocalhost ? false : 'require',

  // Performance optimizations
  prepare: true, // Use prepared statements
  types: {
    bigint: postgres.BigInt,
  },

  // Transform for consistent date handling
  transform: {
    undefined: null, // Convert undefined to null
    // Don't use camelCase transformation for now - it interferes with database column names
  },

  debug: process.env.NODE_ENV === 'development',

  // Handle connection errors gracefully
  onnotice: () => {}, // Suppress notices in development
});

// Helper for transactions
export async function transaction<T>(
  fn: (sql: postgres.TransactionSql) => Promise<T>
): Promise<T> {
  return sql.begin(fn) as Promise<T>;
}

// Helper to check database connection
export async function checkConnection(): Promise<boolean> {
  try {
    await sql`SELECT 1`;
    console.log('✅ PostgreSQL connection successful');
    return true;
  } catch (error) {
    console.error('❌ PostgreSQL connection failed:', error);
    return false;
  }
}

// Cleanup function for graceful shutdown
export async function closeConnection(): Promise<void> {
  await sql.end();
  if (connector) {
    connector.close();
    console.log('Cloud SQL Connector closed');
  }
  console.log('PostgreSQL connection closed');
}