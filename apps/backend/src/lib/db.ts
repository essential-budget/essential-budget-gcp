/**
 * PostgreSQL Database Connection Module
 *
 * Provides a centralized database connection for the application
 * Using the modern 'postgres' package instead of 'pg'
 */

import postgres from 'postgres';

// Define proper types for postgres package parameters
type PostgresParameter = string | number | boolean | null | undefined | Date | Buffer;

// Create connection using postgres package
const sql = postgres(process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev', {
  max: 20, // Maximum number of connections in pool
  idle_timeout: 30, // seconds
  connect_timeout: 2, // seconds
  onnotice: () => {}, // Suppress notices
});

// Log connection on startup
console.log('📊 Database: Connected to PostgreSQL');

// Export database query interface compatible with existing code
export const db = {
  query: async <T = Record<string, unknown>>(
    text: string,
    params?: PostgresParameter[]
  ): Promise<{ rows: T[], rowCount: number }> => {
    try {
      if (params && params.length > 0) {
        // postgres package accepts parameters in array format
        // unsafe method is used for parameterized queries with $1, $2 placeholders
        const result = await sql.unsafe(text, params as Parameters<typeof sql.unsafe>[1]) as T[];
        return {
          rows: result,
          rowCount: result.length
        };
      } else {
        // Simple query without parameters
        const result = await sql.unsafe(text) as T[];
        return {
          rows: result,
          rowCount: result.length
        };
      }
    } catch (error) {
      console.error('❌ Database query error:', error);
      throw error;
    }
  },

  // End all connections (for graceful shutdown)
  end: async () => {
    await sql.end();
  }
};

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  await sql.end();
});

process.on('SIGINT', async () => {
  await sql.end();
});