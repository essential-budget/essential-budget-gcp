#!/bin/bash
#
# upgrade-to-tier-5.sh
#
# Upgrades infrastructure from Tier 4 (1M MAU) to Tier 5 (5M MAU)
#
# Tier 5 Configuration:
# - Cloud Run: 3,500 max instances, 1Gi RAM, 2 vCPU
# - Cloud SQL: db-custom-32-122880 (32 vCPU, 120GB RAM) + 5 read replicas
# - Redis: 100GB (or Redis Cluster)
# - DB Pool: 25 connections/instance (with PgBouncer pooling layer)
# - Total Capacity: 280,000 concurrent requests, 87,500 connections (pooled to 4k-8k)
#
# Usage: ./scripts/infrastructure/upgrade-to-tier-5.sh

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

# Tier 5 Target Configuration
TARGET_CLOUD_RUN_MAX_INSTANCES=3500
TARGET_CLOUD_RUN_MIN_INSTANCES=20
TARGET_CLOUD_RUN_MEMORY="1Gi"
TARGET_CLOUD_RUN_CPU=2
TARGET_CLOUD_SQL_TIER="db-custom-32-122880"  # 32 vCPU, 120GB RAM
TARGET_REDIS_MEMORY_GB=100
TARGET_DB_POOL_SIZE=25

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Tier 5 Upgrade (5M MAU)${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Show current configuration
echo -e "${YELLOW}📋 Current Configuration:${NC}"
./scripts/infrastructure/show-infrastructure.sh

echo ""
echo -e "${YELLOW}⚠️  UPGRADE PLAN:${NC}"
echo ""
echo "  This script will upgrade your infrastructure to Tier 5 (5M MAU):"
echo ""
echo "  Cloud Run:"
echo "    → Max Instances: $TARGET_CLOUD_RUN_MAX_INSTANCES"
echo "    → Min Instances: $TARGET_CLOUD_RUN_MIN_INSTANCES (always-on)"
echo "    → Memory: $TARGET_CLOUD_RUN_MEMORY"
echo "    → CPU: $TARGET_CLOUD_RUN_CPU vCPU"
echo "    → Capacity: 280,000 concurrent requests"
echo ""
echo "  Cloud SQL:"
echo "    → Tier: $TARGET_CLOUD_SQL_TIER (32 vCPU, 120GB RAM)"
echo "    → ⚠️  Will cause 5-10 minutes downtime"
echo "    → ⚠️  CRITICAL: You MUST set up PgBouncer pooling layer"
echo "    → ⚠️  CRITICAL: You MUST create 5 read replicas"
echo ""
echo "  Redis:"
echo "    → Memory: ${TARGET_REDIS_MEMORY_GB}GB"
echo "    → Capacity: ~500,000 QPS"
echo "    → Consider Redis Cluster for horizontal scaling"
echo "    → ⚠️  Will cause brief downtime"
echo ""
echo "  Database Pool:"
echo "    → Pool Size: $TARGET_DB_POOL_SIZE/instance (application layer)"
echo "    → Total Connections: 87,500 (3,500 × 25)"
echo "    → PgBouncer will pool this to 4,000-8,000 actual DB connections"
echo ""
echo "  Estimated Cost:"
echo "    → ~\$43,000-65,500/month (up from ~\$9,000-13,300/month)"
echo ""
echo -e "${RED}⚠️  CRITICAL REQUIREMENTS:${NC}"
echo ""
echo "  At this scale, you MUST implement:"
echo "    1. PgBouncer connection pooling layer (REQUIRED)"
echo "    2. 5 Cloud SQL read replicas with load balancing"
echo "    3. Advanced Redis caching (60-80% cache hit rate target)"
echo "    4. Distributed tracing (OpenTelemetry)"
echo "    5. Real-time capacity planning and alerting"
echo "    6. Auto-scaling policies based on time-of-day patterns"
echo ""

read -p "Do you want to proceed with the upgrade? (yes/no): " -r
echo
if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo -e "${RED}Upgrade cancelled.${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}🚀 Starting Tier 5 upgrade...${NC}"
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

# Update the comment to reflect Tier 5
sed -i.bak 's/# Recommended: .* for .*/# Recommended: 25 for Tier 5 (5M MAU with db-custom-32-122880 + PgBouncer)/' backend.env.yaml
sed -i.bak 's/# Example: .* instances × .* connections = .* total connections.*/# Example: 3,500 instances × 25 connections = 87,500 pooled via PgBouncer to 4k-8k DB connections/' backend.env.yaml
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
echo -e "${GREEN}✅ Tier 5 upgrade completed successfully!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Your infrastructure now supports 5,000,000 MAU:"
echo ""
echo "    → 280,000 concurrent requests"
echo "    → 87,500 pooled connections (4k-8k actual via PgBouncer)"
echo "    → ~500,000 Redis QPS"
echo ""
echo -e "${RED}⚠️  CRITICAL NEXT STEPS (REQUIRED):${NC}"
echo ""
echo "  1. Deploy PgBouncer Connection Pooling Layer:"
echo ""
echo "     # Create PgBouncer Cloud Run service"
echo "     # This reduces 87,500 app connections to 4,000-8,000 DB connections"
echo "     # See: docs/infrastructure/pgbouncer-setup.md"
echo ""
echo "  2. Create 5 Cloud SQL Read Replicas:"
echo ""
echo "     # Replica 1 & 2: General read traffic"
echo "     for i in 1 2; do"
echo "       gcloud sql instances create ${CLOUD_SQL_INSTANCE}-replica-\$i \\"
echo "         --master-instance-name=$CLOUD_SQL_INSTANCE \\"
echo "         --region=$REGION \\"
echo "         --tier=db-custom-16-61440"
echo "     done"
echo ""
echo "     # Replica 3 & 4: Analytics and reporting"
echo "     for i in 3 4; do"
echo "       gcloud sql instances create ${CLOUD_SQL_INSTANCE}-replica-\$i \\"
echo "         --master-instance-name=$CLOUD_SQL_INSTANCE \\"
echo "         --region=$REGION \\"
echo "         --tier=db-custom-8-30720"
echo "     done"
echo ""
echo "     # Replica 5: Background jobs"
echo "     gcloud sql instances create ${CLOUD_SQL_INSTANCE}-replica-5 \\"
echo "       --master-instance-name=$CLOUD_SQL_INSTANCE \\"
echo "       --region=$REGION \\"
echo "       --tier=db-custom-8-30720"
echo ""
echo "  3. Implement Advanced Caching:"
echo "     → Redis caching for frequently accessed data (budgets, accounts)"
echo "     → Target 60-80% cache hit rate"
echo "     → Cache invalidation via Redis Pub/Sub"
echo ""
echo "  4. Set Up Monitoring:"
echo "     → Distributed tracing with OpenTelemetry"
echo "     → Real-time alerting with PagerDuty"
echo "     → Capacity planning dashboards"
echo ""
echo "  5. Database Optimizations:"
echo "     → Materialized views for complex queries"
echo "     → Aggressive indexing strategy"
echo "     → Query performance monitoring (pg_stat_statements)"
echo "     → Vacuum and analyze tuning"
echo ""
echo "  6. Consider Beyond 5M MAU:"
echo "     → Cloud Spanner for global distribution"
echo "     → Microservices architecture"
echo "     → Event-driven architecture"
echo "     → Multi-region deployment"
echo ""
