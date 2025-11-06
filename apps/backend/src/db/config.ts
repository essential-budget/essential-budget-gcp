import postgres from 'postgres'; // v3.4.7
import { Connector } from '@google-cloud/cloud-sql-connector';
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

// Global connector instance (reused across connections)
let connector: Connector | null = null;

// Setup Cloud SQL connection via Unix socket (Cloud Run) or local proxy (dev)
const setupCloudSQLConnection = async (): Promise<postgres.Options<Record<string, never>>> => {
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

  // Extract socket path or instance connection name
  const hostMatch = connectionString.match(/[?&]host=(\/cloudsql\/[^&]+)/);
  if (!hostMatch) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const socketPath = decodeURIComponent(hostMatch[1]);

  // Check if Unix socket exists (Cloud Run environment)
  // In Cloud Run, /cloudsql directory is mounted by Cloud SQL proxy
  const unixSocketDir = socketPath;
  const isCloudRun = existsSync('/cloudsql');

  if (isCloudRun) {
    // Cloud Run: Use Unix socket directly with IAM authentication
    // The built-in Cloud SQL proxy handles token generation automatically
    console.log('[Cloud SQL] Connecting via Cloud Run Unix socket');
    console.log('  - Socket Path:', unixSocketDir);
    console.log('  - Database:', database);
    console.log('  - IAM User:', iamUser);
    console.log('  - Auth Type: IAM (Cloud Run automatic)');

    return {
      host: unixSocketDir,
      database,
      user: iamUser,
      max: poolSize,
      idle_timeout: 20,
      connect_timeout: 60,
      max_lifetime: 60 * 30,
      ssl: false, // Not needed for Unix socket
      prepare: true,
      transform: { undefined: null },
      debug: process.env.NODE_ENV === 'development',
      onnotice: () => {},
    };
  } else {
    // Local development: Use connector library to start local proxy
    const instanceConnectionName = socketPath.replace('/cloudsql/', '');

    console.log('[Cloud SQL] Initializing connection with connector library');
    console.log('  - Instance:', instanceConnectionName);
    console.log('  - Database:', database);
    console.log('  - IAM User:', iamUser);
    console.log('  - Auth Type: IAM (automatic token refresh)');
    console.log('  - Driver: postgres.js (via startLocalProxy)');

    // Create connector instance (reuse if already created)
    if (!connector) {
      connector = new Connector();
    }

    // Start local proxy for postgres.js
    const proxyOptions = await connector.startLocalProxy({
      instanceConnectionName,
      authType: 'IAM',
    });

    console.log('  - Proxy Host:', proxyOptions.host);
    console.log('  - Proxy Port:', proxyOptions.port);
    console.log('[Cloud SQL] Local proxy started successfully');

    return {
      host: proxyOptions.host,
      port: proxyOptions.port,
      database,
      user: iamUser,
      max: poolSize,
      idle_timeout: 20,
      connect_timeout: 120, // Increased for IAM auth setup
      max_lifetime: 60 * 30,
      ssl: false, // Not needed - connector handles encryption
      prepare: true,
      transform: { undefined: null },
      debug: process.env.NODE_ENV === 'development',
      onnotice: () => {},
    };
  }
};

// Initialize connection config
const connectionConfig = await (async (): Promise<
  postgres.Options<Record<string, never>>
> => {
  if (isLocalhost) {
    // For localhost, use simple connection string
    console.log('[Database] Connecting to localhost PostgreSQL');
    const dbMatch = connectionString!.match(/\/([^?]+)/);
    return {
      host: 'localhost',
      port: 5432,
      database: dbMatch?.[1] || 'my_eb_app_dev',
      max: poolSize,
      idle_timeout: 20,
      connect_timeout: 60,
      max_lifetime: 60 * 30,
      ssl: false,
      prepare: true,
      transform: { undefined: null },
      debug: process.env.NODE_ENV === 'development',
      onnotice: () => {},
    };
  } else {
    // For Cloud SQL, detect environment and use appropriate connection method
    return await setupCloudSQLConnection();
  }
})();

// Create postgres instance
export const sql = postgres(connectionConfig);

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
  if (connector) {
    connector.close();
  }
  console.log('PostgreSQL connection closed');
}
