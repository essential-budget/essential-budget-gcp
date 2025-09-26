import postgres from 'postgres'; // v3.4.7

// Direct connection to Cloud SQL instance
const connectionString = process.env.DATABASE_URL ||
  `postgresql://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_HOST}/${process.env.DB_NAME}?sslmode=require`;

// Optimized postgres v3.4.7 configuration for performance
export const sql = postgres(connectionString, {
  max: 25, // Connection pool size for Cloud Run
  idle_timeout: 20,
  connect_timeout: 10,
  ssl: 'require', // v3.4.x recommends this over sslmode in URL

  // Performance optimizations
  prepare: true, // Use prepared statements
  types: {
    bigint: postgres.BigInt,
  },

  // Transform for consistent date handling
  transform: {
    undefined: null, // Convert undefined to null
    ...postgres.camel, // Optional: camelCase transformation
  },

  debug: process.env.NODE_ENV === 'development',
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