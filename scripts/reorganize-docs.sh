#!/bin/bash

# Documentation Reorganization Script
# This script reorganizes all markdown documentation into a cleaner structure
# and updates all relative links to match the new paths.

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Change to repo root
cd "$(dirname "$0")/.."

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}Documentation Reorganization Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Safety check: uncommitted changes
if [[ -n $(git status -s) ]]; then
    echo -e "${RED}ERROR: You have uncommitted changes. Please commit or stash them first.${NC}"
    echo ""
    git status -s
    exit 1
fi

# Create new branch
BRANCH_NAME="docs-reorganization-$(date +%Y%m%d-%H%M%S)"
echo -e "${YELLOW}Creating branch: ${BRANCH_NAME}${NC}"
git checkout -b "$BRANCH_NAME"
echo ""

# Function to create directory if it doesn't exist
ensure_dir() {
    if [[ ! -d "$1" ]]; then
        mkdir -p "$1"
        echo "Created: $1"
    fi
}

# Function to move file with git mv
move_file() {
    local src="$1"
    local dest="$2"

    # Skip if source and destination are the same
    if [[ "$src" == "$dest" ]]; then
        echo "→ Already in place: $src"
        return 0
    fi

    if [[ -f "$src" ]]; then
        ensure_dir "$(dirname "$dest")"
        git mv "$src" "$dest"
        echo "✓ $src → $dest"
    else
        echo "⚠ Skipped (not found): $src"
    fi
}

echo -e "${GREEN}Step 1: Creating new directory structure...${NC}"
echo ""

# Create all new directories
ensure_dir "docs/backend"
ensure_dir "docs/backend/deployment"
ensure_dir "docs/backend/infrastructure"
ensure_dir "docs/backend/security"
ensure_dir "docs/backend/integration-tests"
ensure_dir "docs/backend/scripts"

ensure_dir "docs/mobile"
ensure_dir "docs/mobile/components"
ensure_dir "docs/mobile/features"

ensure_dir "docs/getting-started"
ensure_dir "docs/architecture"
ensure_dir "docs/database"

ensure_dir "docs/features/budget-sharing"
ensure_dir "docs/features/transaction-matching"
ensure_dir "docs/features/global-goals"
ensure_dir "docs/features/ui-navigation"
ensure_dir "docs/features/charts"
ensure_dir "docs/features/category-tree"
ensure_dir "docs/features/ai-integration/direct"
ensure_dir "docs/features/ai-integration/indirect"
ensure_dir "docs/features/ai-integration/technical"

ensure_dir "docs/features/roadmap/receipt-tracking/full-text-indexing"
ensure_dir "docs/features/roadmap/receipt-tracking/requirements"
ensure_dir "docs/features/roadmap/receipt-tracking/technical-specs"
ensure_dir "docs/features/roadmap/shopping-lists"
ensure_dir "docs/features/roadmap/notifications"
ensure_dir "docs/features/roadmap/planner-inflation-projections"

ensure_dir "docs/deployment/android"
ensure_dir "docs/deployment/ios"

ensure_dir "docs/integrations/stripe"
ensure_dir "docs/integrations/firebase"
ensure_dir "docs/integrations/google-cloud-vision"
ensure_dir "docs/integrations/gemini"
ensure_dir "docs/integrations/email-send-system"
ensure_dir "docs/integrations/cloud-functions"

ensure_dir "docs/development/coding-standards"
ensure_dir "docs/development/testing"
ensure_dir "docs/development/patterns"
ensure_dir "docs/development/troubleshooting"
ensure_dir "docs/development/refactoring"

ensure_dir "docs/requirements/components"
ensure_dir "docs/requirements/features/api"
ensure_dir "docs/requirements/features/app-settings"
ensure_dir "docs/requirements/features/budget-tracker"
ensure_dir "docs/requirements/features/export-backup"
ensure_dir "docs/requirements/technical"

ensure_dir "docs/authentication"
ensure_dir "docs/security"

ensure_dir "docs/setup/android"
ensure_dir "docs/setup/firebase"
ensure_dir "docs/setup/google-cloud-vision"
ensure_dir "docs/setup/postgresql"

ensure_dir "docs/business/formation/trademarks"
ensure_dir "docs/business/model/competition"
ensure_dir "docs/business/marketing"
ensure_dir "docs/business/google-play-store"
ensure_dir "docs/business/legal-costs"

ensure_dir "docs/legal"
ensure_dir "docs/operations/onboarding"

echo ""
echo -e "${GREEN}Step 2: Moving backend docs...${NC}"
echo ""

# Backend docs
move_file "apps/backend/README.md" "docs/backend/README.md"
move_file "apps/backend/REFACTORING_NOTES.md" "docs/backend/refactoring-notes.md"
move_file "apps/backend/docs/ARCHITECTURE.md" "docs/backend/architecture.md"
move_file "apps/backend/docs/DEVELOPMENT.md" "docs/backend/development.md"
move_file "apps/backend/docs/TESTING.md" "docs/backend/testing.md"
move_file "apps/backend/docs/SPECIFICATION.md" "docs/backend/specification.md"

