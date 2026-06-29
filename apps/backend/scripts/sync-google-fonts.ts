#!/usr/bin/env bun
/**
 * Sync Google Fonts to local database
 *
 * Usage:
 *   GOOGLE_FONTS_API_KEY=your_key bun run scripts/sync-google-fonts.ts
 *
 * Get a free API key from: https://developers.google.com/fonts/docs/developer_api
 */

import { sql } from '../src/db/config';
import { createGoogleFontsRepository } from '../src/repositories';

async function main() {
  const apiKey = process.env.GOOGLE_FONTS_API_KEY;

  if (!apiKey) {
    console.error(
      'Error: GOOGLE_FONTS_API_KEY environment variable is required',
    );
    console.error('');
    console.error('Get a free API key from:');
    console.error('  https://developers.google.com/fonts/docs/developer_api');
    console.error('');
    console.error('Then run:');
    console.error(
      '  GOOGLE_FONTS_API_KEY=your_key bun run scripts/sync-google-fonts.ts',
    );
    process.exit(1);
  }

  console.log('Syncing Google Fonts...');

  const googleFontsRepo = createGoogleFontsRepository();

  // Check current count
  const beforeCount = await googleFontsRepo.getFontCount();
  console.log(`Current font count: ${beforeCount}`);

  // Sync from API
  const fontCount = await googleFontsRepo.syncFromGoogleApi(apiKey);

  console.log(`Successfully synced ${fontCount} fonts from Google Fonts API`);

  // Verify some popular fonts exist
  const testFonts = [
    'Roboto',
    'Open Sans',
    'Pirata One',
    'IM Fell English',
    'MedievalSharp',
  ];
  const validation = await googleFontsRepo.validateFonts(testFonts);

  console.log('');
  console.log('Validation test:');
  for (const [font, isValid] of Object.entries(validation)) {
    console.log(`  ${font}: ${isValid ? '✓' : '✗'}`);
  }

  await sql.end();
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
