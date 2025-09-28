#!/usr/bin/env bun
/* global fetch */

/**
 * Test the backend API with real Firebase emulator tokens
 */

const BASE_URL = 'http://localhost:3000';

// The tokens we got from the emulator
const USER1_TOKEN = 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJlbWFpbCI6InRlc3QxQGV4YW1wbGUuY29tIiwiZW1haWxfdmVyaWZpZWQiOmZhbHNlLCJhdXRoX3RpbWUiOjE3NTkwMDc1OTEsInVzZXJfaWQiOiI3Y0VXTEd0SFFTcGVhVHN2eVJtREx5b05zZUlEIiwiZmlyZWJhc2UiOnsiaWRlbnRpdGllcyI6eyJlbWFpbCI6WyJ0ZXN0MUBleGFtcGxlLmNvbSJdfSwic2lnbl9pbl9wcm92aWRlciI6InBhc3N3b3JkIn0sImlhdCI6MTc1OTAwNzU5MSwiZXhwIjoxNzU5MDExMTkxLCJhdWQiOiJ0ZXN0LXByb2plY3QiLCJpc3MiOiJodHRwczovL3NlY3VyZXRva2VuLmdvb2dsZS5jb20vdGVzdC1wcm9qZWN0Iiwic3ViIjoiN2NFV0xHdEhRU3BlYVRzdnlSbURMeW9Oc2VJRCJ9.';

const USER2_TOKEN = 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJlbWFpbCI6InRlc3QyQGV4YW1wbGUuY29tIiwiZW1haWxfdmVyaWZpZWQiOmZhbHNlLCJhdXRoX3RpbWUiOjE3NTkwMDc1OTEsInVzZXJfaWQiOiJzaVlZZ21lWkx4VHh3MTU2b0NyM2xxVnAyQ0FxIiwiZmlyZWJhc2UiOnsiaWRlbnRpdGllcyI6eyJlbWFpbCI6WyJ0ZXN0MkBleGFtcGxlLmNvbSJdfSwic2lnbl9pbl9wcm92aWRlciI6InBhc3N3b3JkIn0sImlhdCI6MTc1OTAwNzU5MSwiZXhwIjoxNzU5MDExMTkxLCJhdWQiOiJ0ZXN0LXByb2plY3QiLCJpc3MiOiJodHRwczovL3NlY3VyZXRva2VuLmdvb2dsZS5jb20vdGVzdC1wcm9qZWN0Iiwic3ViIjoic2lZWWdtZVpMeFR4dzE1Nm9DcjNscVZwMkNBcSJ9.';

async function testAPI() {
  console.log('\n🧪 Testing Backend API with Firebase Emulator Tokens\n');
  console.log('====================================================\n');

  // Test 1: Unauthenticated request
  console.log('1️⃣ Testing: Unauthenticated request (should fail)');
  try {
    const response = await fetch(`${BASE_URL}/api/budgets`);
    console.log(`   Status: ${response.status}`);
    const data = await response.json();
    console.log(`   Response:`, data);
    console.log(response.status === 401 ? '   ✅ Correctly rejected\n' : '   ❌ Should have been rejected\n');
  } catch (error) {
    console.log('   ❌ Error:', error);
  }

  // Test 2: User 1 with valid token
  console.log('2️⃣ Testing: User 1 with valid emulator token');
  try {
    const response = await fetch(`${BASE_URL}/api/budgets`, {
      headers: {
        'Authorization': `Bearer ${USER1_TOKEN}`
      }
    });
    console.log(`   Status: ${response.status}`);
    const data = await response.json();
    console.log(`   Response:`, data);
    console.log(response.status === 200 ? '   ✅ Token accepted!\n' : '   ❌ Token rejected\n');
  } catch (error) {
    console.log('   ❌ Error:', error);
  }

  // Test 3: Create a budget for User 1
  console.log('3️⃣ Testing: Create budget for User 1');
  try {
    const response = await fetch(`${BASE_URL}/api/budgets`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${USER1_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        nm: 'Test Budget from Emulator',
        curr: 'USD'
      })
    });
    console.log(`   Status: ${response.status}`);
    const data = await response.json() as { id?: string };
    console.log(`   Response:`, data);

    if (response.status === 201) {
      console.log('   ✅ Budget created successfully!\n');
      return data.id; // Return budget ID for next tests
    } else {
      console.log('   ❌ Failed to create budget\n');
    }
  } catch (error) {
    console.log('   ❌ Error:', error);
  }

  // Test 4: User 2 tries to access User 1's budgets (should be empty)
  console.log('4️⃣ Testing: User 2 accessing their own budgets (should be empty)');
  try {
    const response = await fetch(`${BASE_URL}/api/budgets`, {
      headers: {
        'Authorization': `Bearer ${USER2_TOKEN}`
      }
    });
    console.log(`   Status: ${response.status}`);
    const data = await response.json() as { budgets?: unknown[] };
    console.log(`   Response:`, data);

    if (response.status === 200 && (!data.budgets || data.budgets.length === 0)) {
      console.log('   ✅ User isolation working - User 2 has no budgets\n');
    } else {
      console.log('   ⚠️ Check if users are properly isolated\n');
    }
  } catch (error) {
    console.log('   ❌ Error:', error);
  }

  console.log('====================================================');
  console.log('🎉 Test Complete!\n');
}

testAPI();