move_file "apps/backend/docs/CLOUD_ARMOR_SETUP.md" "docs/backend/deployment/cloud-armor.md"
move_file "apps/backend/docs/CLOUD_SCHEDULER.md" "docs/backend/deployment/cloud-scheduler.md"
move_file "apps/backend/docs/CLOUD_SQL_SETUP.md" "docs/backend/deployment/cloud-sql.md"
move_file "apps/backend/docs/COMPATIBILITY_CHECK.md" "docs/backend/deployment/compatibility-check.md"

move_file "apps/backend/docs/LOG_ANALYSIS.md" "docs/backend/infrastructure/log-analysis.md"
move_file "apps/backend/docs/REDIS_SSE_STRATEGY.md" "docs/backend/infrastructure/redis-sse.md"
move_file "apps/backend/docs/SYSTEM_ARCHITECTURE_DIAGRAM.md" "docs/backend/infrastructure/system-diagram.md"
move_file "apps/backend/docs/BUDGET_SHARING_PUBLIC.md" "docs/backend/infrastructure/budget-sharing-public.md"

move_file "apps/backend/docs/security/ACCESS_CONTROL.md" "docs/backend/security/access-control.md"
move_file "apps/backend/docs/security/IMPLEMENTATION_PLAN.md" "docs/backend/security/implementation-plan.md"
move_file "apps/backend/docs/security/RLS-GUIDE.md" "docs/backend/security/rls-guide.md"
move_file "apps/backend/docs/security/SECURITY.md" "docs/backend/security/security.md"
move_file "apps/backend/docs/security/rls-verification.md" "docs/backend/security/rls-verification.md"
move_file "apps/backend/docs/security/security-audit-report.md" "docs/backend/security/audit-report.md"

move_file "apps/backend/integration-tests/README.md" "docs/backend/integration-tests/README.md"
move_file "apps/backend/scripts/README.md" "docs/backend/scripts/README.md"

echo ""
echo -e "${GREEN}Step 3: Moving mobile docs...${NC}"
echo ""

# Mobile docs
move_file "apps/mobile/ENVIRONMENT_CONFIGURATION.md" "docs/mobile/environment.md"
move_file "apps/mobile/docs/API_QUICK_REFERENCE.md" "docs/mobile/api-reference.md"
move_file "apps/mobile/docs/MIGRATION_GUIDE.md" "docs/mobile/migration-guide.md"
move_file "apps/mobile/docs/features/TRANSACTION_MATCHING.md" "docs/mobile/features/transaction-matching.md"
move_file "apps/mobile/docs/features/track-actual-spending.md" "docs/mobile/features/track-spending.md"

# Component READMEs
move_file "apps/mobile/src/core/README.md" "docs/mobile/components/core.md"
move_file "apps/mobile/src/core/components/SortableTree/README.md" "docs/mobile/components/sortable-tree.md"
move_file "apps/mobile/src/core/features/app/README.md" "docs/mobile/components/app-core.md"
move_file "apps/mobile/src/core/features/icons/README.md" "docs/mobile/components/icons.md"
move_file "apps/mobile/src/core/features/user-account/README.md" "docs/mobile/components/user-account.md"
move_file "apps/mobile/src/features/budget-analytics/README.md" "docs/mobile/components/budget-analytics.md"
move_file "apps/mobile/src/features/budget-tracker/README.md" "docs/mobile/components/budget-tracker.md"
move_file "apps/mobile/src/features/budget-tracker/history/README.md" "docs/mobile/components/history.md"
move_file "apps/mobile/src/features/budget-tracker/history/undo-history-logic.md" "docs/mobile/components/undo-history-logic.md"
move_file "apps/mobile/src/features/budget-tracker/planner/README.md" "docs/mobile/components/planner.md"

echo ""
echo -e "${GREEN}Step 4: Reorganizing docs/ root level files...${NC}"
echo ""

# Getting Started
move_file "docs/setup/development-setup.md" "docs/getting-started/setup.md"

# Architecture
move_file "docs/application-overview.md" "docs/architecture/overview.md"
move_file "docs/architecture/system-diagram.md" "docs/architecture/system-diagram.md"
move_file "docs/architecture/cloud-run-migration.md" "docs/architecture/cloud-run-migration.md"
move_file "docs/architecture/transaction-event-queuing.md" "docs/architecture/transaction-events.md"
move_file "docs/SSE_OFFLINE_IMPLEMENTATION.md" "docs/architecture/sse-offline.md"
move_file "docs/BUDGET_BACKUP_RESTORE_AI_CREATION_ARCHITECTURE.md" "docs/architecture/backup-restore-ai.md"
move_file "docs/TRANSACTION_MATCHING_ARCHITECTURE.md" "docs/architecture/transaction-matching.md"

# Database
move_file "docs/PostgreSQL-Integration-Guide.md" "docs/database/postgres-integration.md"
move_file "docs/PostgreSQL-Index-Strategy.md" "docs/database/postgres-indexes.md"
move_file "docs/PostgreSQL-Query-Plans.md" "docs/database/postgres-query-plans.md"
move_file "docs/PostgreSQL-Quick-Reference.md" "docs/database/postgres-quick-reference.md"
move_file "docs/PostgreSQL-Sort-Indexes.md" "docs/database/postgres-sort-indexes.md"
move_file "docs/cloud-sql-proxy-setup.md" "docs/database/cloud-sql-proxy.md"
move_file "docs/setup/postgresql/SQL_MIGRATIONS_GUIDE.md" "docs/database/migrations-guide.md"
move_file "docs/FIELD_NAME_MIGRATION_GUIDE.md" "docs/database/field-migration.md"

