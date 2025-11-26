#!/usr/bin/env bun

/**
 * Test script to verify icon enum values appear in generated JSON Schema
 */

import { z } from 'zod';
import { backupDataSchema } from '../../packages/shared/src/schemas/backup/backup.schema';

// JSON Schema type for navigating generated schemas
type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  type?: string;
  enum?: string[];
};

console.log('Testing icon enum in JSON Schema generation...\n');

// Convert Zod schema to JSON Schema
const jsonSchema = z.toJSONSchema(backupDataSchema, {
  unrepresentable: "any",
}) as JsonSchema;

console.log('Full JSON Schema size:', JSON.stringify(jsonSchema).length, 'chars\n');

// Navigate to categories.items.properties.icn
const categoriesSchema = jsonSchema.properties?.categories;
console.log('Categories schema type:', categoriesSchema?.type);
console.log('Categories has items:', !!categoriesSchema?.items);

const categoryItemSchema = categoriesSchema?.items;
console.log('\nCategory item properties:', Object.keys(categoryItemSchema?.properties || {}));

const iconSchema = categoryItemSchema?.properties?.icn;
console.log('\n=== ICON FIELD SCHEMA ===');
console.log('Icon schema:', JSON.stringify(iconSchema, null, 2));

if (iconSchema?.enum) {
  const enumValues = iconSchema.enum;
  console.log('\n✅ SUCCESS: Icon field has enum with', enumValues.length, 'values');
  console.log('\nFirst 10 icon values:', enumValues.slice(0, 10));
  console.log('Last 10 icon values:', enumValues.slice(-10));

  // Verify some expected icons (using actual icon names from BudgetingIcons enum)
  const expectedIcons = ['House', 'Car', 'Pizza', 'ShoppingCart', 'Coffee', 'Wallet', 'DollarSign', 'PiggyBank'];
  const missingIcons = expectedIcons.filter((icon: string) => !enumValues.includes(icon));

  if (missingIcons.length === 0) {
    console.log('\n✅ All expected icons found:', expectedIcons.join(', '));
  } else {
    console.log('\n❌ Missing expected icons:', missingIcons.join(', '));
  }

  // Verify total count matches BudgetingIcons enum (86 icons)
  const expectedCount = 86;
  if (iconSchema.enum.length === expectedCount) {
    console.log(`✅ Icon count correct: ${expectedCount} icons`);
  } else {
    console.log(`❌ Icon count mismatch: expected ${expectedCount}, got ${iconSchema.enum.length}`);
  }
} else {
  console.log('\n❌ FAILURE: Icon field does not have enum values');
  console.log('Icon schema type:', iconSchema?.type);
}

// Also check account icon (optional)
const accountItemSchema = jsonSchema.properties?.accounts?.items;
const accountIconSchema = accountItemSchema?.properties?.icn;

console.log('\n=== ACCOUNT ICON FIELD (optional) ===');
if (accountIconSchema) {
  console.log('Account icon schema:', JSON.stringify(accountIconSchema, null, 2));
} else {
  console.log('Account has no icon field (expected - accounts use AccountBaseSchema)');
}
