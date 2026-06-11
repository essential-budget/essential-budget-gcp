import postgres from 'postgres'; // v3.4.7
import { existsSync } from 'fs';

// Database connection configuration
const connectionString = process.env.DATABASE_URL;

// Determine if we're connecting to localhost (local development)
const isLocalhost =
  connectionString?.includes('localhost') ||
  connectionString?.includes('127.0.0.1');

// Optimized postgres v3.4.7 configuration for performance
// DB_POOL_SIZE environment variable allows configuring pool size without code changes
// Recommended: 10 for beta (Cloud SQL 628 MB RAM), scale up as needed
const poolSize = parseInt(process.env.DB_POOL_SIZE || '10', 10);

// Get IAM access token from GCP metadata server (works in Cloud Run/Cloud Run Jobs)
// This is simpler than google-auth-library and bundles correctly with Bun
async function getAccessToken(): Promise<string> {
  const metadataUrl =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

  console.log('[IAM Auth] Fetching access token from metadata server...');

  const response = await globalThis.fetch(metadataUrl, {
    headers: { 'Metadata-Flavor': 'Google' },
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(
      '[IAM Auth] Failed to get token:',
      response.status,
      errorText,
    );
    throw new Error(
      `Failed to get access token: ${response.status} ${response.statusText}`,
    );
  }

  const data = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };
  console.log(
    `[IAM Auth] Got token (expires in ${data.expires_in}s, length: ${data.access_token.length})`,
  );
  return data.access_token;
}

// Setup Cloud SQL connection via Unix socket (Cloud Run only)
const setupCloudSQLConnection = (): postgres.Options<Record<string, never>> => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // Parse connection string to extract components
  // Format: postgresql://IAM_USERNAME@/DATABASE?host=/cloudsql/PROJECT:REGION:INSTANCE
  const databaseMatch = connectionString.match(/@\/([^?]+)/);
  if (!databaseMatch) {
    throw new Error(
      'Invalid DATABASE_URL format for Cloud SQL. Expected: postgresql://USER@/DATABASE?host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const database = databaseMatch[1];

  // Extract IAM username
  const usernameMatch = connectionString.match(/^postgresql:\/\/(.+)@\//);
  if (!usernameMatch) {
    throw new Error('DATABASE_URL must include IAM username for Cloud SQL');
  }
  const iamUser = decodeURIComponent(usernameMatch[1]);

  // Extract socket path
  const hostMatch = connectionString.match(/[?&]host=(\/cloudsql\/[^&]+)/);
  if (!hostMatch) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const socketPath = decodeURIComponent(hostMatch[1]);

  // Verify we're on Cloud Run (Unix socket exists)
  if (!existsSync('/cloudsql')) {
    console.error('❌ Cloud SQL Unix socket directory (/cloudsql) not found.');
    console.error(
      '   If running in Cloud Run, ensure --add-cloudsql-instances is set.',
    );
    // We don't throw here to allow the app to start for non-DB endpoints (like geolocation)
    // Database connections will fail when attempted.
  }

  // PostgreSQL requires the .s.PGSQL.5432 suffix for unix socket files
  // Cloud SQL mounts the socket at /cloudsql/INSTANCE_CONNECTION_NAME/.s.PGSQL.5432
  const fullSocketPath = `${socketPath}/.s.PGSQL.5432`;

  // Cloud Run: Use Unix socket with IAM authentication
  // IAM tokens are fetched dynamically from the GCP metadata server
  console.log('[Cloud SQL] Connecting via Cloud Run Unix socket with IAM');
  console.log('  - Socket Path:', fullSocketPath);
  console.log('  - Database:', database);
  console.log('  - IAM User:', iamUser);
  console.log('  - Auth Type: IAM (token-based)');

  return {
    path: fullSocketPath, // Use 'path' for Unix sockets, not 'host'
    database,
    user: iamUser,
    // IAM authentication: password is an async function that returns access token
    password: getAccessToken,
    max: poolSize,
    // 60-120s keeps a couple of warm connections at low traffic; the old 20s
    // recycled aggressively and every re-open pays the IAM token fetch (B-M6)
    idle_timeout: 90,
    connect_timeout: 60,
    max_lifetime: 60 * 30, // 30 minutes for production
    ssl: false, // SSL not needed for Unix sockets (local IPC already secure)
    prepare: true,
    transform: { undefined: null },
    debug: process.env.NODE_ENV === 'development',
    onnotice: () => {},
    // Ensure timestamps are interpreted in UTC to avoid timezone double-conversion.
    // Timeouts (B-M6): with a small pool serving up to 80
    // concurrent requests, one runaway query or stuck transaction can queue
    // the whole instance; these are the tail-latency backstops.
    connection: {
      timezone: 'UTC',
      statement_timeout: 30000,
      idle_in_transaction_session_timeout: 15000,
    },
  };
};

// Initialize connection config
let connectionConfig:
  | [string, postgres.Options<Record<string, never>>]
  | [postgres.Options<Record<string, never>>];

if (isLocalhost) {
  // For localhost, use connection string + options (original working config)
  console.log('[Database] Connecting to localhost PostgreSQL');
  connectionConfig = [
    connectionString!,
    {
      max: poolSize,
      idle_timeout: 20,
      connect_timeout: 60,
      max_lifetime: 60 * 60 * 24, // 24 hours for dev (prevents negative timeout warnings)
      ssl: false,
      prepare: true,
      transform: { undefined: null },
      debug: process.env.NODE_ENV === 'development',
      onnotice: () => {},
      // Ensure timestamps are interpreted in UTC to avoid timezone
      // double-conversion. Same timeout backstops as production (B-M6) so
      // dev/CI surface the same failures prod would.
      connection: {
        timezone: 'UTC',
        statement_timeout: 30000,
        idle_in_transaction_session_timeout: 15000,
      },
    },
  ];
} else {
  // For Cloud Run, use Unix socket with IAM authentication
  console.log('[Cloud SQL] Initializing IAM connection...');
  const cloudSqlConfig = setupCloudSQLConnection();
  connectionConfig = [cloudSqlConfig];
  console.log('[Cloud SQL] IAM connection config initialized successfully');
}

// Create postgres instance
export const sql = postgres(
  ...(connectionConfig as Parameters<typeof postgres>),
);

// Helper for transactions
export async function transaction<T>(
  fn: (sql: postgres.TransactionSql) => Promise<T>,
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
