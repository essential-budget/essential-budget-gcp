#!/bin/bash

# Local Secrets Verification Script
# This script checks all required secrets in the macOS Keychain for local development
#
# Usage:
#   ./scripts/verify-local-secrets.sh           # Shows redacted secrets (default)
#   ./scripts/verify-local-secrets.sh --secrets # Shows complete secret values
#
# Prerequisites:
# - macOS with Keychain Access
# - Secrets stored via npm run setup-secrets or npm run store-secret

set -e

# Parse command line arguments
SHOW_SECRETS=false
for arg in "$@"; do
    case $arg in
        --secrets)
            SHOW_SECRETS=true
            shift
            ;;
        --help|-h)
            echo "Usage: $0 [OPTIONS]"
            echo ""
            echo "Options:"
            echo "  --secrets    Show complete secret values (CAUTION: displays sensitive data)"
            echo "  --help, -h   Show this help message"
            echo ""
            echo "By default, secret values are redacted for security."
            exit 0
            ;;
        *)
            echo "Unknown option: $arg"
            echo "Use --help to see available options"
            exit 1
            ;;
    esac
done

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Local Development Secrets Verification  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

# Show warning if displaying secrets
if [ "$SHOW_SECRETS" = true ]; then
    echo -e "${RED}⚠ WARNING: Secret values will be displayed in full!${NC}"
    echo -e "${RED}Make sure you are in a secure environment.${NC}"
    echo ""
fi

# Define all expected secrets
REQUIRED_SECRETS=(
    "STRIPE_SECRET_KEY"
    "STRIPE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "ADMIN_SCHEDULER_DEV_TOKEN"
    "ADMIN_YOUTUBE_API_KEY"
    "ADMIN_REDDIT_CLIENT_SECRET"
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY"
)

# Track statistics
FOUND_COUNT=0
MISSING_COUNT=0
TOTAL_COUNT=${#REQUIRED_SECRETS[@]}

echo -e "${CYAN}Checking Keychain for required secrets...${NC}"
echo ""

# Check each required secret
for SECRET_NAME in "${REQUIRED_SECRETS[@]}"; do
    if SECRET_VALUE=$(security find-generic-password -a "$USER" -s "$SECRET_NAME" -w 2>/dev/null); then
        ((FOUND_COUNT++))

        # Display based on flag
        if [ "$SHOW_SECRETS" = true ]; then
            echo -e "${GREEN}✓ ${SECRET_NAME}${NC}"
            echo -e "  Value: ${YELLOW}${SECRET_VALUE}${NC}"
        else
            # Show redacted version
            if [ ${#SECRET_VALUE} -gt 20 ]; then
                echo -e "${GREEN}✓ ${SECRET_NAME}${NC}"
                echo -e "  Value: ${SECRET_VALUE:0:20}... [REDACTED - Use --secrets flag to show full value]"
            else
                echo -e "${GREEN}✓ ${SECRET_NAME}${NC}"
                echo -e "  Value: [${#SECRET_VALUE} characters - Use --secrets flag to show]"
            fi
        fi
    else
        ((MISSING_COUNT++))
        echo -e "${RED}✗ ${SECRET_NAME}${NC} - Not found in Keychain"
    fi
    echo ""
done

# Summary
echo -e "${BLUE}================================================${NC}"
echo -e "${BLUE}  Summary  ${NC}"
echo -e "${BLUE}================================================${NC}"
echo ""

echo -e "Total secrets required: ${TOTAL_COUNT}"
echo -e "${GREEN}Found: ${FOUND_COUNT}${NC}"
echo -e "${RED}Missing: ${MISSING_COUNT}${NC}"
echo ""

# Recommendations
if [ $MISSING_COUNT -gt 0 ]; then
    echo -e "${YELLOW}⚠️  Some secrets are missing!${NC}"
    echo ""
    echo -e "${CYAN}To configure missing secrets:${NC}"
    echo "  1. Run: npm run setup-secrets  (configure all at once)"
    echo "  2. Run: npm run store-secret   (configure one at a time)"
    echo ""
    exit 1
else
    echo -e "${GREEN}✅ All required secrets are configured!${NC}"
    echo ""
    echo -e "${CYAN}You can now run:${NC}"
    echo "  npm run dev:admin  - Start admin development environment"
    echo ""
fi

# Display note about secret visibility
if [ "$SHOW_SECRETS" = true ]; then
    echo -e "${RED}⚠ WARNING:${NC} Sensitive secret values are displayed above!"
    echo -e "Clear your terminal history if needed."
else
    echo -e "${YELLOW}Note:${NC} Secret values are redacted for security."
    echo -e "To view complete secret values, run: $0 --secrets"
fi
echo ""