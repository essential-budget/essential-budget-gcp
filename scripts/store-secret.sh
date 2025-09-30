#!/bin/bash

# Store Secret in macOS Keychain
# This script helps store API keys and secrets securely in the macOS Keychain
# instead of keeping them in plain text .env files

set -e  # Exit on any error

# Color codes for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${CYAN}==================================${NC}"
echo -e "${CYAN}  Store Secret in macOS Keychain${NC}"
echo -e "${CYAN}==================================${NC}"
echo ""

# List of valid secret names
VALID_SECRETS=(
    "STRIPE_SECRET_KEY"
    "STRIPE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "ADMIN_SCHEDULER_DEV_TOKEN"
    "ADMIN_YOUTUBE_API_KEY"
    "ADMIN_REDDIT_CLIENT_SECRET"
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY"
)

# Function to check if secret name is valid
is_valid_secret() {
    local secret_name="$1"
    for valid_name in "${VALID_SECRETS[@]}"; do
        if [ "$valid_name" == "$secret_name" ]; then
            return 0
        fi
    done
    return 1
}

# If secret name provided as argument, use it
if [ -n "$1" ]; then
    SECRET_NAME="$1"
else
    # Show available secrets
    echo -e "${YELLOW}Available secrets to store:${NC}"
    for secret in "${VALID_SECRETS[@]}"; do
        echo "  • $secret"
    done
    echo ""

    # Read secret name
    read -p "Enter secret name: " SECRET_NAME
fi

# Validate input
if [ -z "$SECRET_NAME" ]; then
    echo -e "${RED}Error: Secret name cannot be empty${NC}"
    exit 1
fi

# Check if it's a valid secret name
if ! is_valid_secret "$SECRET_NAME"; then
    echo -e "${RED}Error: '$SECRET_NAME' is not a recognized secret name${NC}"
    echo -e "${YELLOW}Valid secret names are:${NC}"
    for secret in "${VALID_SECRETS[@]}"; do
        echo "  • $secret"
    done
    exit 1
fi

# Provide guidance based on secret type
echo ""
case "$SECRET_NAME" in
    "STRIPE_SECRET_KEY")
        echo -e "${CYAN}📝 Stripe Secret Key${NC}"
        echo "  This should start with 'sk_test_' for test mode"
        echo "  or 'sk_live_' for production mode"
        echo "  Find it at: https://dashboard.stripe.com/apikeys"
        ;;
    "STRIPE_WEBHOOK_SECRET")
        echo -e "${CYAN}📝 Stripe Webhook Secret${NC}"
        echo "  This should start with 'whsec_'"
        echo "  Find it at: https://dashboard.stripe.com/webhooks"
        echo "  (Click on your webhook endpoint to see the signing secret)"
        ;;
    "GEMINI_API_KEY")
        echo -e "${CYAN}📝 Gemini API Key${NC}"
        echo "  Get your API key from Google AI Studio:"
        echo "  https://makersuite.google.com/app/apikey"
        ;;
    "ADMIN_SCHEDULER_DEV_TOKEN")
        echo -e "${CYAN}📝 Scheduler Dev Token${NC}"
        echo "  Generate a secure random token:"
        echo "  openssl rand -base64 32"
        echo "  This token authenticates Cloud Scheduler requests in development."
        ;;
    "ADMIN_YOUTUBE_API_KEY")
        echo -e "${CYAN}📝 YouTube Data API v3 Key${NC}"
        echo "  Enable API: https://console.cloud.google.com/apis/library/youtube.googleapis.com"
        echo "  Get from: https://console.cloud.google.com/apis/credentials"
        echo "  Restrict key to YouTube Data API v3 only"
        ;;
    "ADMIN_REDDIT_CLIENT_SECRET")
        echo -e "${CYAN}📝 Reddit Client Secret${NC}"
        echo "  Create app at: https://www.reddit.com/prefs/apps"
        echo "  App type: script"
        echo "  Copy the client secret (under 'secret')"
        ;;
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY")
        echo -e "${CYAN}📝 Google Custom Search API Key${NC}"
        echo "  Enable API: https://console.cloud.google.com/apis/library/customsearch.googleapis.com"
        echo "  Get from: https://console.cloud.google.com/apis/credentials"
        echo "  Restrict key to Custom Search API only"
        ;;
esac
echo ""

# Read secret value (hidden input)
echo -n "Enter secret value (hidden): "
read -s SECRET_VALUE
echo ""

# Validate that value was entered
if [ -z "$SECRET_VALUE" ]; then
    echo -e "${RED}Error: Secret value cannot be empty${NC}"
    exit 1
fi

# Additional validation for Stripe keys
case "$SECRET_NAME" in
    "STRIPE_SECRET_KEY")
        if [[ ! "$SECRET_VALUE" =~ ^sk_(test|live)_ ]]; then
            echo -e "${YELLOW}⚠️  Warning: Stripe secret key should start with 'sk_test_' or 'sk_live_'${NC}"
            read -p "Continue anyway? (y/N): " -n 1 -r
            echo
            if [[ ! $REPLY =~ ^[Yy]$ ]]; then
                exit 1
            fi
        fi
        ;;
    "STRIPE_WEBHOOK_SECRET")
        if [[ ! "$SECRET_VALUE" =~ ^whsec_ ]]; then
            echo -e "${YELLOW}⚠️  Warning: Stripe webhook secret should start with 'whsec_'${NC}"
            read -p "Continue anyway? (y/N): " -n 1 -r
            echo
            if [[ ! $REPLY =~ ^[Yy]$ ]]; then
                exit 1
            fi
        fi
        ;;
esac

# Check if secret already exists
if security find-generic-password -a "$USER" -s "$SECRET_NAME" &>/dev/null; then
    echo -e "${YELLOW}Secret already exists. Updating...${NC}"
    # Delete the existing secret
    security delete-generic-password -a "$USER" -s "$SECRET_NAME" 2>/dev/null
fi

# Store in Keychain
if security add-generic-password -a "$USER" -s "$SECRET_NAME" -w "$SECRET_VALUE" 2>/dev/null; then
    echo -e "${GREEN}✅ Secret '$SECRET_NAME' stored successfully in Keychain${NC}"
    echo ""

    # Test retrieval
    echo -e "${CYAN}Testing retrieval...${NC}"
    if TEST_VALUE=$(security find-generic-password -a "$USER" -s "$SECRET_NAME" -w 2>/dev/null); then
        # Check first few characters to confirm it's stored correctly
        if [[ "${SECRET_VALUE:0:10}" == "${TEST_VALUE:0:10}" ]]; then
            echo -e "${GREEN}✅ Secret retrieved successfully${NC}"
        else
            echo -e "${RED}⚠️  Warning: Retrieved value doesn't match stored value${NC}"
        fi
    else
        echo -e "${RED}⚠️  Warning: Could not retrieve the stored secret${NC}"
    fi
else
    echo -e "${RED}❌ Failed to store secret in Keychain${NC}"
    exit 1
fi

echo ""
echo -e "${CYAN}Next steps:${NC}"
echo "  • Run 'npm run dev' to start development with your secrets loaded"
echo "  • To store another secret, run: npm run store-secret"
echo "  • To set up all secrets at once, run: npm run setup-secrets"