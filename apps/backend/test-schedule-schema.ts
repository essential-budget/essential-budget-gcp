#!/usr/bin/env bun

/**
 * Test what schedule validation rules appear in the JSON Schema
 */

import { z } from 'zod';
import { backupDataSchema } from '../../packages/shared/src/schemas/backup/backup.schema';

// JSON Schema type for navigating generated schemas
type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
};

console.log('Testing schedule validation in JSON Schema...\n');

// Convert to JSON Schema
const jsonSchema = z.toJSONSchema(backupDataSchema, {
  unrepresentable: "any",
}) as JsonSchema;

// Navigate to items[].sch[]
const itemsSchema = jsonSchema.properties?.items;
const itemSchema = itemsSchema?.items;
const scheduleArraySchema = itemSchema?.properties?.sch;
const scheduleSchema = scheduleArraySchema?.items;

console.log('=== SCHEDULE SCHEMA IN JSON ===');
console.log(JSON.stringify(scheduleSchema, null, 2));

console.log('\n=== ANALYSIS ===');

// Check what fields are present
const scheduleProps = scheduleSchema?.properties || {};
console.log('Schedule fields:', Object.keys(scheduleProps));

// Check for required fields
console.log('\nRequired fields:', scheduleSchema?.required || []);

// Check specific fields
console.log('\nField details:');
console.log('- rep (repeating):', scheduleProps.rep);
console.log('- weekly:', scheduleProps.weekly);
console.log('- dys (weekly days):', scheduleProps.dys);
console.log('- dts (monthly dates):', scheduleProps.dts);
console.log('- on (one-time date):', scheduleProps.on);
console.log('- beg (start date):', scheduleProps.beg);

console.log('\n=== MISSING VALIDATION RULES ===');
console.log('❌ No conditional requirement: "If rep=true, then EITHER dys OR dts required"');
console.log('❌ No conditional requirement: "If weekly=true, then dys required"');
console.log('❌ No conditional requirement: "If weekly=false, then dts required"');
console.log('❌ No date validation: "Start date must match selected days/dates"');
console.log('❌ No validation: "End date must be after start date"');
console.log('❌ No validation: "Non-repeating schedules must have on date"');

console.log('\n=== CONCLUSION ===');
console.log('JSON Schema enforces:');
console.log('  ✅ Field types (string, number, boolean, array)');
console.log('  ✅ Array item types');
console.log('  ✅ Enum values (like icons)');
console.log('\nJSON Schema CANNOT enforce:');
console.log('  ❌ Conditional requirements (if/then logic)');
console.log('  ❌ Cross-field validation');
console.log('  ❌ Complex business rules');
console.log('\n👉 This is WHY we need the prompt examples!');
console.log('   The prompt teaches Gemini the rules that JSON Schema cannot express.');
