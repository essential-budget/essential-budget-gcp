#!/bin/bash
#
# upgrade-to-tier-3.sh
#
# Upgrades infrastructure from Tier 2 (100k MAU) to Tier 3 (500k MAU)
#
# Tier 3 Configuration:
# - Cloud Run: 350 max instances, 1Gi RAM, 2 vCPU
# - Cloud SQL: db-custom-8-30720 (8 vCPU, 30GB RAM)
# - Redis: 16GB
# - DB Pool: 25 connections/instance
# - Total Capacity: 28,000 concurrent requests, 8,750 DB connections
#
# Usage: ./scripts/infrastructure/upgrade-to-tier-3.sh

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

# Tier 3 Target Configuration
TARGET_CLOUD_RUN_MAX_INSTANCES=350
TARGET_CLOUD_RUN_MIN_INSTANCES=3
TARGET_CLOUD_RUN_MEMORY="1Gi"
TARGET_CLOUD_RUN_CPU=2  # Upgrade to 2 vCPU for better performance
TARGET_CLOUD_SQL_TIER="db-custom-8-30720"  # 8 vCPU, 30GB RAM
TARGET_REDIS_MEMORY_GB=16
TARGET_DB_POOL_SIZE=25

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Tier 3 Upgrade (500k MAU)${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Show current configuration
echo -e "${YELLOW}📋 Current Configuration:${NC}"
./scripts/infrastructure/show-infrastructure.sh

echo ""
echo -e "${YELLOW}⚠️  UPGRADE PLAN:${NC}"
echo ""
echo "  This script will upgrade your infrastructure to Tier 3 (500k MAU):"
echo ""
echo "  Cloud Run:"
echo "    → Max Instances: $TARGET_CLOUD_RUN_MAX_INSTANCES"
echo "    → Min Instances: $TARGET_CLOUD_RUN_MIN_INSTANCES (always-on)"
echo "    → Memory: $TARGET_CLOUD_RUN_MEMORY"
echo "    → CPU: $TARGET_CLOUD_RUN_CPU vCPU (upgraded for performance)"
echo "    → Capacity: 28,000 concurrent requests"
echo ""
echo "  Cloud SQL:"
echo "    → Tier: $TARGET_CLOUD_SQL_TIER (8 vCPU, 30GB RAM)"
echo "    → ⚠️  Will cause 5-10 minutes downtime"
echo "    → Consider adding read replicas at this scale"
echo ""
echo "  Redis:"
echo "    → Memory: ${TARGET_REDIS_MEMORY_GB}GB"
echo "    → Capacity: ~80,000 QPS"
echo "    → ⚠️  Will cause brief downtime"
echo ""
echo "  Database Pool:"
echo "    → Pool Size: $TARGET_DB_POOL_SIZE/instance"
echo "    → Total Connections: 8,750 (350 × 25)"
echo ""
echo "  Estimated Cost:"
echo "    → ~\$2,850-4,850/month (up from ~\$540-870/month)"
echo ""

read -p "Do you want to proceed with the upgrade? (yes/no): " -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${RED}Upgrade cancelled.${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}🚀 Starting Tier 3 upgrade...${NC}"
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

# Update the comment to reflect Tier 3
sed -i.bak 's/# Recommended: .* for .*/# Recommended: 25 for Tier 3 (500k MAU with db-custom-8-30720)/' backend.env.yaml
sed -i.bak 's/# Example: .* instances × .* connections = .* total connections.*/# Example: 350 instances × 25 connections = 8,750 total connections (safe for db-custom-8-30720)/' backend.env.yaml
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
echo -e "${GREEN}✅ Tier 3 upgrade completed successfully!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Your infrastructure now supports 500,000 MAU:"
echo ""
echo "    → 28,000 concurrent requests"
echo "    → 8,750 database connections"
echo "    → ~80,000 Redis QPS"
echo ""
echo "  Performance Optimization Recommendations:"
echo "    → Consider adding Cloud SQL read replicas"
echo "    → Implement Redis caching for frequently accessed data"
echo "    → Monitor database query performance"
echo ""
echo "  Upgrade to Tier 4 when you reach 750k-1M MAU"
echo ""
