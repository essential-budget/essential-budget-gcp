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
    "STRIPE_SECRET_KEY"
    "STRIPE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "ADMIN_SCHEDULER_DEV_TOKEN"
    "ADMIN_YOUTUBE_API_KEY"
    "ADMIN_REDDIT_CLIENT_SECRET"
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY"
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

echo -e "${YELLOW}1. Stripe Secrets:${NC}"
echo "   • Go to: https://dashboard.stripe.com/apikeys"
echo "   • Copy your test mode secret key (starts with 'sk_test_')"
echo "   • For webhook secret: https://dashboard.stripe.com/webhooks"
echo "     Click on your webhook endpoint to see the signing secret"
echo ""

echo -e "${YELLOW}2. Gemini API Key:${NC}"
echo "   • Go to: https://makersuite.google.com/app/apikey"
echo "   • Create a new API key or use an existing one"
echo ""

echo -e "${YELLOW}3. Scheduler Dev Token:${NC}"
echo "   • Generate a secure random token:"
echo "   • Run: openssl rand -base64 32"
echo "   • This authenticates Cloud Scheduler requests in development"
echo ""

echo -e "${YELLOW}4. YouTube Data API v3 Key:${NC}"
echo "   • Enable API: https://console.cloud.google.com/apis/library/youtube.googleapis.com"
echo "   • Get from: https://console.cloud.google.com/apis/credentials"
echo "   • Restrict key to YouTube Data API v3 only"
echo ""

echo -e "${YELLOW}5. Reddit Client Secret:${NC}"
echo "   • Create app at: https://www.reddit.com/prefs/apps"
echo "   • App type: script"
echo "   • Copy the client secret"
echo ""

echo -e "${YELLOW}6. Google Custom Search API Key:${NC}"
echo "   • Enable API: https://console.cloud.google.com/apis/library/customsearch.googleapis.com"
echo "   • Get from: https://console.cloud.google.com/apis/credentials"
echo "   • Restrict key to Custom Search API only"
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
        echo -n "Enter $SECRET_NAME (or 'skip' to configure later): "
        read -s SECRET_VALUE
        echo ""

        # Allow skipping
        if [ "$SECRET_VALUE" = "skip" ] || [ "$SECRET_VALUE" = "SKIP" ]; then
            echo -e "${YELLOW}⏩ Skipped $SECRET_NAME${NC}"
            echo ""
            return 0
        fi

        # Check if empty
        if [ -z "$SECRET_VALUE" ]; then
            echo -e "${RED}Value cannot be empty. Enter a value or type 'skip'.${NC}"
            continue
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

# Stripe Secret Key
store_secret \
    "STRIPE_SECRET_KEY" \
    "1/3: Stripe Secret Key (should start with 'sk_test_' for test mode)" \
    "^sk_(test|live)_" \
    "$SKIP_EXISTING"

# Stripe Webhook Secret
store_secret \
    "STRIPE_WEBHOOK_SECRET" \
    "2/3: Stripe Webhook Secret (should start with 'whsec_')" \
    "^whsec_" \
    "$SKIP_EXISTING"

# Gemini API Key
store_secret \
    "GEMINI_API_KEY" \
    "3/4: Gemini API Key" \
    "" \
    "$SKIP_EXISTING"

# Scheduler Dev Token
store_secret \
    "ADMIN_SCHEDULER_DEV_TOKEN" \
    "4/7: Scheduler Dev Token (generate with: openssl rand -base64 32)" \
    "" \
    "$SKIP_EXISTING"

# YouTube API Key
store_secret \
    "ADMIN_YOUTUBE_API_KEY" \
    "5/7: YouTube Data API v3 Key" \
    "" \
    "$SKIP_EXISTING"

# Reddit Client Secret
store_secret \
    "ADMIN_REDDIT_CLIENT_SECRET" \
    "6/7: Reddit Client Secret" \
    "" \
    "$SKIP_EXISTING"

# Google Custom Search API Key
store_secret \
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY" \
    "7/7: Google Custom Search API Key" \
    "" \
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