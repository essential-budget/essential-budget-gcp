#!/bin/bash
#
# upgrade-to-tier-2.sh
#
# Upgrades infrastructure from Tier 1 (10k MAU) to Tier 2 (100k MAU)
#
# Tier 2 Configuration:
# - Cloud Run: 75 max instances, 1Gi RAM, 1 vCPU
# - Cloud SQL: db-custom-2-7680 (2 vCPU, 7.5GB RAM)
# - Redis: 4GB
# - DB Pool: 25 connections/instance
# - Total Capacity: 6,000 concurrent requests, 1,875 DB connections
#
# Usage: ./scripts/infrastructure/upgrade-to-tier-2.sh

set -euo pipefail

# Colors for output
BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Configuration
PROJECT_ID="your-firebase-app"
REGION="us-central1"
CLOUD_RUN_SERVICE="backend"
CLOUD_SQL_INSTANCE="your-app-prod"
REDIS_INSTANCE="redis-pubsub"

# Tier 2 Target Configuration
TARGET_CLOUD_RUN_MAX_INSTANCES=75
TARGET_CLOUD_RUN_MIN_INSTANCES=1  # Reduce cold starts
TARGET_CLOUD_RUN_MEMORY="1Gi"
TARGET_CLOUD_RUN_CPU=1
TARGET_CLOUD_SQL_TIER="db-custom-2-7680"  # 2 vCPU, 7.5GB RAM
TARGET_REDIS_MEMORY_GB=4
TARGET_DB_POOL_SIZE=25

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Tier 2 Upgrade (100k MAU)${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Show current configuration
echo -e "${YELLOW}📋 Current Configuration:${NC}"
./scripts/infrastructure/show-infrastructure.sh

echo ""
echo -e "${YELLOW}⚠️  UPGRADE PLAN:${NC}"
echo ""
echo "  This script will upgrade your infrastructure to Tier 2 (100k MAU):"
echo ""
echo "  Cloud Run:"
echo "    → Max Instances: $TARGET_CLOUD_RUN_MAX_INSTANCES"
echo "    → Min Instances: $TARGET_CLOUD_RUN_MIN_INSTANCES (always-on)"
echo "    → Memory: $TARGET_CLOUD_RUN_MEMORY"
echo "    → CPU: $TARGET_CLOUD_RUN_CPU vCPU"
echo "    → Capacity: 6,000 concurrent requests"
echo ""
echo "  Cloud SQL:"
echo "    → Tier: $TARGET_CLOUD_SQL_TIER (2 vCPU, 7.5GB RAM)"
echo "    → ⚠️  Will cause 5-10 minutes downtime"
echo ""
echo "  Redis:"
echo "    → Memory: ${TARGET_REDIS_MEMORY_GB}GB"
echo "    → Capacity: ~20,000 QPS"
echo "    → ⚠️  Will cause brief downtime"
echo ""
echo "  Database Pool:"
echo "    → Pool Size: $TARGET_DB_POOL_SIZE/instance"
echo "    → Total Connections: 1,875 (75 × 25)"
echo ""
echo "  Estimated Cost:"
echo "    → ~\$540-870/month (up from ~\$180-270/month)"
echo ""

read -p "Do you want to proceed with the upgrade? (yes/no): " -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${RED}Upgrade cancelled.${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}🚀 Starting Tier 2 upgrade...${NC}"
echo ""

# ===========================
# Step 1: Upgrade Cloud SQL
# ===========================
echo -e "${BLUE}[1/5]${NC} Upgrading Cloud SQL tier..."
echo "  This will cause 5-10 minutes of downtime."
echo ""

gcloud sql instances patch "$CLOUD_SQL_INSTANCE" \
  --tier="$TARGET_CLOUD_SQL_TIER"

echo -e "${GREEN}✓ Cloud SQL upgraded successfully${NC}"
echo ""

# ===========================
# Step 2: Upgrade Redis
# ===========================
echo -e "${BLUE}[2/5]${NC} Upgrading Redis memory..."
echo "  This will cause brief downtime during failover."
echo ""

gcloud redis instances update "$REDIS_INSTANCE" \
  --region="$REGION" \
  --size="$TARGET_REDIS_MEMORY_GB"

echo -e "${GREEN}✓ Redis upgraded successfully${NC}"
echo ""

# ===========================
# Step 3: Update Cloud Run
# ===========================
echo -e "${BLUE}[3/5]${NC} Updating Cloud Run configuration..."
echo ""

gcloud run services update "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --min-instances="$TARGET_CLOUD_RUN_MIN_INSTANCES" \
  --max-instances="$TARGET_CLOUD_RUN_MAX_INSTANCES" \
  --memory="$TARGET_CLOUD_RUN_MEMORY" \
  --cpu="$TARGET_CLOUD_RUN_CPU"

echo -e "${GREEN}✓ Cloud Run updated successfully${NC}"
echo ""

# ===========================
# Step 4: Update DB Pool Size
# ===========================
echo -e "${BLUE}[4/5]${NC} Updating database pool size in backend.env.yaml..."
echo ""

# Update backend.env.yaml with new pool size
sed -i.bak "s/^DB_POOL_SIZE: '[0-9]*'/DB_POOL_SIZE: '$TARGET_DB_POOL_SIZE'/" backend.env.yaml
rm backend.env.yaml.bak

# Update the comment to reflect Tier 2
sed -i.bak 's/# Recommended: .* for .*/# Recommended: 25 for Tier 2 (100k MAU with db-custom-2-7680)/' backend.env.yaml
sed -i.bak 's/# Example: .* instances × .* connections = .* total connections.*/# Example: 75 instances × 25 connections = 1,875 total connections (safe for db-custom-2-7680)/' backend.env.yaml
rm backend.env.yaml.bak

echo -e "${GREEN}✓ Database pool size updated${NC}"
echo ""

# ===========================
# Step 5: Deploy Configuration
# ===========================
echo -e "${BLUE}[5/5]${NC} Deploying updated configuration..."
echo ""

./scripts/security/secrets/set-prod-vars.sh

# Re-apply Cloud Run resource settings (set-prod-vars.sh doesn't preserve them)
gcloud run services update "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --min-instances="$TARGET_CLOUD_RUN_MIN_INSTANCES" \
  --max-instances="$TARGET_CLOUD_RUN_MAX_INSTANCES" \
  --memory="$TARGET_CLOUD_RUN_MEMORY" \
  --cpu="$TARGET_CLOUD_RUN_CPU"

echo -e "${GREEN}✓ Configuration deployed${NC}"
echo ""

# ===========================
# Verification
# ===========================
echo -e "${GREEN}🔍 Verifying upgrade...${NC}"
echo ""

./scripts/infrastructure/show-infrastructure.sh

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}✅ Tier 2 upgrade completed successfully!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Your infrastructure now supports 100,000 MAU:"
echo ""
echo "    → 6,000 concurrent requests"
echo "    → 1,875 database connections"
echo "    → ~20,000 Redis QPS"
echo ""
echo "  Upgrade to Tier 3 when you reach 150k-200k MAU"
echo ""
