#!/bin/bash
#
# upgrade-to-tier-4.sh
#
# Upgrades infrastructure from Tier 3 (500k MAU) to Tier 4 (1M MAU)
#
# Tier 4 Configuration:
# - Cloud Run: 700 max instances, 1Gi RAM, 2 vCPU
# - Cloud SQL: db-custom-16-61440 (16 vCPU, 60GB RAM) + 2 read replicas
# - Redis: 32GB
# - DB Pool: 25 connections/instance
# - Total Capacity: 56,000 concurrent requests, 17,500 DB connections
#
# Usage: ./scripts/infrastructure/upgrade-to-tier-4.sh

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

# Tier 4 Target Configuration
TARGET_CLOUD_RUN_MAX_INSTANCES=700
TARGET_CLOUD_RUN_MIN_INSTANCES=5
TARGET_CLOUD_RUN_MEMORY="1Gi"
TARGET_CLOUD_RUN_CPU=2
TARGET_CLOUD_SQL_TIER="db-custom-16-61440"  # 16 vCPU, 60GB RAM
TARGET_REDIS_MEMORY_GB=32
TARGET_DB_POOL_SIZE=25

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Tier 4 Upgrade (1M MAU)${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Show current configuration
echo -e "${YELLOW}📋 Current Configuration:${NC}"
./scripts/infrastructure/show-infrastructure.sh

echo ""
echo -e "${YELLOW}⚠️  UPGRADE PLAN:${NC}"
echo ""
echo "  This script will upgrade your infrastructure to Tier 4 (1M MAU):"
echo ""
echo "  Cloud Run:"
echo "    → Max Instances: $TARGET_CLOUD_RUN_MAX_INSTANCES"
echo "    → Min Instances: $TARGET_CLOUD_RUN_MIN_INSTANCES (always-on)"
echo "    → Memory: $TARGET_CLOUD_RUN_MEMORY"
echo "    → CPU: $TARGET_CLOUD_RUN_CPU vCPU"
echo "    → Capacity: 56,000 concurrent requests"
echo ""
echo "  Cloud SQL:"
echo "    → Tier: $TARGET_CLOUD_SQL_TIER (16 vCPU, 60GB RAM)"
echo "    → ⚠️  Will cause 5-10 minutes downtime"
echo "    → ⚠️  IMPORTANT: You should create 2 read replicas after this upgrade"
echo ""
echo "  Redis:"
echo "    → Memory: ${TARGET_REDIS_MEMORY_GB}GB"
echo "    → Capacity: ~160,000 QPS"
echo "    → ⚠️  Will cause brief downtime"
echo ""
echo "  Database Pool:"
echo "    → Pool Size: $TARGET_DB_POOL_SIZE/instance"
echo "    → Total Connections: 17,500 (700 × 25)"
echo ""
echo "  Estimated Cost:"
echo "    → ~\$9,000-13,300/month (up from ~\$2,850-4,850/month)"
echo ""
echo "  Post-Upgrade Manual Steps Required:"
echo "    1. Create 2 Cloud SQL read replicas for read traffic"
echo "    2. Implement read/write splitting in application"
echo "    3. Set up advanced monitoring and alerting"
echo ""

read -p "Do you want to proceed with the upgrade? (yes/no): " -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${RED}Upgrade cancelled.${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}🚀 Starting Tier 4 upgrade...${NC}"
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

# Update the comment to reflect Tier 4
sed -i.bak 's/# Recommended: .* for .*/# Recommended: 25 for Tier 4 (1M MAU with db-custom-16-61440)/' backend.env.yaml
sed -i.bak 's/# Example: .* instances × .* connections = .* total connections.*/# Example: 700 instances × 25 connections = 17,500 total connections (safe for db-custom-16-61440)/' backend.env.yaml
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
echo -e "${GREEN}✅ Tier 4 upgrade completed successfully!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Your infrastructure now supports 1,000,000 MAU:"
echo ""
echo "    → 56,000 concurrent requests"
echo "    → 17,500 database connections"
echo "    → ~160,000 Redis QPS"
echo ""
echo -e "${YELLOW}⚠️  REQUIRED NEXT STEPS:${NC}"
echo ""
echo "  1. Create Cloud SQL Read Replicas:"
echo ""
echo "     # Create replica 1 (general read traffic)"
echo "     gcloud sql instances create ${CLOUD_SQL_INSTANCE}-replica-1 \\"
echo "       --master-instance-name=$CLOUD_SQL_INSTANCE \\"
echo "       --region=$REGION \\"
echo "       --tier=$TARGET_CLOUD_SQL_TIER"
echo ""
echo "     # Create replica 2 (analytics/reporting)"
echo "     gcloud sql instances create ${CLOUD_SQL_INSTANCE}-replica-2 \\"
echo "       --master-instance-name=$CLOUD_SQL_INSTANCE \\"
echo "       --region=$REGION \\"
echo "       --tier=db-custom-8-30720"
echo ""
echo "  2. Implement read/write splitting in your application"
echo "  3. Set up monitoring for replica lag"
echo "  4. Configure PgBouncer for connection pooling optimization"
echo ""
echo "  Upgrade to Tier 5 when you reach 2M-3M MAU"
echo ""
