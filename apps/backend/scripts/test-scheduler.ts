#!/usr/bin/env bun
/* global fetch */

/**
 * Test script for Cloud Scheduler endpoints and service account authentication
 *
 * Usage:
 *   bun run scripts/test-scheduler.ts [command]
 *
 * Commands:
 *   health        - Check health of scheduler endpoints
 *   collect       - Test content collection endpoint
 *   process       - Test AI processing endpoint
 *   weekly        - Test weekly summary generation
 *   cleanup       - Test data cleanup endpoint
 *   config        - Show scheduler configuration
 *   gcloud        - Generate gcloud commands for creating jobs
 *   all           - Run all tests
 *
 * Environment:
 *   Set ADMIN_SCHEDULER_DEV_TOKEN in .env.local for authentication
 *   Set ADMIN_BACKEND_URL if not running on localhost:3000
 */

import { CloudSchedulerService } from '../src/services/CloudSchedulerService';

const ADMIN_BACKEND_URL =
  process.env.ADMIN_BACKEND_URL || 'http://localhost:3000';
const DEV_TOKEN =
  process.env.ADMIN_SCHEDULER_DEV_TOKEN || 'dev-scheduler-token';

// Color codes for console output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

function log(message: string, color: keyof typeof colors = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSection(title: string) {
  console.log();
  log('━'.repeat(60), 'blue');
  log(`  ${title}`, 'bright');
  log('━'.repeat(60), 'blue');
}

async function testEndpoint(
  name: string,
  path: string,
  method: 'GET' | 'POST' = 'POST',
): Promise<boolean> {
  log(`\n▶ Testing ${name}...`, 'cyan');

  try {
    const response = await fetch(`${ADMIN_BACKEND_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${DEV_TOKEN}`,
        'Content-Type': 'application/json',
      },
    });

    const data = (await response.json()) as Record<string, unknown>;

    if (response.ok) {
      log(`✓ ${name} - SUCCESS`, 'green');
      log(`  Status: ${response.status}`, 'green');

      // Show key metrics from response
      if (data.collected !== undefined) {
        log(`  Collected: ${data.collected}`, 'green');
      }
      if (data.processed !== undefined) {
        log(`  Processed: ${data.processed}`, 'green');
      }
      if (data.status) {
        log(`  Status: ${data.status}`, 'green');
      }
      if (data.duration) {
        log(`  Duration: ${data.duration}ms`, 'green');
      }

      return true;
    } else {
      log(`✗ ${name} - FAILED`, 'red');
      log(`  Status: ${response.status}`, 'red');
      log(`  Error: ${JSON.stringify(data, null, 2)}`, 'red');
      return false;
    }
  } catch (error) {
    log(`✗ ${name} - ERROR`, 'red');
    log(`  Error: ${error}`, 'red');
    return false;
  }
}

async function testHealth() {
  logSection('Health Check');
  return await testEndpoint(
    'Health Check',
    '/api/scheduled/market-intelligence/health',
    'GET',
  );
}

async function testCollect() {
  logSection('Content Collection');
  const success = await testEndpoint(
    'Content Collection',
    '/api/scheduled/market-intelligence/collect',
  );

  if (success) {
    log(
      '\n  Note: Collection requires API credentials configured in .env',
      'yellow',
    );
    log('  - YouTube API Key', 'yellow');
    log('  - Reddit Client ID/Secret/Refresh Token', 'yellow');
  }

  return success;
}

async function testProcess() {
  logSection('AI Processing');
  const success = await testEndpoint(
    'AI Processing',
    '/api/scheduled/market-intelligence/process',
  );

  if (success) {
    log('\n  Note: Processing requires Gemini API key configured', 'yellow');
  }

  return success;
}

async function testWeekly() {
  logSection('Weekly Summary');
  return await testEndpoint(
    'Weekly Summary',
    '/api/scheduled/market-intelligence/weekly-summary',
  );
}

async function testCleanup() {
  logSection('Data Cleanup');
  return await testEndpoint(
    'Data Cleanup',
    '/api/scheduled/market-intelligence/cleanup',
  );
}

function showConfig() {
  logSection('Scheduler Configuration');

  const scheduler = new CloudSchedulerService();
  const status = scheduler.getStatus();
  const validation = scheduler.validateConfiguration();

  log('\n📋 Configuration Status:', 'bright');
  log(
    `  Configured: ${status.configured ? '✓' : '✗'}`,
    status.configured ? 'green' : 'red',
  );
  log(
    `  Project ID: ${status.projectId || 'NOT SET'}`,
    status.projectId ? 'cyan' : 'red',
  );
  log(`  Location: ${status.location}`, 'cyan');
  log(
    `  Service URL: ${status.serviceUrl || 'NOT SET'}`,
    status.serviceUrl ? 'cyan' : 'red',
  );
  log(
    `  Service Account: ${status.serviceAccount || 'NOT SET'}`,
    status.serviceAccount ? 'cyan' : 'red',
  );

  if (!validation.valid) {
    log('\n⚠️  Configuration Issues:', 'yellow');
    validation.errors.forEach((error) => {
      log(`  - ${error}`, 'red');
    });
  }

  log('\n📅 Scheduled Jobs:', 'bright');
  status.jobs.forEach((job) => {
    log(`\n  ${job.name}`, 'cyan');
    log(`    Schedule: ${job.schedule}`, 'reset');
    log(`    Endpoint: ${job.endpoint}`, 'reset');
  });
}

