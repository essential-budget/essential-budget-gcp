import { NextResponse } from 'next/server';
import { config, isCloudRun } from '@/lib/config/env';

/**
 * Health check endpoint for Cloud Run
 * Returns service status and environment information
 */
export async function GET() {
  const healthStatus = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
    service: {
      name: 'my-eb-app-backend',
      version: process.env.npm_package_version || 'unknown',
      isCloudRun: isCloudRun(),
    },
    runtime: {
      node: process.version,
      uptime: process.uptime(),
      memory: {
        used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
        total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      },
    },
    config: {
      port: config.port,
      firebase: {
        projectId: config.firebase.projectId,
        configured: !!config.firebase.projectId,
      },
      stripe: {
        configured: !!config.stripe.secretKey,
      },
      ai: {
        configured: !!config.ai.geminiApiKey,
      },
    },
  };

  return NextResponse.json(healthStatus, {
    status: 200,
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    },
  });
}