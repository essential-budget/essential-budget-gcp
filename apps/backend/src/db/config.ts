import postgres from 'postgres'; // v3.4.7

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

// Parse DATABASE_URL and setup Cloud SQL connection
const setupCloudSQLConnection = ():
  | postgres.Options<Record<string, never>>
  | [string, postgres.Options<Record<string, never>>] => {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  // For IAM authentication with unix socket, no password is required
  // For TCP connections, DATABASE_PASSWORD is required
  const password = process.env.DATABASE_PASSWORD;

  // Check if this is a TCP connection (has @host:port format)
  // Format: postgresql://USER@HOST:PORT/DATABASE
  const tcpMatch = connectionString.match(
    /^postgresql:\/\/([^@]+)@([^:/]+):(\d+)\/([^?]+)/,
  );
  if (tcpMatch) {
    const [, username, host, port, database] = tcpMatch;

    console.log('[Cloud SQL] Connecting via TCP (private IP)');
    console.log('  - Host:', host);
    console.log('  - Port:', port);
    console.log('  - Database:', database);
    console.log('  - Username:', decodeURIComponent(username));
    console.log('  - Password configured:', password ? 'yes' : 'no');

    // For TCP connections, password is required
    if (!password) {
      throw new Error(
        'DATABASE_PASSWORD environment variable is required for TCP connections',
      );
    }

    // For TCP connections, use connection string with password injected
    const connectionStringWithPassword = `postgresql://${username}:${encodeURIComponent(
      password,
    )}@${host}:${port}/${database}`;

    return [
      connectionStringWithPassword,
      {
        max: poolSize,
        idle_timeout: 20,
        connect_timeout: 120, // Increased for production migrations via Cloud SQL Proxy
        max_lifetime: 60 * 30,
        ssl: false, // Not needed for private IP within VPC
        prepare: true,
        transform: { undefined: null },
        debug: process.env.NODE_ENV === 'development',
        onnotice: () => {},
      },
    ];
  }

  // Fall back to unix socket connection parsing
  // Extract database name (either after @/ or after ///)
  let database: string;
  let username: string | undefined;

  // Check if username is provided: postgresql://USER@/DATABASE
  const databaseWithUserMatch = connectionString.match(/@\/([^?]+)/);
  if (databaseWithUserMatch) {
    database = databaseWithUserMatch[1];
    // Extract username (everything after :// and before @/)
    const usernameMatch = connectionString.match(/^postgresql:\/\/([^@]+)@\//);
    if (usernameMatch) {
      username = decodeURIComponent(usernameMatch[1]);
    }
  } else {
    // No username: postgresql:///DATABASE (IAM authentication)
    const databaseNoUserMatch = connectionString.match(/^postgresql:\/\/\/([^?]+)/);
    if (!databaseNoUserMatch) {
      throw new Error(
        'Invalid DATABASE_URL format. Expected: postgresql://USER@HOST:PORT/DATABASE, postgresql://USER@/DATABASE?host=..., or postgresql:///DATABASE?host=...',
      );
    }
    database = databaseNoUserMatch[1];
    username = undefined; // IAM identity will be used automatically
  }

  // Extract unix socket path from host parameter
  // Format: host=/cloudsql/PROJECT:REGION:INSTANCE
  const hostMatch = connectionString.match(/[?&]host=(\/cloudsql\/[^&]+)/);
  if (!hostMatch) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected host=/cloudsql/PROJECT:REGION:INSTANCE',
    );
  }
  const socketPath = decodeURIComponent(hostMatch[1]);

  // PostgreSQL requires the .s.PGSQL.5432 suffix for unix socket files
  // Cloud SQL mounts the socket at /cloudsql/INSTANCE_CONNECTION_NAME/.s.PGSQL.5432
  const fullSocketPath = `${socketPath}/.s.PGSQL.5432`;

  console.log('[Cloud SQL] Connecting via unix socket');
  console.log('  - Socket path:', fullSocketPath);
  console.log('  - Database:', database);
  console.log('  - Username:', username || '(auto-detected from service account)');
  console.log('  - Authentication:', password ? 'password' : 'IAM (passwordless)');

  return {
    path: fullSocketPath, // Full socket path including .s.PGSQL.5432
    database,
    user: username, // undefined for IAM (auto-derived from service account)
    password: password || undefined, // Undefined for IAM authentication
    // Connection pool and timeout options
    max: poolSize,
    idle_timeout: 20,
    connect_timeout: 60, // Increased for production migrations via Cloud SQL Proxy
    max_lifetime: 60 * 30,
    ssl: false, // Disabled for unix socket (encrypted by Cloud SQL)
    prepare: true,
    transform: {
      undefined: null,
    },
    debug: process.env.NODE_ENV === 'development',
    onnotice: () => {},
  } as const;
};

let connectionConfig:
  | [string, postgres.Options<Record<string, never>>]
  | [postgres.Options<Record<string, never>>];
if (isLocalhost) {
  // For localhost, use connection string + options
  connectionConfig = [
    connectionString!,
    {
      max: poolSize,
      idle_timeout: 20,
      connect_timeout: 60, // Increased for production migrations via Cloud SQL Proxy
      max_lifetime: 60 * 30,
      ssl: false,
      prepare: true,
      transform: { undefined: null },
      debug: process.env.NODE_ENV === 'development',
      onnotice: () => {},
    },
  ];
} else {
  console.log('[Cloud SQL] Initializing connection...');
  const cloudSqlConfig = setupCloudSQLConnection();

  // Handle both return types: [string, options] or [options]
  if (Array.isArray(cloudSqlConfig)) {
    // TCP connection: [connectionString, options]
    connectionConfig = cloudSqlConfig;
  } else {
    // Unix socket connection: options only
    connectionConfig = [cloudSqlConfig];
  }
  console.log('[Cloud SQL] Connection config initialized successfully');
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
