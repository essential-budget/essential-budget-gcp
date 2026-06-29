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
    "PADDLE_API_KEY"
    "PADDLE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "GOOGLE_FONTS_API_KEY"
    "LOCAL_ASANA_PERSONAL_ACCESS_TOKEN"
    "PLAID_CLIENT_ID"
    "PLAID_SECRET"
    "PLAID_ENCRYPTION_KEY"
    "RECEIPT_CONTRIBUTOR_KEY_SECRET"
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
    "PADDLE_API_KEY")
        echo -e "${CYAN}📝 Paddle API Key${NC}"
        echo "  This should start with 'pdl_'"
        echo "  Find it at: Paddle Dashboard → Developer Tools → Authentication"
        echo "  Make sure to select the required permissions (see docs/subscriptions/PADDLE_SETUP.md)"
        ;;
    "PADDLE_WEBHOOK_SECRET")
        echo -e "${CYAN}📝 Paddle Webhook Secret${NC}"
        echo "  This should start with 'pdl_ntfset_'"
        echo "  Find it at: Paddle Dashboard → Developer Tools → Notifications"
        echo "  (Create a webhook endpoint to generate the secret)"
        ;;
    "GEMINI_API_KEY")
        echo -e "${CYAN}📝 Gemini API Key${NC}"
        echo "  Get your API key from Google AI Studio:"
        echo "  https://makersuite.google.com/app/apikey"
        ;;
    "GOOGLE_FONTS_API_KEY")
        echo -e "${CYAN}📝 Google Fonts API Key${NC}"
        echo "  Get your API key from Google Cloud Console:"
        echo "  https://console.cloud.google.com/apis/credentials"
        echo "  Tip: Restrict the key to 'Google Fonts Developer API' for security"
        ;;
    "LOCAL_ASANA_PERSONAL_ACCESS_TOKEN")
        echo -e "${CYAN}📝 Asana Personal Access Token${NC}"
        echo "  Get your Personal Access Token from Asana:"
        echo "  1. Go to: https://app.asana.com/0/my-apps"
        echo "  2. Click 'Create new token' or 'Personal access tokens'"
        echo "  3. Give it a name (e.g., 'My EB App Development')"
        echo "  4. Copy the token (starts with '1/' or '0/')"
        echo "  Note: This token is LOCAL ONLY and will NOT be deployed to production"
        ;;
    "PLAID_CLIENT_ID")
        echo -e "${CYAN}📝 Plaid Client ID${NC}"
        echo "  Get from Plaid Dashboard → Keys"
        echo "  Same client ID for both sandbox and production"
        ;;
    "PLAID_SECRET")
        echo -e "${CYAN}📝 Plaid Secret${NC}"
        echo "  Get from Plaid Dashboard → Keys"
        echo "  Use the Sandbox secret for local testing"
        ;;
    "PLAID_ENCRYPTION_KEY")
        echo -e "${CYAN}📝 Plaid Encryption Key${NC}"
        echo "  Used to encrypt Plaid access tokens at rest"
        echo "  Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
        ;;
    "RECEIPT_CONTRIBUTOR_KEY_SECRET")
        echo -e "${CYAN}📝 Receipt Community-Prices Contributor Key Secret${NC}"
        echo "  Salts the one-way hashed contributor key for the community-prices pool"
        echo "  Generate with: openssl rand -hex 32 (set once, never change it)"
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

# Additional validation for Paddle keys
case "$SECRET_NAME" in
    "PADDLE_API_KEY")
        if [[ ! "$SECRET_VALUE" =~ ^pdl_ ]]; then
            echo -e "${YELLOW}⚠️  Warning: Paddle API key should start with 'pdl_'${NC}"
            read -p "Continue anyway? (y/N): " -n 1 -r
            echo
            if [[ ! $REPLY =~ ^[Yy]$ ]]; then
                exit 1
            fi
        fi
        ;;
    "PADDLE_WEBHOOK_SECRET")
        if [[ ! "$SECRET_VALUE" =~ ^pdl_ntfset_ ]]; then
            echo -e "${YELLOW}⚠️  Warning: Paddle webhook secret should start with 'pdl_ntfset_'${NC}"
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
