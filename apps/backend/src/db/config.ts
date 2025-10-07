import postgres from 'postgres'; // v3.4.7
import { GoogleAuth } from 'google-auth-library';

// Database connection configuration
const connectionString = process.env.DATABASE_URL;

// Determine if we're connecting to localhost (local development)
const isLocalhost = connectionString?.includes('localhost') || connectionString?.includes('127.0.0.1');

// Optimized postgres v3.4.7 configuration for performance
// DB_POOL_SIZE environment variable allows configuring pool size without code changes
// Recommended: 10 for beta (Cloud SQL 628 MB RAM), scale up as needed
const poolSize = parseInt(process.env.DB_POOL_SIZE || '10', 10);

// OAuth token cache for IAM authentication
let cachedToken: { token: string; expiry: number } | null = null;

// Get OAuth token for Cloud SQL IAM authentication
async function getIAMToken(): Promise<string> {
  const now = Date.now();

  // Return cached token if it's still valid (with 5 minute buffer)
  if (cachedToken && cachedToken.expiry > now + 5 * 60 * 1000) {
    return cachedToken.token;
  }

  // Fetch new token with Cloud SQL IAM authentication scope
  // This specific scope is required for IAM database authentication
  // See: https://cloud.google.com/sql/docs/postgres/iam-authentication
  const auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/sqlservice.login'],
  });

  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();

  if (!tokenResponse.token) {
    throw new Error('Failed to get OAuth access token for Cloud SQL IAM authentication');
  }

  // Cache token (tokens typically expire after 1 hour)
  cachedToken = {
    token: tokenResponse.token,
    expiry: now + 55 * 60 * 1000, // Refresh after 55 minutes
  };

  console.log('[Cloud SQL IAM] OAuth token refreshed');
  return tokenResponse.token;
}

// Parse DATABASE_URL and setup Cloud SQL connection with IAM authentication
const setupCloudSQLConnection = async (): Promise<postgres.Options<Record<string, never>>> => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // Extract database name (everything after @/ and before ?)
  const databaseMatch = connectionString.match(/@\/([^?]+)/);
  if (!databaseMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected: postgresql://USER@/DATABASE?host=...');
  }
  const database = databaseMatch[1];

  // Extract username (everything after :// and before @/)
  const usernameMatch = connectionString.match(/^postgresql:\/\/([^@]+)@\//);
  if (!usernameMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected: postgresql://USER@/DATABASE?host=...');
  }
  const username = decodeURIComponent(usernameMatch[1]);

  // Extract unix socket path from host parameter
  // Format: host=/cloudsql/PROJECT:REGION:INSTANCE
  const hostMatch = connectionString.match(/[?&]host=(\/cloudsql\/[^&]+)/);
  if (!hostMatch) {
    throw new Error('Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE');
  }
  const socketPath = decodeURIComponent(hostMatch[1]);

  // Get OAuth token for IAM authentication
  const token = await getIAMToken();

  // PostgreSQL requires the .s.PGSQL.5432 suffix for unix socket files
  // Cloud SQL mounts the socket at /cloudsql/INSTANCE_CONNECTION_NAME/.s.PGSQL.5432
  const fullSocketPath = `${socketPath}/.s.PGSQL.5432`;

  console.log('[Cloud SQL IAM] Connecting via unix socket with IAM authentication');
  console.log('  - Socket path:', fullSocketPath);
  console.log('  - Database:', database);
  console.log('  - Username:', username);
  console.log('  - Token length:', token.length);

  return {
    path: fullSocketPath,  // Full socket path including .s.PGSQL.5432
    database,
    user: username,
    password: token,
  };
};

// Initialize connection - use top-level await (ES modules)
console.log('[DB CONFIG] DATABASE_URL:', connectionString);
console.log('[DB CONFIG] isLocalhost:', isLocalhost);

let connectionConfig: string | postgres.Options<Record<string, never>>;
if (isLocalhost) {
  console.log('[DB CONFIG] Using localhost connection string');
  connectionConfig = connectionString!;
} else {
  try {
    console.log('[Cloud SQL IAM] Initializing connection...');
    connectionConfig = await setupCloudSQLConnection();
    console.log('[Cloud SQL IAM] Connection config initialized successfully');
  } catch (error) {
    console.error('[Cloud SQL IAM] FATAL: Failed to initialize connection:', error);
    throw error;
  }
}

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
  // - Cloud SQL unix socket: SSL DISABLED (Cloud SQL Auth Proxy already encrypts)
  // Important: For IAM auth over unix sockets, use sslmode=disable
  // The proxy handles TLS 1.3 encryption, adding SSL causes connection issues
  // See: https://cloud.google.com/sql/docs/postgres/known-issues
  ssl: false,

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