echo ""
echo -e "${GREEN}Step 5: Moving feature docs...${NC}"
echo ""

# Implemented Features
move_file "docs/features/BUDGET_SHARING.md" "docs/features/budget-sharing/README.md"
move_file "docs/features/BUDGET_SHARING_POSTGRESQL.md" "docs/features/budget-sharing/postgresql.md"
move_file "docs/features/TRANSACTION_MATCHING.md" "docs/features/transaction-matching/README.md"
move_file "docs/features/GLOBAL_GOALS_V2.md" "docs/features/global-goals/README.md"
move_file "docs/features/UI_NAVIGATION.md" "docs/features/ui-navigation/README.md"

move_file "docs/charts/resolved-items-integration.md" "docs/features/charts/resolved-items-integration.md"

move_file "docs/features/category-tree/implementation-guide.md" "docs/features/category-tree/implementation-guide.md"
move_file "docs/features/category-tree/requirements.md" "docs/features/category-tree/requirements.md"

# AI Integration (partially implemented)
move_file "docs/features/ai-integration/COMPLETE_FINANCIAL_ANALYSIS.md" "docs/features/ai-integration/complete-analysis.md"
move_file "docs/features/ai-integration/requirements/ai-requirements.md" "docs/features/ai-integration/requirements.md"

move_file "docs/features/ai-integration/ai-direct-integration/DEPLOYMENT_GUIDE.md" "docs/features/ai-integration/direct/deployment.md"
move_file "docs/features/ai-integration/ai-direct-integration/GEMINI_SCALABILITY_COST_ANALYSIS.md" "docs/features/ai-integration/direct/scalability.md"
move_file "docs/features/ai-integration/ai-direct-integration/IMPLEMENTATION_GUIDE.md" "docs/features/ai-integration/direct/implementation.md"
move_file "docs/features/ai-integration/ai-direct-integration/SESSION_MANAGEMENT.md" "docs/features/ai-integration/direct/session-management.md"
move_file "docs/features/ai-integration/ai-direct-integration/SSE_SCALABLE_ARCHITECTURE.md" "docs/features/ai-integration/direct/sse-architecture.md"
move_file "docs/features/ai-direct-integration/implementation-guide.md" "docs/features/ai-integration/direct/alt-implementation.md"

move_file "docs/features/ai-integration/ai-indirect-integration/COPY_PROMPT_IMPLEMENTATION.md" "docs/features/ai-integration/indirect/copy-prompt.md"
move_file "docs/features/ai-indirect-integration/copy-prompt-multi-account-enhancement.md" "docs/features/ai-integration/indirect/multi-account.md"

move_file "docs/features/ai-integration/technical/README.md" "docs/features/ai-integration/technical/README.md"
move_file "docs/features/ai-integration/technical/ai-budget-creation.md" "docs/features/ai-integration/technical/ai-budget-creation.md"
move_file "docs/features/ai-integration/technical/backend-foundation.md" "docs/features/ai-integration/technical/backend-foundation.md"
move_file "docs/features/ai-integration/technical/bank-statement-ai-analysis.md" "docs/features/ai-integration/technical/bank-statement-analysis.md"
move_file "docs/features/ai-integration/technical/copy-prompt-ai.md" "docs/features/ai-integration/technical/copy-prompt-ai.md"
move_file "docs/features/ai-integration/technical/firebase-configuration.md" "docs/features/ai-integration/technical/firebase-config.md"
move_file "docs/features/ai-integration/technical/legal-compliance.md" "docs/features/ai-integration/technical/legal-compliance.md"
move_file "docs/features/ai-integration/technical/premium-ai-backend.md" "docs/features/ai-integration/technical/premium-backend.md"
move_file "docs/features/ai-integration/technical/premium-frontend-integration.md" "docs/features/ai-integration/technical/premium-frontend.md"
move_file "docs/features/ai-integration/technical/production-deployment.md" "docs/features/ai-integration/technical/production-deployment.md"
move_file "docs/features/ai-integration/technical/subscription-management.md" "docs/features/ai-integration/technical/subscription-management.md"
move_file "docs/features/ai-integration/technical/three-option-budget-creation-ui.md" "docs/features/ai-integration/technical/three-option-budget-ui.md"
move_file "docs/features/ai-integration/technical/turborepo-migration.md" "docs/features/ai-integration/technical/turborepo-migration.md"

echo ""
echo -e "${GREEN}Step 6: Moving roadmap (in-progress features)...${NC}"
echo ""

# Roadmap - move entire structure under features/roadmap/
move_file "docs/roadmap/features/README.md" "docs/features/roadmap/README.md"
move_file "docs/roadmap/features/IMPLEMENTATION_PHASES.md" "docs/features/roadmap/implementation-phases.md"
move_file "docs/roadmap/features/FEATURE_INTEGRATION_MAP.md" "docs/features/roadmap/integration-map.md"
move_file "docs/roadmap/features/PHASE_4_REQUIREMENTS.md" "docs/features/roadmap/phase-4-requirements.md"
move_file "docs/roadmap/features/PROGRESS_TRACKER.md" "docs/features/roadmap/progress-tracker.md"
move_file "docs/roadmap/features/UNIFIED_ARCHITECTURE.md" "docs/features/roadmap/unified-architecture.md"

