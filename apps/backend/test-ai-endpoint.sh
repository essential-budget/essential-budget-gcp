#!/bin/bash

# Test script for AI chat endpoints
# Make sure to replace YOUR_FIREBASE_ID_TOKEN with an actual Firebase auth token

# Configuration
API_BASE_URL="${API_BASE_URL:-http://localhost:3001}"
AUTH_TOKEN="${AUTH_TOKEN:-YOUR_FIREBASE_ID_TOKEN}"

echo "================================"
echo "AI Chat API Test Script"
echo "================================"
echo ""
echo "API URL: $API_BASE_URL"
echo ""

# Function to test non-streaming endpoint
test_chat_endpoint() {
    echo "Testing Non-Streaming Chat Endpoint..."
    echo "--------------------------------------"
    
    curl -X POST "$API_BASE_URL/api/chat" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $AUTH_TOKEN" \
        -d '{
            "messages": [
                {"role": "user", "content": "Hello, can you help me with budgeting?"}
            ],
            "reasoningLevel": "basic"
        }' \
        -w "\nHTTP Status: %{http_code}\n"
    
    echo ""
    echo ""
}

# Function to test streaming endpoint
test_stream_endpoint() {
    echo "Testing Streaming Chat Endpoint..."
    echo "----------------------------------"
    
    curl -N -X POST "$API_BASE_URL/api/chat/stream" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $AUTH_TOKEN" \
        -H "Accept: text/event-stream" \
        -d '{
            "messages": [
                {"role": "user", "content": "Write a short haiku about budgeting"}
            ],
            "reasoningLevel": "basic"
        }' \
        -w "\nHTTP Status: %{http_code}\n"
    
    echo ""
    echo ""
}

# Function to test session management
test_session_management() {
    echo "Testing Session Management..."
    echo "-----------------------------"
    
    # Get user sessions
    echo "Fetching user sessions..."
    curl -X GET "$API_BASE_URL/api/chat" \
        -H "Authorization: Bearer $AUTH_TOKEN" \
        -w "\nHTTP Status: %{http_code}\n"
    
    echo ""
    echo ""
}

# Function to test rate limiting
test_rate_limiting() {
    echo "Testing Rate Limiting..."
    echo "------------------------"
    
    # This would need to make many requests to test properly
    echo "Making multiple requests to test token limits..."
    
    for i in {1..3}; do
        echo "Request $i:"
        curl -X POST "$API_BASE_URL/api/chat" \
            -H "Content-Type: application/json" \
            -H "Authorization: Bearer $AUTH_TOKEN" \
            -d '{
                "messages": [
                    {"role": "user", "content": "Test message '$i'"}
                ],
                "reasoningLevel": "basic"
            }' \
            -s -o /dev/null -w "HTTP Status: %{http_code}\n"
        sleep 1
    done
    
    echo ""
}

# Function to generate a test token (requires Firebase Admin SDK)
generate_test_token() {
    echo "To generate a test token, use the Firebase Admin SDK:"
    echo ""
    echo "1. Go to the Firebase Console"
    echo "2. Navigate to Project Settings > Service Accounts"
    echo "3. Generate a new private key"
    echo "4. Use the following Node.js script:"
    echo ""
    cat << 'EOF'
const admin = require('firebase-admin');
const serviceAccount = require('./path-to-service-account-key.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

async function getTestToken() {
  const customToken = await admin.auth().createCustomToken('test-user-id');
  console.log('Custom Token:', customToken);
  
  // Or get an ID token from an existing user
  // const user = await admin.auth().getUser('existing-user-id');
}

getTestToken();
EOF
    echo ""
}

# Main menu
show_menu() {
    echo "Select a test to run:"
    echo "1) Test non-streaming chat endpoint"
    echo "2) Test streaming chat endpoint"
    echo "3) Test session management"
    echo "4) Test rate limiting"
    echo "5) Show token generation instructions"
    echo "6) Run all tests"
    echo "0) Exit"
    echo ""
}

# Check if AUTH_TOKEN is set
if [ "$AUTH_TOKEN" = "YOUR_FIREBASE_ID_TOKEN" ]; then
    echo "⚠️  WARNING: AUTH_TOKEN is not set!"
    echo "Please set the AUTH_TOKEN environment variable with a valid Firebase ID token."
    echo ""
    echo "Example:"
    echo "  export AUTH_TOKEN='your-firebase-id-token'"
    echo ""
    generate_test_token
    exit 1
fi

# Main loop
while true; do
    show_menu
    read -p "Enter your choice: " choice
    
    case $choice in
        1) test_chat_endpoint ;;
        2) test_stream_endpoint ;;
        3) test_session_management ;;
        4) test_rate_limiting ;;
        5) generate_test_token ;;
        6) 
            test_chat_endpoint
            test_stream_endpoint
            test_session_management
            test_rate_limiting
            ;;
        0) 
            echo "Exiting..."
            exit 0
            ;;
        *)
            echo "Invalid option. Please try again."
            ;;
    esac
    
    echo ""
    read -p "Press Enter to continue..."
    echo ""
done