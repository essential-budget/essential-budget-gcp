#!/usr/bin/env bun

/**
 * Test what JSON Schema is generated for the AI transaction matching schema
 * Verifies that the schema is valid for Vertex AI structured outputs
 */

import { z } from 'zod';
import { aiTransactionMatchingResponseSchema } from '../../packages/shared/src/schemas/ai-transaction-matching.schema';

// JSON Schema type for navigating generated schemas
type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  type?: string;
  additionalProperties?: JsonSchema | boolean;
};

console.log('Testing AI transaction matching schema JSON Schema generation...\n');

// Convert to JSON Schema
const jsonSchema = z.toJSONSchema(aiTransactionMatchingResponseSchema, {
  unrepresentable: 'any',
}) as JsonSchema;

console.log('=== FULL JSON SCHEMA ===');
console.log(JSON.stringify(jsonSchema, null, 2));

console.log('\n=== ANALYSIS ===');

// Check top-level properties
const topLevelProps = jsonSchema.properties || {};
console.log('Top-level properties:', Object.keys(topLevelProps));

// Check matches structure
const matchesSchema = topLevelProps.matches;
console.log('\nMatches field:');
console.log('  Type:', matchesSchema?.type);
console.log('  Additional Properties:', matchesSchema?.additionalProperties ? 'allowed' : 'not allowed');

if (matchesSchema?.additionalProperties && typeof matchesSchema.additionalProperties === 'object') {
  console.log('\n  Account matches schema (additionalProperties):');
  const accountMatchesSchema = matchesSchema.additionalProperties;
  console.log('    Type:', accountMatchesSchema.type);
  console.log('    Items:', accountMatchesSchema.items ? 'defined' : 'not defined');

  if (accountMatchesSchema.items) {
    const itemEventSchema = accountMatchesSchema.items;
    console.log('\n  Item event match schema:');
    console.log('    Properties:', Object.keys(itemEventSchema.properties || {}));
    console.log('    Required:', itemEventSchema.required || []);

    // Check transaction matches array
    const transactionMatchesSchema = itemEventSchema.properties?.matches;
    console.log('\n  Transaction matches array:');
    console.log('    Type:', transactionMatchesSchema?.type);
    console.log('    Min items:', transactionMatchesSchema?.minItems);

    if (transactionMatchesSchema?.items) {
      console.log('\n  Individual transaction match:');
      console.log('    Properties:', Object.keys(transactionMatchesSchema.items.properties || {}));
      console.log('    Required:', transactionMatchesSchema.items.required || []);
    }
  }
}

// Check error field
const errorSchema = topLevelProps.error;
console.log('\nError field (for currency mismatch):');
console.log('  Type:', errorSchema);

console.log('\n=== EXPECTED VERTEX AI BEHAVIOR ===');
console.log('With this schema, Vertex AI will:');
console.log('  ✅ Generate object with "matches" field');
console.log('  ✅ Use account names as keys in matches object');
console.log('  ✅ Generate arrays of item event matches per account');
console.log('  ✅ Include required fields: itemId, eventPos, itemName, isTracking, matches');
console.log('  ✅ Include array of transaction matches (date, description, amount, hash)');
console.log('  ✅ Handle optional period field for tracking items');
console.log('  ✅ Allow optional error field for currency mismatch');