move_file "docs/AI_REFACTOR_PHASE3_ROADMAP.md" "docs/features/roadmap/ai-refactor-phase3.md"
move_file "docs/BULK_TRANSACTION_RESOLUTION_PLAN.md" "docs/features/roadmap/bulk-transaction-plan.md"
move_file "docs/LESSONS_LEARNED.md" "docs/features/roadmap/lessons-learned.md"

# Receipt Tracking - move from features to roadmap (in-progress)
move_file "docs/features/RECEIPT_TRACKING.md" "docs/features/roadmap/receipt-tracking/README.md"
move_file "docs/roadmap/features/receipt-tracking/receipt-tracking-feature.md" "docs/features/roadmap/receipt-tracking/feature-spec.md"
move_file "docs/roadmap/features/receipt-tracking/full-text-indexing-research/full-text-search-complete-comparison.md" "docs/features/roadmap/receipt-tracking/full-text-indexing/comparison.md"
move_file "docs/roadmap/features/receipt-tracking/full-text-indexing-research/scaling-to-1-million-users.md" "docs/features/roadmap/receipt-tracking/full-text-indexing/scaling-1m-users.md"
move_file "docs/roadmap/features/receipt-tracking/requirements/ocr-requirements.md" "docs/features/roadmap/receipt-tracking/requirements/ocr-requirements.md"
move_file "docs/roadmap/features/receipt-tracking/requirements/receipt-api-contracts.md" "docs/features/roadmap/receipt-tracking/requirements/receipt-api-contracts.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/ai-ocr-integration.md" "docs/features/roadmap/receipt-tracking/technical-specs/ai-ocr-integration.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/api-endpoints.md" "docs/features/roadmap/receipt-tracking/technical-specs/api-endpoints.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/camera-integration.md" "docs/features/roadmap/receipt-tracking/technical-specs/camera-integration.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/cost-analysis.md" "docs/features/roadmap/receipt-tracking/technical-specs/cost-analysis.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/database-schema.md" "docs/features/roadmap/receipt-tracking/technical-specs/database-schema.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/grocery-list-optimization.md" "docs/features/roadmap/receipt-tracking/technical-specs/grocery-list-optimization.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/privacy-security.md" "docs/features/roadmap/receipt-tracking/technical-specs/privacy-security.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/testing-requirements.md" "docs/features/roadmap/receipt-tracking/technical-specs/testing-requirements.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/ui-components.md" "docs/features/roadmap/receipt-tracking/technical-specs/ui-components.md"
move_file "docs/roadmap/features/receipt-tracking/technical-specs/vision-api-service.md" "docs/features/roadmap/receipt-tracking/technical-specs/vision-api-service.md"

# Shopping Lists - move from features to roadmap (in-progress)
move_file "docs/features/SHOPPING_LISTS.md" "docs/features/roadmap/shopping-lists/README.md"

# Other roadmap features
move_file "docs/roadmap/features/notifications/README.md" "docs/features/roadmap/notifications/README.md"
move_file "docs/roadmap/features/planner-inflation-projections/README.md" "docs/features/roadmap/planner-inflation-projections/README.md"

echo ""
echo -e "${GREEN}Step 7: Moving deployment docs...${NC}"
echo ""

move_file "docs/CLOUD_RUN_DEPLOYMENT.md" "docs/deployment/cloud-run.md"
move_file "docs/deployment/CLOUD_RUN_SCALING_CONFIG.md" "docs/deployment/cloud-run-scaling.md"
move_file "docs/CLOUD_RUN_MIGRATION_LOG.md" "docs/deployment/cloud-run-migration-log.md"
move_file "docs/deployment/CLOUD_SQL_IAM_SETUP.md" "docs/deployment/cloud-sql-iam.md"
move_file "docs/deployment/firebase-deploy.md" "docs/deployment/firebase-deploy.md"
move_file "docs/deployment/firebase-deployment-flow.md" "docs/deployment/firebase-deployment-flow.md"
move_file "docs/deployment/firebase-emulator.md" "docs/deployment/firebase-emulator.md"
move_file "docs/PRODUCTION_DEPLOYMENT.md" "docs/deployment/production-deployment.md"

move_file "docs/deployment/android-deployment-guide.md" "docs/deployment/android/deployment-guide.md"
move_file "docs/android-emulator/setup-android-emulator-device.md" "docs/deployment/android/emulator-setup.md"
move_file "docs/deployment/ios-test-deployment.md" "docs/deployment/ios/test-deployment.md"

echo ""
echo -e "${GREEN}Step 8: Moving integration docs...${NC}"
echo ""

move_file "docs/STRIPE_INTEGRATION.md" "docs/integrations/stripe/README.md"
move_file "docs/setup/stripe/LOCAL_TESTING.md" "docs/integrations/stripe/local-testing.md"
move_file "docs/setup/stripe/QUICK_REFERENCE.md" "docs/integrations/stripe/quick-reference.md"
move_file "docs/setup/stripe/README.md" "docs/integrations/stripe/setup.md"
move_file "docs/setup/stripe/TESTING_GUIDE.md" "docs/integrations/stripe/testing-guide.md"
move_file "docs/setup/stripe/TROUBLESHOOTING.md" "docs/integrations/stripe/troubleshooting.md"

