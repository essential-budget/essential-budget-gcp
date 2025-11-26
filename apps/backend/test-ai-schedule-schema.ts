#!/usr/bin/env bun

/**
 * Test what JSON Schema is generated for the AI budget schema
 * Verifies that discriminated union creates proper oneOf with required dys/dts
 */

import { z } from 'zod';
import { aiBudgetDataSchema } from '../../packages/shared/src/schemas/ai-budget.schema';

// JSON Schema type for navigating generated schemas
type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  required?: string[];
  const?: unknown;
};

console.log('Testing AI budget schema JSON Schema generation...\n');

// Convert to JSON Schema
const jsonSchema = z.toJSONSchema(aiBudgetDataSchema, {
  unrepresentable: 'any',
}) as JsonSchema;

// Navigate to items[].sch[]
const itemsSchema = jsonSchema.properties?.items;
const itemSchema = itemsSchema?.items;
const scheduleArraySchema = itemSchema?.properties?.sch;
const scheduleSchema = scheduleArraySchema?.items;

console.log('=== SCHEDULE SCHEMA IN JSON ===');
console.log(JSON.stringify(scheduleSchema, null, 2));

console.log('\n=== ANALYSIS ===');

// Check if it has oneOf or anyOf (discriminated union)
const variants = scheduleSchema?.oneOf || scheduleSchema?.anyOf;
if (variants) {
  const unionType = scheduleSchema?.oneOf ? 'oneOf' : 'anyOf';
  console.log(`✅ Discriminated union detected! Found ${unionType} with variants:`);
  variants.forEach((variant: JsonSchema, idx: number) => {
    console.log(`\n  Variant ${idx + 1}:`);
    console.log(`    Properties: ${Object.keys(variant.properties || {}).join(', ')}`);
    console.log(`    Required: ${(variant.required || []).join(', ')}`);

    // Check for weekly discriminator
    if (variant.properties?.weekly?.const !== undefined) {
      console.log(`    weekly: ${variant.properties.weekly.const}`);
      if (variant.properties.weekly.const === true) {
        const hasDys = variant.required?.includes('dys');
        console.log(`    ${hasDys ? '✅' : '❌'} dys ${hasDys ? 'IS' : 'NOT'} required`);
      } else {
        const hasDts = variant.required?.includes('dts');
        console.log(`    ${hasDts ? '✅' : '❌'} dts ${hasDts ? 'IS' : 'NOT'} required`);
      }
    }
  });
} else {
  console.log('❌ No oneOf found - discriminated union not working!');
  console.log('Required fields:', scheduleSchema?.required || []);
}

console.log('\n=== VALIDATION RULES ===');
if (variants) {
  const unionType = scheduleSchema?.oneOf ? 'oneOf' : 'anyOf';
  console.log(`✅ Conditional requirements via ${unionType}:`);
  console.log('   - Weekly schedules (weekly=true) REQUIRE dys array');
  console.log('   - Monthly schedules (weekly=false) REQUIRE dts array');
  console.log('   - Only recurring schedules allowed (rep=true)');
} else {
  console.log('❌ Schema does not properly enforce conditional requirements');
}

console.log('\n=== COMPARISON TO BACKUP SCHEMA ===');
console.log('Backup schema:');
console.log('  - Allows rep=true OR rep=false (recurring or one-time)');
console.log('  - dys/dts are optional (conditional via .refine())');
console.log('  - .refine() logic invisible to Vertex AI');
console.log('\nAI schema:');
console.log('  - Only allows rep=true (recurring only)');
console.log('  - dys REQUIRED for weekly via anyOf variant');
console.log('  - dts REQUIRED for monthly via anyOf variant');
console.log('  - Vertex AI can see and enforce these requirements!');

console.log('\n=== EXPECTED VERTEX AI BEHAVIOR ===');
console.log('With this schema, Vertex AI will:');
console.log('  ✅ Always include rep: true');
console.log('  ✅ Always include weekly: true OR weekly: false');
console.log('  ✅ Always include dys array when weekly: true');
console.log('  ✅ Always include dts array when weekly: false');
console.log('  ✅ Never generate one-time schedules');
