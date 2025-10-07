import postgres from 'postgres'; // v3.4.7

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

// For Cloud SQL IAM authentication via unix socket, use object config
// instead of URL string to avoid parsing issues with @ in service account email
const getConnectionConfig = (): string | postgres.Options<any> => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // If it's a simple localhost connection, use the URL string directly
  if (isLocalhost) {
    return connectionString;
  }

  // For Cloud SQL unix socket with IAM auth, manually parse the connection string
  // Expected format: postgresql://USER@/DATABASE?host=/cloudsql/CONNECTION
  // We can't use new URL() because the format (USER@/DATABASE) is non-standard

  // Extract username (everything after :// and before @/)
  const usernameMatch = connectionString.match(/^postgresql:\/\/([^@]+)@\//);
  if (!usernameMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected: postgresql://USER@/DATABASE?host=...');
  }
  const username = decodeURIComponent(usernameMatch[1]);

  // Extract database name (everything after @/ and before ?)
  const databaseMatch = connectionString.match(/@\/([^?]+)/);
  if (!databaseMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected: postgresql://USER@/DATABASE?host=...');
  }
  const database = databaseMatch[1];

  // Extract host from query string
  const hostMatch = connectionString.match(/[?&]host=([^&]+)/);
  const host = hostMatch ? decodeURIComponent(hostMatch[1]) : undefined;

  return {
    host,
    database,
    username,
    // No password for IAM authentication
  } as postgres.Options<any>;
};

export const sql = postgres(getConnectionConfig() as any, {
  max: poolSize, // Connection pool size (configurable via DB_POOL_SIZE env var)
  idle_timeout: 20,
  connect_timeout: 10,
  max_lifetime: 60 * 30, // Close connections after 30 minutes (prevents stale connections)
  // SSL configuration:
  // - Local development (localhost): no SSL needed
  // - Cloud SQL via proxy (localhost:5433): no SSL needed (proxy handles encryption)
  // - Production Cloud Run: SSL required (unix socket connection)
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
  console.log('PostgreSQL connection closed');
}