move_file "docs/setup/firebase/firebase-setup.md" "docs/integrations/firebase/setup.md"
move_file "docs/setup/firebase/firebase-configuration-guide.md" "docs/integrations/firebase/configuration-guide.md"
move_file "docs/setup/firebase/firebase-google-sign-In-debug-keystore-setup.md" "docs/integrations/firebase/google-signin-debug.md"

move_file "docs/setup/google-cloud-vision/google-cloud-vision-setup.md" "docs/integrations/google-cloud-vision/setup.md"
move_file "docs/GEMINI_SETUP.md" "docs/integrations/gemini/setup.md"

move_file "docs/email-send-system/email-send-system.md" "docs/integrations/email-send-system/README.md"
move_file "docs/google-cloud-functions/cloud-functions-deployment-guide.md" "docs/integrations/cloud-functions/deployment-guide.md"

echo ""
echo -e "${GREEN}Step 9: Moving development docs...${NC}"
echo ""

move_file "docs/MULTI_INSTANCE_DEVELOPMENT.md" "docs/development/multi-instance-development.md"

move_file "docs/coding-standards/rxjs-subscription-pattern-in-react-components.md" "docs/development/coding-standards/rxjs-subscriptions.md"
move_file "docs/manual-test-scripts/planner-item-event-changes.md" "docs/development/testing/manual-scripts.md"

move_file "docs/DATE_PATTERNS.md" "docs/development/patterns/date-patterns.md"
move_file "docs/HISTORY_SEARCH_STRATEGY.md" "docs/development/patterns/history-search.md"

move_file "docs/TROUBLESHOOTING_CORS.md" "docs/development/troubleshooting/cors.md"
move_file "docs/FIRESTORE_RATE_LIMITING.md" "docs/development/troubleshooting/firestore-rate-limiting.md"

move_file "docs/refactor/README.md" "docs/development/refactoring/README.md"
move_file "docs/refactor/phase-1-nextjs-to-hono.md" "docs/development/refactoring/phase-1-nextjs-hono.md"
move_file "docs/refactor/phase-2-postgresql-foundation.md" "docs/development/refactoring/phase-2-postgresql.md"
move_file "docs/refactor/phase-3-repository-pattern.md" "docs/development/refactoring/phase-3-repository.md"
move_file "docs/refactor/phase-4-realtime-offline.md" "docs/development/refactoring/phase-4-realtime-offline.md"
move_file "docs/refactor/phase-5-testing-optimization.md" "docs/development/refactoring/phase-5-testing.md"
move_file "docs/refactor/refactor.md" "docs/development/refactoring/overview.md"
move_file "docs/refactor/simplified-migration-strategy.md" "docs/development/refactoring/simplified-strategy.md"
move_file "docs/refactors/UI_TAB_REFACTOR_FOR_GOALS.md" "docs/development/refactoring/ui-tab-refactor.md"

echo ""
echo -e "${GREEN}Step 10: Moving requirements docs...${NC}"
echo ""

move_file "docs/requirements/README.md" "docs/requirements/README.md"
move_file "docs/requirements/requirements-and-technical-specification.md" "docs/requirements/requirements-and-technical-specification.md"

move_file "docs/requirements/components/treeview-requirements.md" "docs/requirements/components/treeview-requirements.md"

move_file "docs/requirements/features/api/budget-tracker-service.md" "docs/requirements/features/api/budget-tracker-service.md"
move_file "docs/requirements/features/api/data-models.md" "docs/requirements/features/api/data-models.md"
move_file "docs/requirements/features/api/firebase-service.md" "docs/requirements/features/api/firebase-service.md"

move_file "docs/requirements/features/app-settings/about.md" "docs/requirements/features/app-settings/about.md"
move_file "docs/requirements/features/app-settings/account.md" "docs/requirements/features/app-settings/account.md"
move_file "docs/requirements/features/app-settings/app-settings.md" "docs/requirements/features/app-settings/app-settings.md"
move_file "docs/requirements/features/app-settings/appearance.md" "docs/requirements/features/app-settings/appearance.md"
move_file "docs/requirements/features/app-settings/play-store-subscription-integration.md" "docs/requirements/features/app-settings/play-store-subscription-integration.md"
move_file "docs/requirements/features/app-settings/subscription.md" "docs/requirements/features/app-settings/subscription.md"

move_file "docs/requirements/features/budget-tracker/accounts-management.md" "docs/requirements/features/budget-tracker/accounts-management.md"
move_file "docs/requirements/features/budget-tracker/budget-tracker.md" "docs/requirements/features/budget-tracker/budget-tracker.md"
move_file "docs/requirements/features/budget-tracker/budgets-management.md" "docs/requirements/features/budget-tracker/budgets-management.md"
move_file "docs/requirements/features/budget-tracker/categories-management.md" "docs/requirements/features/budget-tracker/categories-management.md"
move_file "docs/requirements/features/budget-tracker/history.md" "docs/requirements/features/budget-tracker/history.md"
move_file "docs/requirements/features/budget-tracker/items-management.md" "docs/requirements/features/budget-tracker/items-management.md"
move_file "docs/requirements/features/budget-tracker/planner.md" "docs/requirements/features/budget-tracker/planner.md"

