import { sql } from '../db/config';

async function testSetLocal() {
  const testUserId = '123e4567-e89b-12d3-a456-426614174000';
  
  console.log('Testing SET LOCAL with different methods...\n');
  
  try {
    // Test 1: Tagged template literal (what we changed to)
    console.log('1. Testing: sql`SET LOCAL app.user_id = ${testUserId}`');
    await sql`SET LOCAL app.user_id = ${testUserId}`;
    const result1 = await sql`SELECT current_setting('app.user_id', true) as user_id`;
    console.log('   Result:', result1[0]);
    
    // Test 2: .unsafe() with parameterization
    console.log('\n2. Testing: sql.unsafe(`SET LOCAL app.user_id = $1`, [testUserId])');
    await sql.unsafe(`SET LOCAL app.user_id = $1`, [testUserId]);
    const result2 = await sql`SELECT current_setting('app.user_id', true) as user_id`;
    console.log('   Result:', result2[0]);
    
    // Test 3: .unsafe() with string interpolation (original)
    console.log('\n3. Testing: sql.unsafe(`SET LOCAL app.user_id = \'${testUserId}\'`)');
    await sql.unsafe(`SET LOCAL app.user_id = '${testUserId}'`);
    const result3 = await sql`SELECT current_setting('app.user_id', true) as user_id`;
    console.log('   Result:', result3[0]);
    
    console.log('\n✅ All three methods work!');
  } catch (error) {
    console.error('\n❌ Error:', error);
  } finally {
    await sql.end();
  }
}

testSetLocal();
