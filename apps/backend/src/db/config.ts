import postgres from 'postgres'; // v3.4.7
import { Connector } from '@google-cloud/cloud-sql-connector';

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

// Setup Cloud SQL connection using official Google Cloud SQL Connector
// Uses startLocalProxy() method for compatibility with postgres.js (unsupported driver)
// This method is documented as the correct approach for drivers not in the supported list (pg, mysql2, tedious)
const setupCloudSQLConnection = async (): Promise<postgres.Options<Record<string, never>>> => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // Parse connection string to extract instance connection name and database
  // Format: postgresql://IAM_USERNAME@/DATABASE?host=/cloudsql/PROJECT:REGION:INSTANCE
  const databaseMatch = connectionString.match(/@\/([^?]+)/);
  if (!databaseMatch) {
    throw new Error(
      'Invalid DATABASE_URL format for Cloud SQL. Expected: postgresql://USER@/DATABASE?host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const database = databaseMatch[1];

  // Extract IAM username (format: SERVICE_ACCOUNT without .gserviceaccount.com)
  // Example: your-firebase-app@appspot.gserviceaccount.com → your-firebase-app@appspot
  const usernameMatch = connectionString.match(/^postgresql:\/\/(.+)@\//);
  if (!usernameMatch) {
    throw new Error('DATABASE_URL must include IAM username for Cloud SQL');
  }
  const iamUser = decodeURIComponent(usernameMatch[1]);

  // Extract instance connection name from host parameter
  // Format: host=/cloudsql/PROJECT:REGION:INSTANCE
  const hostMatch = connectionString.match(/[?&]host=(\/cloudsql\/[^&]+)/);
  if (!hostMatch) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const socketPath = decodeURIComponent(hostMatch[1]);

  // Convert socket path to instance connection name
  // /cloudsql/my-project:us-central1:my-instance → my-project:us-central1:my-instance
  const instanceConnectionName = socketPath.replace('/cloudsql/', '');

  console.log('[Cloud SQL] Initializing connection with official connector...');
  console.log('  - Instance:', instanceConnectionName);
  console.log('  - Database:', database);
  console.log('  - IAM User:', iamUser);
  console.log('  - Auth Type: IAM (automatic token refresh)');
  console.log('  - Driver: postgres.js (via startLocalProxy)');

  // Create connector instance (reuse if already created)
  if (!connector) {
    connector = new Connector();
  }

  // Start local proxy for postgres.js (unsupported driver)
  // This creates a local proxy server that postgres.js can connect to using standard host/port
  // The connector handles IAM authentication, token refresh, and TLS encryption internally
  // Official docs: https://github.com/GoogleCloudPlatform/cloud-sql-nodejs-connector#usage-for-unsupported-drivers
  const proxyOptions = await connector.startLocalProxy({
    instanceConnectionName,
    authType: 'IAM',
  });

  console.log('  - Proxy Host:', proxyOptions.host);
  console.log('  - Proxy Port:', proxyOptions.port);
  console.log('[Cloud SQL] Local proxy started successfully');

  // Return postgres configuration using the local proxy
  // The proxy handles all IAM authentication and token management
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
    // For Cloud SQL, use official connector with IAM auth via local proxy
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