move_file "docs/requirements/features/export-backup/export-backup-technical-specs.md" "docs/requirements/features/export-backup/export-backup-technical-specs.md"
move_file "docs/requirements/features/export-backup/export-import-requirements.md" "docs/requirements/features/export-backup/export-import-requirements.md"

move_file "docs/requirements/technical/performance-considerations.md" "docs/requirements/technical/performance-considerations.md"

echo ""
echo -e "${GREEN}Step 11: Moving authentication, security, and setup docs...${NC}"
echo ""

move_file "docs/authentication/passkeys-decision.md" "docs/authentication/passkeys-decision.md"
move_file "docs/authentication/quick-auth-setup-guide.md" "docs/authentication/quick-auth-setup-guide.md"

move_file "docs/security/premium-by-default.md" "docs/security/premium-by-default.md"

move_file "docs/setup/MANUAL_PREMIUM_OVERRIDE.md" "docs/setup/manual-premium-override.md"
move_file "docs/setup/PHASE_4_SETUP_GUIDE.md" "docs/setup/phase-4-setup-guide.md"
move_file "docs/setup/copy-prompt-setup.md" "docs/setup/copy-prompt-setup.md"
move_file "docs/setup/legal-compliance-setup.md" "docs/setup/legal-compliance-setup.md"
move_file "docs/setup/premium-features-setup.md" "docs/setup/premium-features-setup.md"
move_file "docs/setup/android/android-setup.md" "docs/setup/android/android-setup.md"
move_file "docs/deployment/cloud-sql-setup.md" "docs/setup/postgresql/cloud-sql-setup.md"

echo ""
echo -e "${GREEN}Step 12: Moving business docs...${NC}"
echo ""

move_file "docs/business-formation/business-setup.md" "docs/business/formation/business-setup.md"
move_file "docs/business-formation/trademarks/trademark-filing-global.md" "docs/business/formation/trademarks/trademark-filing-global.md"
move_file "docs/business-formation/trademarks/trademark-filing-usa.md" "docs/business/formation/trademarks/trademark-filing-usa.md"

move_file "docs/business-model/business-context.md" "docs/business/model/business-context.md"
move_file "docs/business-model/business-model.md" "docs/business/model/business-model.md"
move_file "docs/business-model/competition/list-of-competitors.md" "docs/business/model/competition/list-of-competitors.md"

move_file "docs/marketing/VIRAL_STRATEGY.md" "docs/business/marketing/viral-strategy.md"
move_file "docs/marketing/about-us.md" "docs/business/marketing/about-us.md"
move_file "docs/marketing/eb-product-philosophy.md" "docs/business/marketing/product-philosophy.md"

move_file "docs/google-play-store/app-profile.md" "docs/business/google-play-store/app-profile.md"

move_file "docs/legal-costs/standard-consumer-app.md" "docs/business/legal-costs/standard-consumer-app.md"
move_file "docs/legal-costs/plaid-integration/fintech-compliance-costs.md" "docs/business/legal-costs/fintech-compliance-costs.md"
move_file "docs/legal-costs/plaid-integration/plaid-firebase-integration.md" "docs/business/legal-costs/plaid-integration.md"

echo ""
echo -e "${GREEN}Step 13: Moving legal and operations docs...${NC}"
echo ""

move_file "docs/legal/DATA_BREACH_RESPONSE.md" "docs/legal/data-breach-response.md"
move_file "docs/legal/LEGAL_RISK_ASSESSMENT.md" "docs/legal/legal-risk-assessment.md"
move_file "docs/legal/NON_CODEABLE_REQUIREMENTS.md" "docs/legal/non-codeable-requirements.md"

move_file "docs/SOPs/Support Tech Onboarding Guide.md" "docs/operations/onboarding/support-tech-onboarding-guide.md"

echo ""
echo -e "${GREEN}Step 14: Removing empty directories...${NC}"
echo ""

# Remove old empty directories
find apps/backend/docs apps/mobile/docs docs/roadmap docs/refactor docs/refactors -type d -empty -delete 2>/dev/null || true
rmdir apps/backend/docs 2>/dev/null || true
rmdir apps/mobile/docs 2>/dev/null || true

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}File moves complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "${YELLOW}Next: Update markdown links to match new paths...${NC}"
echo -e "${YELLOW}(This will scan all .md files and update relative paths)${NC}"
echo ""
echo -e "${YELLOW}Press Enter to continue or Ctrl+C to stop...${NC}"
read

echo ""
echo -e "${GREEN}Step 15: Updating markdown links...${NC}"
echo ""

# Create a Python script to update links
cat > /tmp/update_md_links.py << 'PYTHON_SCRIPT'
#!/usr/bin/env python3
import os
import re
from pathlib import Path

