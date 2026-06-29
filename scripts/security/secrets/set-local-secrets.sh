#!/bin/bash

# Initial Secrets Setup Script
# One-time setup for new developers to configure all required secrets

set -e  # Exit on any error

# Color codes for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${MAGENTA}╔════════════════════════════════════════╗${NC}"
echo -e "${MAGENTA}║   Initial Secrets Setup for my-eb-app   ║${NC}"
echo -e "${MAGENTA}╚════════════════════════════════════════╝${NC}"
echo ""

echo -e "${CYAN}This script will help you set up your local development secrets.${NC}"
echo -e "Secrets will be stored securely in macOS Keychain (encrypted)."
echo ""

# Required secrets
SECRETS=(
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

# Check if any secrets are already configured
echo -e "${YELLOW}Checking existing configuration...${NC}"
EXISTING_COUNT=0
for secret in "${SECRETS[@]}"; do
    if security find-generic-password -a "$USER" -s "$secret" -w &>/dev/null; then
        echo -e "  ${GREEN}✓${NC} $secret already configured"
        ((EXISTING_COUNT++))
    else
        echo -e "  ${RED}✗${NC} $secret not configured"
    fi
done
echo ""

if [ $EXISTING_COUNT -eq ${#SECRETS[@]} ]; then
    echo -e "${GREEN}All secrets are already configured!${NC}"
    echo -e "Run 'npm run dev' to start development."
    echo ""
    read -p "Do you want to reconfigure any secrets? (y/N): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        exit 0
    fi
    echo ""
fi

# Instructions for getting the secrets
echo -e "${CYAN}═══════════════════════════════════════════${NC}"
echo -e "${CYAN}  Where to Find Your Secrets${NC}"
echo -e "${CYAN}═══════════════════════════════════════════${NC}"
echo ""

echo -e "${YELLOW}1. Paddle Secrets:${NC}"
echo "   • Go to: Paddle Dashboard → Developer Tools → Authentication"
echo "   • Copy your API key (starts with 'pdl_')"
echo "   • Select required permissions (see docs/subscriptions/PADDLE_SETUP.md)"
echo "   • For webhook secret: Paddle Dashboard → Developer Tools → Notifications"
echo "     Create a webhook endpoint to generate the secret (starts with 'pdl_ntfset_')"
echo ""

echo -e "${YELLOW}2. Gemini API Key:${NC}"
echo "   • Go to: https://makersuite.google.com/app/apikey"
echo "   • Create a new API key or use an existing one"
echo ""

echo -e "${YELLOW}3. Google Fonts API Key:${NC}"
echo "   • Go to: https://console.cloud.google.com/apis/credentials"
echo "   • Create a new API key or use an existing one"
echo "   • Restrict the key to 'Google Fonts Developer API' for security"
echo ""

echo -e "${YELLOW}4. Asana Personal Access Token:${NC}"
echo "   • Go to: https://app.asana.com/0/my-apps"
echo "   • Click 'Create new token' or 'Personal access tokens'"
echo "   • Give it a name (e.g., 'My EB App Development')"
echo "   • Copy the token (starts with '1/' or '0/')"
echo "   • Note: This is LOCAL ONLY and will NOT be deployed to production"
echo ""

echo -e "${YELLOW}5. Plaid Secrets:${NC}"
echo "   • PLAID_CLIENT_ID: Plaid Dashboard → Keys (same for sandbox and production)"
echo "   • PLAID_SECRET: Plaid Dashboard → Keys (use the Sandbox secret for local dev)"
echo "   • PLAID_ENCRYPTION_KEY: Generate with:"
echo "     node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
echo ""

echo -e "${YELLOW}6. Receipt Community-Prices Contributor Key Secret:${NC}"
echo "   • RECEIPT_CONTRIBUTOR_KEY_SECRET: a random salt for the community-prices"
echo "     pool (it hashes user ids so contributors can be counted without being"
echo "     identified). Local mimics production; generate your own local value:"
echo "     openssl rand -hex 32"
echo ""

echo -e "${CYAN}═══════════════════════════════════════════${NC}"
echo ""

# Function to store a secret
store_secret() {
    local SECRET_NAME=$1
    local DESCRIPTION=$2
    local VALIDATION_PATTERN=$3
    local SKIP_IF_EXISTS=$4

    # Check if already exists and skip if requested
    if [ "$SKIP_IF_EXISTS" = true ] && security find-generic-password -a "$USER" -s "$SECRET_NAME" -w &>/dev/null; then
        echo -e "${GREEN}✓ $SECRET_NAME already configured (skipping)${NC}"
        return 0
    fi

    echo -e "${YELLOW}$DESCRIPTION${NC}"

    # Read secret value
    while true; do
        echo -n "Enter $SECRET_NAME (press Enter to skip): "
        read -s SECRET_VALUE
        echo ""

        # Allow skipping with empty input or 'skip'
        if [ -z "$SECRET_VALUE" ] || [ "$SECRET_VALUE" = "skip" ] || [ "$SECRET_VALUE" = "SKIP" ]; then
            echo -e "${YELLOW}⏩ Skipped $SECRET_NAME${NC}"
            echo ""
            return 0
        fi

        # Validate format if pattern provided
        if [ -n "$VALIDATION_PATTERN" ]; then
            if [[ ! "$SECRET_VALUE" =~ $VALIDATION_PATTERN ]]; then
                echo -e "${YELLOW}⚠️  Warning: Value doesn't match expected format${NC}"
                read -p "Use this value anyway? (y/N): " -n 1 -r
                echo
                if [[ ! $REPLY =~ ^[Yy]$ ]]; then
                    continue
                fi
            fi
        fi

        break
    done

    # Check if secret already exists
    if security find-generic-password -a "$USER" -s "$SECRET_NAME" -w &>/dev/null; then
        echo -e "${YELLOW}Updating existing secret...${NC}"
        security delete-generic-password -a "$USER" -s "$SECRET_NAME" 2>/dev/null
    fi

    # Store in Keychain
    if security add-generic-password -a "$USER" -s "$SECRET_NAME" -w "$SECRET_VALUE" 2>/dev/null; then
        echo -e "${GREEN}✅ $SECRET_NAME stored successfully${NC}"
    else
        echo -e "${RED}❌ Failed to store $SECRET_NAME${NC}"
        return 1
    fi
    echo ""
}

# Prompt to start
read -p "Ready to configure secrets? (Y/n): " -n 1 -r
echo ""
if [[ $REPLY =~ ^[Nn]$ ]]; then
    echo "Setup cancelled."
    exit 0
fi
echo ""

# Store each secret
echo -e "${CYAN}Configuring Secrets${NC}"
echo -e "${CYAN}═══════════════════${NC}"
echo ""

# Ask if they want to skip already configured secrets
SKIP_EXISTING=false
if [ $EXISTING_COUNT -gt 0 ]; then
    read -p "Skip already configured secrets? (Y/n): " -n 1 -r
    echo ""
    if [[ ! $REPLY =~ ^[Nn]$ ]]; then
        SKIP_EXISTING=true
    fi
    echo ""
fi

# Paddle API Key
store_secret \
    "PADDLE_API_KEY" \
    "1/9: Paddle API Key (should start with 'pdl_')" \
    "^pdl_" \
    "$SKIP_EXISTING"

# Paddle Webhook Secret
store_secret \
    "PADDLE_WEBHOOK_SECRET" \
    "2/9: Paddle Webhook Secret (should start with 'pdl_ntfset_')" \
    "^pdl_ntfset_" \
    "$SKIP_EXISTING"

# Gemini API Key
store_secret \
    "GEMINI_API_KEY" \
    "3/9: Gemini API Key" \
    "" \
    "$SKIP_EXISTING"

# Google Fonts API Key
store_secret \
    "GOOGLE_FONTS_API_KEY" \
    "4/9: Google Fonts API Key" \
    "" \
    "$SKIP_EXISTING"

# Asana Personal Access Token
store_secret \
    "LOCAL_ASANA_PERSONAL_ACCESS_TOKEN" \
    "5/9: Asana Personal Access Token (LOCAL ONLY - starts with '1/' or '0/')" \
    "" \
    "$SKIP_EXISTING"

# Plaid Client ID
store_secret \
    "PLAID_CLIENT_ID" \
    "6/9: Plaid Client ID (from Plaid Dashboard → Keys)" \
    "" \
    "$SKIP_EXISTING"

# Plaid Secret
store_secret \
    "PLAID_SECRET" \
    "7/9: Plaid Secret (use Sandbox secret for local dev)" \
    "" \
    "$SKIP_EXISTING"

# Plaid Encryption Key
store_secret \
    "PLAID_ENCRYPTION_KEY" \
    "8/9: Plaid Encryption Key (64 hex chars — generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\")" \
    "^[0-9a-f]{64}$" \
    "$SKIP_EXISTING"

# Receipt Community-Prices Contributor Key Secret (local mimics production; the
# community-prices job requires it, no fallback). Any random value works locally.
store_secret \
    "RECEIPT_CONTRIBUTOR_KEY_SECRET" \
    "9/9: Receipt Community-Prices Contributor Key Secret (64 hex chars — generate with: openssl rand -hex 32)" \
    "^[0-9a-f]{64}$" \
    "$SKIP_EXISTING"

# Final check
echo -e "${CYAN}═══════════════════════════════════════════${NC}"
echo -e "${CYAN}  Setup Summary${NC}"
echo -e "${CYAN}═══════════════════════════════════════════${NC}"
echo ""

SUCCESS_COUNT=0
for secret in "${SECRETS[@]}"; do
    if security find-generic-password -a "$USER" -s "$secret" -w &>/dev/null; then
        echo -e "  ${GREEN}✓${NC} $secret configured"
        ((SUCCESS_COUNT++))
    else
        echo -e "  ${RED}✗${NC} $secret not configured"
    fi
done
echo ""

if [ $SUCCESS_COUNT -eq ${#SECRETS[@]} ]; then
    echo -e "${GREEN}🎉 All secrets configured successfully!${NC}"
    echo ""
    echo -e "${CYAN}You can now run:${NC}"
    echo "  npm run dev    - Start the development environment"
    echo ""
    echo -e "${CYAN}To update a secret later:${NC}"
    echo "  npm run store-secret"
else
    echo -e "${YELLOW}⚠️  Some secrets are not configured${NC}"
    echo ""
    echo "You can configure missing secrets later with:"
    echo "  npm run store-secret"
    echo ""
    echo "Note: The app may not work fully without all secrets configured."
fi
