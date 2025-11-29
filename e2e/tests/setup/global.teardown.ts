/**
 * Global Teardown Project for E2E Tests
 *
 * This is a Playwright 1.56+ teardown project that runs AFTER all test projects.
 * It cleans up resources started during setup.
 *
 * What it does:
 * 1. Stops Firebase Auth Emulator
 * 2. Leaves Redis running (can be reused for development)
 * 3. Leaves PostgreSQL running (managed by Postgres.app)
 */

import { test as teardown } from '@playwright/test';
import { execSync } from 'child_process';

teardown('cleanup infrastructure', async () => {
  console.log('');
  console.log('='.repeat(60));
  console.log('  E2E Test Suite Teardown');
  console.log('='.repeat(60));
  console.log('');

  // Stop Firebase Auth Emulator
  console.log('[1/2] Stopping Firebase Auth Emulator...');
  try {
    // Find and kill Firebase emulator processes
    execSync('pkill -f "firebase.*emulators"', { stdio: 'ignore' });
    console.log('  ✓ Firebase Auth Emulator stopped');
  } catch {
    console.log('  ✓ Firebase Auth Emulator already stopped');
  }

  // Stop Nginx if running (optional - can leave for dev)
  console.log('[2/2] Checking Nginx...');
  try {
    execSync('docker-compose --profile multi-instance stop nginx', {
      stdio: 'ignore',
    });
    console.log('  ✓ Nginx stopped');
  } catch {
    console.log('  ✓ Nginx not running or already stopped');
  }

  console.log('');
  console.log('='.repeat(60));
  console.log('  Teardown complete!');
  console.log('');
  console.log('  Resources left running:');
  console.log('  - PostgreSQL (Postgres.app)');
  console.log('  - Redis (Docker)');
  console.log('');
  console.log('  To stop all Docker services:');
  console.log('    docker-compose down');
  console.log('='.repeat(60));
  console.log('');
});