# Mapping of old paths to new paths
PATH_MAP = {
    # Backend docs
    'apps/backend/README.md': 'docs/backend/README.md',
    'apps/backend/REFACTORING_NOTES.md': 'docs/backend/refactoring-notes.md',
    'apps/backend/docs/ARCHITECTURE.md': 'docs/backend/architecture.md',
    'apps/backend/docs/DEVELOPMENT.md': 'docs/backend/development.md',
    'apps/backend/docs/TESTING.md': 'docs/backend/testing.md',
    'apps/backend/docs/SPECIFICATION.md': 'docs/backend/specification.md',
    'apps/backend/docs/CLOUD_ARMOR_SETUP.md': 'docs/backend/deployment/cloud-armor.md',
    'apps/backend/docs/CLOUD_SCHEDULER.md': 'docs/backend/deployment/cloud-scheduler.md',
    'apps/backend/docs/CLOUD_SQL_SETUP.md': 'docs/backend/deployment/cloud-sql.md',
    'apps/backend/docs/COMPATIBILITY_CHECK.md': 'docs/backend/deployment/compatibility-check.md',
    'apps/backend/docs/LOG_ANALYSIS.md': 'docs/backend/infrastructure/log-analysis.md',
    'apps/backend/docs/REDIS_SSE_STRATEGY.md': 'docs/backend/infrastructure/redis-sse.md',
    'apps/backend/docs/SYSTEM_ARCHITECTURE_DIAGRAM.md': 'docs/backend/infrastructure/system-diagram.md',
    'apps/backend/docs/BUDGET_SHARING_PUBLIC.md': 'docs/backend/infrastructure/budget-sharing-public.md',
    'apps/backend/docs/security/ACCESS_CONTROL.md': 'docs/backend/security/access-control.md',
    'apps/backend/docs/security/IMPLEMENTATION_PLAN.md': 'docs/backend/security/implementation-plan.md',
    'apps/backend/docs/security/RLS-GUIDE.md': 'docs/backend/security/rls-guide.md',
    'apps/backend/docs/security/SECURITY.md': 'docs/backend/security/security.md',
    'apps/backend/docs/security/rls-verification.md': 'docs/backend/security/rls-verification.md',
    'apps/backend/docs/security/security-audit-report.md': 'docs/backend/security/audit-report.md',

    # Mobile docs
    'apps/mobile/ENVIRONMENT_CONFIGURATION.md': 'docs/mobile/environment.md',
    'apps/mobile/docs/API_QUICK_REFERENCE.md': 'docs/mobile/api-reference.md',
    'apps/mobile/docs/MIGRATION_GUIDE.md': 'docs/mobile/migration-guide.md',

    # Architecture
    'docs/application-overview.md': 'docs/architecture/overview.md',
    'docs/SSE_OFFLINE_IMPLEMENTATION.md': 'docs/architecture/sse-offline.md',
    'docs/BUDGET_BACKUP_RESTORE_AI_CREATION_ARCHITECTURE.md': 'docs/architecture/backup-restore-ai.md',
    'docs/TRANSACTION_MATCHING_ARCHITECTURE.md': 'docs/architecture/transaction-matching.md',

    # Database
    'docs/PostgreSQL-Integration-Guide.md': 'docs/database/postgres-integration.md',
    'docs/PostgreSQL-Index-Strategy.md': 'docs/database/postgres-indexes.md',
    'docs/PostgreSQL-Query-Plans.md': 'docs/database/postgres-query-plans.md',
    'docs/PostgreSQL-Quick-Reference.md': 'docs/database/postgres-quick-reference.md',
    'docs/PostgreSQL-Sort-Indexes.md': 'docs/database/postgres-sort-indexes.md',
    'docs/cloud-sql-proxy-setup.md': 'docs/database/cloud-sql-proxy.md',
    'docs/FIELD_NAME_MIGRATION_GUIDE.md': 'docs/database/field-migration.md',

    # Features
    'docs/features/BUDGET_SHARING.md': 'docs/features/budget-sharing/README.md',
    'docs/features/BUDGET_SHARING_POSTGRESQL.md': 'docs/features/budget-sharing/postgresql.md',
    'docs/features/TRANSACTION_MATCHING.md': 'docs/features/transaction-matching/README.md',
    'docs/features/GLOBAL_GOALS_V2.md': 'docs/features/global-goals/README.md',
    'docs/features/UI_NAVIGATION.md': 'docs/features/ui-navigation/README.md',
    'docs/features/RECEIPT_TRACKING.md': 'docs/features/roadmap/receipt-tracking/README.md',
    'docs/features/SHOPPING_LISTS.md': 'docs/features/roadmap/shopping-lists/README.md',

    # Roadmap
    'docs/AI_REFACTOR_PHASE3_ROADMAP.md': 'docs/features/roadmap/ai-refactor-phase3.md',
    'docs/BULK_TRANSACTION_RESOLUTION_PLAN.md': 'docs/features/roadmap/bulk-transaction-plan.md',
    'docs/LESSONS_LEARNED.md': 'docs/features/roadmap/lessons-learned.md',

    # Deployment
    'docs/CLOUD_RUN_DEPLOYMENT.md': 'docs/deployment/cloud-run.md',
    'docs/CLOUD_RUN_MIGRATION_LOG.md': 'docs/deployment/cloud-run-migration-log.md',
    'docs/PRODUCTION_DEPLOYMENT.md': 'docs/deployment/production-deployment.md',

    # Integrations
    'docs/STRIPE_INTEGRATION.md': 'docs/integrations/stripe/README.md',
    'docs/GEMINI_SETUP.md': 'docs/integrations/gemini/setup.md',

    # Development
    'docs/MULTI_INSTANCE_DEVELOPMENT.md': 'docs/development/multi-instance-development.md',
    'docs/DATE_PATTERNS.md': 'docs/development/patterns/date-patterns.md',
    'docs/HISTORY_SEARCH_STRATEGY.md': 'docs/development/patterns/history-search.md',
    'docs/TROUBLESHOOTING_CORS.md': 'docs/development/troubleshooting/cors.md',
    'docs/FIRESTORE_RATE_LIMITING.md': 'docs/development/troubleshooting/firestore-rate-limiting.md',

    # Legal
    'docs/legal/DATA_BREACH_RESPONSE.md': 'docs/legal/data-breach-response.md',
    'docs/legal/LEGAL_RISK_ASSESSMENT.md': 'docs/legal/legal-risk-assessment.md',
    'docs/legal/NON_CODEABLE_REQUIREMENTS.md': 'docs/legal/non-codeable-requirements.md',
}