function generateGcloudCommands() {
  logSection('GCloud Commands');

  const scheduler = new CloudSchedulerService();
  const commands = scheduler.generateGcloudCommands();

  log(
    '\n📝 Copy and run these commands to create Cloud Scheduler jobs:\n',
    'bright',
  );

  commands.forEach((cmd) => {
    if (cmd.startsWith('#')) {
      log(cmd, 'yellow');
    } else if (cmd === '') {
      console.log();
    } else {
      log(cmd, 'cyan');
    }
  });
}

async function runAllTests() {
  logSection('Running All Tests');

  const results = {
    health: await testHealth(),
    collect: await testCollect(),
    process: await testProcess(),
    weekly: await testWeekly(),
    cleanup: await testCleanup(),
  };

  logSection('Test Summary');

  let passed = 0;
  let failed = 0;

  Object.entries(results).forEach(([name, success]) => {
    if (success) {
      log(`  ✓ ${name}`, 'green');
      passed++;
    } else {
      log(`  ✗ ${name}`, 'red');
      failed++;
    }
  });

  console.log();
  log(
    `Total: ${passed} passed, ${failed} failed`,
    passed > failed ? 'green' : 'red',
  );

  return failed === 0;
}

async function checkServiceAccount() {
  logSection('Service Account Check');

  log('\n🔐 Testing Service Account Authentication...', 'cyan');

  // Try to call an endpoint without a token
  log('\n1. Testing without token...', 'yellow');
  try {
    const response = await fetch(
      `${ADMIN_BACKEND_URL}/api/scheduled/market-intelligence/health`,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      },
    );

    if (response.status === 401) {
      log('  ✓ Correctly rejected (401)', 'green');
    } else {
      log(`  ✗ Unexpected status: ${response.status}`, 'red');
    }
  } catch (error) {
    log(`  ✗ Error: ${error}`, 'red');
  }

  // Try with invalid token
  log('\n2. Testing with invalid token...', 'yellow');
  try {
    const response = await fetch(
      `${ADMIN_BACKEND_URL}/api/scheduled/market-intelligence/health`,
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer invalid-token',
          'Content-Type': 'application/json',
        },
      },
    );

    if (response.status === 401) {
      log('  ✓ Correctly rejected (401)', 'green');
    } else {
      log(`  ✗ Unexpected status: ${response.status}`, 'red');
    }
  } catch (error) {
    log(`  ✗ Error: ${error}`, 'red');
  }

  // Try with dev token
  log('\n3. Testing with dev token...', 'yellow');
  try {
    const response = await fetch(
      `${ADMIN_BACKEND_URL}/api/scheduled/market-intelligence/health`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${DEV_TOKEN}`,
          'Content-Type': 'application/json',
        },
      },
    );

    if (response.ok) {
      log('  ✓ Accepted dev token (development mode)', 'green');
    } else {
      log(`  ✗ Rejected: ${response.status}`, 'red');
    }
  } catch (error) {
    log(`  ✗ Error: ${error}`, 'red');
  }

  log(
    '\n📌 Note: In production, only OIDC tokens from Cloud Scheduler will be accepted',
    'yellow',
  );
}

// Main execution
async function main() {
  const command = process.argv[2] || 'help';

  log('🚀 Market Intelligence Scheduler Test Tool', 'bright');
  log(`Backend URL: ${ADMIN_BACKEND_URL}`, 'cyan');

  switch (command) {
    case 'health':
      await testHealth();
      break;
    case 'collect':
      await testCollect();
      break;
    case 'process':
      await testProcess();
      break;
    case 'weekly':
      await testWeekly();
      break;
    case 'cleanup':
      await testCleanup();
      break;
    case 'config':
      showConfig();
      break;
    case 'gcloud':
      generateGcloudCommands();
      break;
    case 'auth':
      await checkServiceAccount();
      break;
    case 'all': {
      const success = await runAllTests();
      process.exit(success ? 0 : 1);
      break;
    }
    case 'help':
    default:
      logSection('Available Commands');
      console.log(`
  health        - Check health of scheduler endpoints
  collect       - Test content collection endpoint
  process       - Test AI processing endpoint
  weekly        - Test weekly summary generation
  cleanup       - Test data cleanup endpoint
  config        - Show scheduler configuration
  gcloud        - Generate gcloud commands for creating jobs
  auth          - Test service account authentication
  all           - Run all tests

Usage:
  bun run scripts/test-scheduler.ts [command]

Examples:
  bun run scripts/test-scheduler.ts health
  bun run scripts/test-scheduler.ts all
  bun run scripts/test-scheduler.ts gcloud > scheduler-setup.sh
      `);
  }
}

main().catch((error) => {
  log(`\n❌ Fatal error: ${error}`, 'red');
  process.exit(1);
});