def calculate_relative_path(from_file, to_file):
    """Calculate relative path from one file to another"""
    from_path = Path(from_file).parent
    to_path = Path(to_file)

    try:
        rel_path = os.path.relpath(to_path, from_path)
        return rel_path
    except ValueError:
        # If on different drives (Windows), return absolute path
        return to_file

def update_links_in_file(filepath, path_map):
    """Update markdown links in a file"""
    try:
        with open(filepath, 'r', encoding='utf-8') as f:
            content = f.read()
    except Exception as e:
        print(f"Error reading {filepath}: {e}")
        return False

    original_content = content
    changes_made = False

    # Pattern for markdown links: [text](path.md) or [text](path.md#anchor)
    link_pattern = r'\[([^\]]+)\]\(([^)]+)\)'

    def replace_link(match):
        nonlocal changes_made
        link_text = match.group(1)
        link_path = match.group(2)

        # Skip external links
        if link_path.startswith(('http://', 'https://', 'mailto:', '#')):
            return match.group(0)

        # Split anchor if present
        anchor = ''
        if '#' in link_path:
            link_path, anchor = link_path.split('#', 1)
            anchor = '#' + anchor

        # Try to resolve the old path
        for old_path, new_path in path_map.items():
            if link_path.endswith(old_path) or old_path.endswith(link_path):
                # Calculate new relative path from current file to new location
                new_rel_path = calculate_relative_path(filepath, new_path)
                changes_made = True
                return f'[{link_text}]({new_rel_path}{anchor})'

        return match.group(0)

    content = re.sub(link_pattern, replace_link, content)

    if changes_made:
        try:
            with open(filepath, 'w', encoding='utf-8') as f:
                f.write(content)
            print(f"✓ Updated links in: {filepath}")
            return True
        except Exception as e:
            print(f"✗ Error writing {filepath}: {e}")
            return False

    return False

def main():
    repo_root = Path.cwd()
    updated_files = []

    # Find all markdown files
    md_files = list(repo_root.glob('**/*.md'))

    # Exclude node_modules and .git
    md_files = [f for f in md_files if 'node_modules' not in str(f) and '.git' not in str(f)]

    print(f"Scanning {len(md_files)} markdown files...\n")

    for md_file in md_files:
        rel_path = str(md_file.relative_to(repo_root))
        if update_links_in_file(md_file, PATH_MAP):
            updated_files.append(rel_path)

    print(f"\n{len(updated_files)} files updated with new links")

    if updated_files:
        print("\nUpdated files:")
        for f in updated_files[:20]:  # Show first 20
            print(f"  - {f}")
        if len(updated_files) > 20:
            print(f"  ... and {len(updated_files) - 20} more")

if __name__ == '__main__':
    main()
PYTHON_SCRIPT

chmod +x /tmp/update_md_links.py
python3 /tmp/update_md_links.py

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}Migration Complete!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Commit changes
echo -e "${YELLOW}Creating git commit...${NC}"
git add -A
git commit -m "docs: reorganize documentation structure

- Move all backend docs to docs/backend/
- Move all mobile docs to docs/mobile/
- Consolidate database docs in docs/database/
- Organize features by implementation status:
  - docs/features/ = implemented features
  - docs/features/roadmap/ = in-progress/planned features
- Group deployment, integration, and development docs
- Update all markdown link references to new paths
- Rename files to lowercase-with-hyphens convention
- Create clear folder hierarchy without number prefixes

This reorganization improves:
- Discoverability: Clear separation by concern
- Maintainability: Related docs grouped together
- Consistency: Uniform naming convention
- Onboarding: Easier for new developers to navigate"

echo ""
echo -e "${GREEN}✓ All changes committed to branch: ${BRANCH_NAME}${NC}"
echo ""
echo -e "${YELLOW}Next steps:${NC}"
echo "1. Review the changes:"
echo "   git log --stat"
echo "   git diff main"
echo ""
echo "2. Test that documentation links work correctly"
echo ""
echo "3. If everything looks good, merge to main:"
echo "   git checkout main"
echo "   git merge ${BRANCH_NAME}"
echo ""
echo "4. If you need to undo:"
echo "   git checkout main"
echo "   git branch -D ${BRANCH_NAME}"
echo ""
