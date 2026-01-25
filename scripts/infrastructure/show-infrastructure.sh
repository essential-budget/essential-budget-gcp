#!/bin/bash
#
# show-infrastructure.sh
#
# Queries and displays complete GCP infrastructure configuration
# for Essential Budget (eb.app)
#
# Usage: ./scripts/infrastructure/show-infrastructure.sh

set -euo pipefail

# Colors for output
BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Project configuration
PROJECT_ID="your-firebase-app"
REGION="us-central1"
CLOUD_RUN_SERVICE="backend"
CLOUD_SQL_INSTANCE="your-app-prod"
REDIS_INSTANCE="redis-pubsub"

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Essential Budget - Infrastructure Configuration${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# ===========================
# Load Balancer Configuration
# ===========================
echo -e "${GREEN}🌐 LOAD BALANCER CONFIGURATION${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

LB_IP=$(gcloud compute addresses describe backend-lb-ip \
  --global \
  --format="value(address)" 2>/dev/null || echo "ERROR")

LB_IP_STATUS=$(gcloud compute addresses describe backend-lb-ip \
  --global \
  --format="value(status)" 2>/dev/null || echo "ERROR")

SSL_CERT_DOMAINS=$(gcloud compute ssl-certificates describe backend-cert-new \
  --global \
  --format="value(managed.domains)" 2>/dev/null || echo "ERROR")

SSL_CERT_STATUS=$(gcloud compute ssl-certificates describe backend-cert-new \
  --global \
  --format="value(managed.status)" 2>/dev/null || echo "ERROR")

SSL_POLICY_NAME=$(gcloud compute target-https-proxies describe backend-https-proxy \
  --global \
  --format="value(sslPolicy.basename())" 2>/dev/null || echo "None")

if [[ "$SSL_POLICY_NAME" != "None" && "$SSL_POLICY_NAME" != "ERROR" ]]; then
  SSL_POLICY_PROFILE=$(gcloud compute ssl-policies describe "$SSL_POLICY_NAME" \
    --global \
    --format="value(profile)" 2>/dev/null || echo "ERROR")

  SSL_POLICY_MIN_TLS=$(gcloud compute ssl-policies describe "$SSL_POLICY_NAME" \
    --global \
    --format="value(minTlsVersion)" 2>/dev/null || echo "ERROR")
else
  SSL_POLICY_PROFILE="COMPATIBLE (default)"
  SSL_POLICY_MIN_TLS="TLS_1_0 (default)"
fi

BACKEND_SERVICE=$(gcloud compute backend-services describe backend-service \
  --global \
  --format="value(name)" 2>/dev/null || echo "ERROR")

BACKEND_TIMEOUT=$(gcloud compute backend-services describe backend-service \
  --global \
  --format="value(timeoutSec)" 2>/dev/null || echo "ERROR")

echo "  Domain:             api.eb.app"
echo "  IP Address:         $LB_IP"
echo "  IP Status:          $LB_IP_STATUS"
echo ""
echo "  SSL Certificate:"
echo "    Domain:           $SSL_CERT_DOMAINS"
echo "    Status:           $SSL_CERT_STATUS"
echo ""
echo "  TLS Configuration:"
if [[ "$SSL_POLICY_NAME" != "None" && "$SSL_POLICY_NAME" != "ERROR" ]]; then
  echo "    SSL Policy:       $SSL_POLICY_NAME"
  echo "    Profile:          $SSL_POLICY_PROFILE"

  # Format TLS version for display
  TLS_MIN_DISPLAY="${SSL_POLICY_MIN_TLS/TLS_/TLS }"
  TLS_MIN_DISPLAY="${TLS_MIN_DISPLAY//_/.}"
  echo "    Min TLS Version:  $TLS_MIN_DISPLAY"
else
  echo -e "    SSL Policy:       ${YELLOW}⚠ None configured${NC}"
  echo -e "    ${YELLOW}WARNING: Using GCP defaults (TLS 1.0 minimum)${NC}"
  echo -e "    ${YELLOW}Run: gcloud compute ssl-policies create tls-12-minimum --profile MODERN --min-tls-version 1.2${NC}"
fi
echo ""
echo "  Backend Service:"
echo "    Name:             $BACKEND_SERVICE"
echo "    Timeout:          ${BACKEND_TIMEOUT}s"
echo ""

# ===========================
# Cloud Run Configuration
# ===========================
echo -e "${GREEN}📦 CLOUD RUN CONFIGURATION${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

MEMORY=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.spec.containers[0].resources.limits.memory)" 2>/dev/null || echo "ERROR")

CPU=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.spec.containers[0].resources.limits.cpu)" 2>/dev/null || echo "ERROR")

MAX_INSTANCES=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.metadata.annotations['autoscaling.knative.dev/maxScale'])" 2>/dev/null || echo "ERROR")

MIN_INSTANCES=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.metadata.annotations['autoscaling.knative.dev/minScale'])" 2>/dev/null || echo "0")

# Default to 0 if empty
if [[ -z "$MIN_INSTANCES" ]]; then
  MIN_INSTANCES="0"
fi

CONCURRENCY=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.spec.containerConcurrency)" 2>/dev/null || echo "ERROR")

SERVICE_URL=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(status.url)" 2>/dev/null || echo "ERROR")

TIMEOUT=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="value(spec.template.spec.timeoutSeconds)" 2>/dev/null || echo "ERROR")

echo "  Service Name:       $CLOUD_RUN_SERVICE"
echo "  Region:             $REGION"
echo "  Service URL:        $SERVICE_URL"
echo ""
echo "  Resources:"
echo "    CPU:              $CPU vCPU"
echo "    Memory:           $MEMORY"
echo "    Timeout:          ${TIMEOUT}s"
echo ""
echo "  Scaling:"
echo "    Min Instances:    $MIN_INSTANCES"
echo "    Max Instances:    $MAX_INSTANCES"
echo "    Concurrency:      $CONCURRENCY requests/instance"
echo ""

# Calculate capacity
if [[ "$MAX_INSTANCES" != "ERROR" && "$CONCURRENCY" != "ERROR" ]]; then
  TOTAL_CAPACITY=$((MAX_INSTANCES * CONCURRENCY))
  echo "  Capacity:"
  echo "    Max Concurrent:   $TOTAL_CAPACITY requests"
fi

echo ""

# ===========================
# Database Pool Configuration
# ===========================
echo -e "${GREEN}🔌 DATABASE POOL CONFIGURATION${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

DB_POOL_SIZE=$(gcloud run services describe "$CLOUD_RUN_SERVICE" \
  --region="$REGION" \
  --format="yaml" 2>/dev/null | grep -A 1 "DB_POOL_SIZE" | grep "value:" | awk '{print $2}' | tr -d "'\"" || echo "ERROR")

# Query Cloud SQL tier for utilization calculation
SQL_TIER_FOR_POOL=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.tier)" 2>/dev/null || echo "unknown")

# Estimate max_connections based on Cloud SQL tier
if [[ "$SQL_TIER_FOR_POOL" =~ db-custom-([0-9]+)-([0-9]+) ]]; then
  POOL_RAM_MB="${BASH_REMATCH[2]}"
  # Roughly 50 connections per 1GB RAM for custom tiers
  ESTIMATED_MAX_CONN=$((POOL_RAM_MB / 20))
elif [[ "$SQL_TIER_FOR_POOL" == "db-f1-micro" ]]; then
  ESTIMATED_MAX_CONN=50
elif [[ "$SQL_TIER_FOR_POOL" == "db-g1-small" ]]; then
  ESTIMATED_MAX_CONN=100
elif [[ "$SQL_TIER_FOR_POOL" =~ db-n1-standard-([0-9]+) ]]; then
  POOL_VCPU="${BASH_REMATCH[1]}"
  ESTIMATED_MAX_CONN=$((POOL_VCPU * 200))
else
  ESTIMATED_MAX_CONN=100
fi

echo "  Pool Size:          $DB_POOL_SIZE connections/instance"

if [[ "$DB_POOL_SIZE" != "ERROR" && "$MAX_INSTANCES" != "ERROR" ]]; then
  TOTAL_CONNECTIONS=$((DB_POOL_SIZE * MAX_INSTANCES))
  echo "  Total Connections:  $TOTAL_CONNECTIONS (max instances × pool size)"
  echo "  Est. Max Connections: ~$ESTIMATED_MAX_CONN (based on Cloud SQL tier)"

  # Calculate utilization
  CONN_UTILIZATION=$((TOTAL_CONNECTIONS * 100 / ESTIMATED_MAX_CONN))
  echo ""

  # Provide recommendations based on utilization
  # Target: 30-70% utilization (per scaling-upgrade-plan.md)
  if [[ $CONN_UTILIZATION -lt 20 ]]; then
    echo -e "  Utilization:        ${YELLOW}${CONN_UTILIZATION}%${NC} - Low"
    echo -e "  ${YELLOW}Note:${NC} Utilization is low but Cloud SQL tier is smallest production-ready option."
    echo -e "        Consider increasing max_instances if you need more capacity."
  elif [[ $CONN_UTILIZATION -lt 60 ]]; then
    echo -e "  Utilization:        ${GREEN}${CONN_UTILIZATION}%${NC} - Good"
    echo -e "  ${GREEN}✓${NC} Healthy headroom for traffic spikes and scaling."
  elif [[ $CONN_UTILIZATION -lt 75 ]]; then
    echo -e "  Utilization:        ${YELLOW}${CONN_UTILIZATION}%${NC} - Plan upgrade"
    echo -e "  ${YELLOW}⚠${NC} Approaching capacity. Plan Cloud SQL tier upgrade."
  else
    echo -e "  Utilization:        ${RED}${CONN_UTILIZATION}%${NC} - Upgrade needed"
    echo -e "  ${RED}⚠${NC} High utilization. Upgrade Cloud SQL tier or reduce pool size."
  fi
fi

echo ""

# ===========================
# Cloud SQL Configuration
# ===========================
echo -e "${GREEN}🗄️  CLOUD SQL CONFIGURATION${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

SQL_TIER=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.tier)" 2>/dev/null || echo "ERROR")

SQL_STATE=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(state)" 2>/dev/null || echo "ERROR")

SQL_VERSION=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(databaseInstalledVersion)" 2>/dev/null || echo "ERROR")

SQL_REGION=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(region)" 2>/dev/null || echo "ERROR")

SQL_DISK_SIZE=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.dataDiskSizeGb)" 2>/dev/null || echo "ERROR")

SQL_DISK_TYPE=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.dataDiskType)" 2>/dev/null || echo "ERROR")

SQL_BACKUP_ENABLED=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.backupConfiguration.enabled)" 2>/dev/null || echo "ERROR")

SQL_PITR_ENABLED=$(gcloud sql instances describe "$CLOUD_SQL_INSTANCE" \
  --format="value(settings.backupConfiguration.pointInTimeRecoveryEnabled)" 2>/dev/null || echo "ERROR")

echo "  Instance Name:      $CLOUD_SQL_INSTANCE"
echo "  Region:             $SQL_REGION"
echo "  State:              $SQL_STATE"
echo "  Database Version:   $SQL_VERSION"
echo ""
echo "  Tier:               $SQL_TIER"

# Parse CPU and RAM from custom tier (format: db-custom-CPU-RAM)
if [[ "$SQL_TIER" =~ db-custom-([0-9]+)-([0-9]+) ]]; then
  CPU_COUNT="${BASH_REMATCH[1]}"
  RAM_MB="${BASH_REMATCH[2]}"
  # Use awk for decimal division
  RAM_GB=$(awk "BEGIN {printf \"%.2f\", $RAM_MB / 1024}")
  echo "    CPU:              $CPU_COUNT vCPU"
  echo "    RAM:              ${RAM_GB}GB (${RAM_MB}MB)"
elif [[ "$SQL_TIER" == "db-f1-micro" ]]; then
  echo "    CPU:              Shared core (not production-ready)"
  echo "    RAM:              614MB"
elif [[ "$SQL_TIER" == "db-g1-small" ]]; then
  echo "    CPU:              Shared core (not production-ready)"
  echo "    RAM:              1.7GB"
fi

echo ""
echo "  Storage:"
echo "    Disk Type:        $SQL_DISK_TYPE"
echo "    Disk Size:        ${SQL_DISK_SIZE}GB"
echo ""
echo "  Backup:"
echo "    Enabled:          $SQL_BACKUP_ENABLED"
echo "    Point-in-Time:    $SQL_PITR_ENABLED"

echo ""

# ===========================
# Redis Configuration
# ===========================
echo -e "${GREEN}🔴 REDIS CONFIGURATION${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

REDIS_MEMORY=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(memorySizeGb)" 2>/dev/null || echo "ERROR")

REDIS_TIER=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(tier)" 2>/dev/null || echo "ERROR")

REDIS_VERSION=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(redisVersion)" 2>/dev/null || echo "ERROR")

REDIS_STATE=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(state)" 2>/dev/null || echo "ERROR")

REDIS_HOST=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(host)" 2>/dev/null || echo "ERROR")

REDIS_PORT=$(gcloud redis instances describe "$REDIS_INSTANCE" \
  --region="$REGION" \
  --format="value(port)" 2>/dev/null || echo "ERROR")

echo "  Instance Name:      $REDIS_INSTANCE"
echo "  Region:             $REGION"
echo "  State:              $REDIS_STATE"
echo "  Version:            $REDIS_VERSION"
echo "  Tier:               $REDIS_TIER"
echo "  Memory Size:        ${REDIS_MEMORY}GB"
echo "  Host:               $REDIS_HOST"
echo "  Port:               $REDIS_PORT"

# Estimate QPS capacity
if [[ "$REDIS_MEMORY" != "ERROR" ]]; then
  QPS_CAPACITY=$((REDIS_MEMORY * 5000))
  echo "  Est. Capacity:      ~${QPS_CAPACITY} QPS"
fi

echo ""

# ===========================
# Cloud Scheduler (Cron Jobs)
# ===========================
echo -e "${GREEN}⏰ CLOUD SCHEDULER (CRON JOBS)${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

# Get all scheduler jobs
SCHEDULER_JOBS=$(gcloud scheduler jobs list \
  --location="$REGION" \
  --format="value(name)" 2>/dev/null || echo "")

if [[ -n "$SCHEDULER_JOBS" ]]; then
  JOB_COUNT=$(echo "$SCHEDULER_JOBS" | wc -l | tr -d ' ')
  echo "  Total Jobs:         $JOB_COUNT"
  echo ""

  # Display each job
  while IFS= read -r job_name; do
    if [[ -n "$job_name" ]]; then
      JOB_SCHEDULE=$(gcloud scheduler jobs describe "$job_name" \
        --location="$REGION" \
        --format="value(schedule)" 2>/dev/null || echo "ERROR")

      JOB_STATE=$(gcloud scheduler jobs describe "$job_name" \
        --location="$REGION" \
        --format="value(state)" 2>/dev/null || echo "ERROR")

      JOB_URI=$(gcloud scheduler jobs describe "$job_name" \
        --location="$REGION" \
        --format="value(httpTarget.uri)" 2>/dev/null || echo "ERROR")

      JOB_METHOD=$(gcloud scheduler jobs describe "$job_name" \
        --location="$REGION" \
        --format="value(httpTarget.httpMethod)" 2>/dev/null || echo "ERROR")

      # Get last execution status
      LAST_ATTEMPT_TIME=$(gcloud scheduler jobs describe "$job_name" \
        --location="$REGION" \
        --format="value(status.lastAttemptTime)" 2>/dev/null || echo "Never")

      # Display job info
      echo "  ┌─ $job_name"
      echo "  │  Schedule:        $JOB_SCHEDULE"

      if [[ "$JOB_STATE" == "ENABLED" ]]; then
        echo -e "  │  State:           ${GREEN}$JOB_STATE${NC}"
      else
        echo -e "  │  State:           ${YELLOW}$JOB_STATE${NC}"
      fi

      echo "  │  Method:          $JOB_METHOD"
      echo "  │  Target:          $JOB_URI"

      if [[ "$LAST_ATTEMPT_TIME" != "Never" ]]; then
        echo "  │  Last Run:        $LAST_ATTEMPT_TIME"
      else
        echo -e "  │  Last Run:        ${YELLOW}Never${NC}"
      fi
      echo "  └─"
      echo ""
    fi
  done <<< "$SCHEDULER_JOBS"

  # Show free tier usage
  if [[ $JOB_COUNT -le 3 ]]; then
    echo -e "  Free Tier Usage:    ${GREEN}$JOB_COUNT of 3 (free)${NC}"
  else
    PAID_JOBS=$((JOB_COUNT - 3))
    echo -e "  Free Tier Usage:    ${YELLOW}3 of 3 (free)${NC}"
    echo -e "  Paid Jobs:          ${YELLOW}$PAID_JOBS × \$0.10/month${NC}"
  fi
else
  echo -e "  ${YELLOW}No Cloud Scheduler jobs configured${NC}"
fi

echo ""

# ===========================
# Capacity Summary
# ===========================
echo -e "${GREEN}📊 CAPACITY SUMMARY${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

if [[ "$MAX_INSTANCES" != "ERROR" && "$CONCURRENCY" != "ERROR" ]]; then
  echo "  Max Concurrent Requests:    $TOTAL_CAPACITY"
fi

if [[ "$DB_POOL_SIZE" != "ERROR" && "$MAX_INSTANCES" != "ERROR" ]]; then
  echo "  Total DB Connections:       $TOTAL_CONNECTIONS"
fi

if [[ "$REDIS_MEMORY" != "ERROR" ]]; then
  echo "  Redis QPS Capacity:         ~${QPS_CAPACITY}"
fi

echo ""

# ===========================
# Tier Assessment
# ===========================
echo -e "${GREEN}🎯 TIER ASSESSMENT${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

# Determine current tier based on configuration
CURRENT_TIER="Unknown"
SUPPORTED_MAU="Unknown"

if [[ "$MAX_INSTANCES" != "ERROR" ]]; then
  if [[ $MAX_INSTANCES -le 10 ]]; then
    CURRENT_TIER="Tier 1"
    SUPPORTED_MAU="10,000 MAU"
  elif [[ $MAX_INSTANCES -le 75 ]]; then
    CURRENT_TIER="Tier 2"
    SUPPORTED_MAU="100,000 MAU"
  elif [[ $MAX_INSTANCES -le 350 ]]; then
    CURRENT_TIER="Tier 3"
    SUPPORTED_MAU="500,000 MAU"
  elif [[ $MAX_INSTANCES -le 700 ]]; then
    CURRENT_TIER="Tier 4"
    SUPPORTED_MAU="1,000,000 MAU"
  else
    CURRENT_TIER="Tier 5"
    SUPPORTED_MAU="5,000,000 MAU"
  fi
fi

echo "  Current Tier:       $CURRENT_TIER"
echo "  Supported MAU:      $SUPPORTED_MAU"
echo ""

# Upgrade suggestions
if [[ "$CURRENT_TIER" == "Tier 1" ]]; then
  echo "  Next Upgrade:       Tier 2 (100k MAU)"
  echo "  Upgrade Trigger:    15k-20k MAU or 70% capacity"
  echo "  Upgrade Script:     ./scripts/infrastructure/upgrade-to-tier-2.sh"
elif [[ "$CURRENT_TIER" == "Tier 2" ]]; then
  echo "  Next Upgrade:       Tier 3 (500k MAU)"
  echo "  Upgrade Trigger:    150k-200k MAU or 70% capacity"
  echo "  Upgrade Script:     ./scripts/infrastructure/upgrade-to-tier-3.sh"
elif [[ "$CURRENT_TIER" == "Tier 3" ]]; then
  echo "  Next Upgrade:       Tier 4 (1M MAU)"
  echo "  Upgrade Trigger:    750k-1M MAU or 70% capacity"
  echo "  Upgrade Script:     ./scripts/infrastructure/upgrade-to-tier-4.sh"
elif [[ "$CURRENT_TIER" == "Tier 4" ]]; then
  echo "  Next Upgrade:       Tier 5 (5M MAU)"
  echo "  Upgrade Trigger:    2M-3M MAU or 70% capacity"
  echo "  Upgrade Script:     ./scripts/infrastructure/upgrade-to-tier-5.sh"
fi

echo ""

# ===========================
# Health Check
# ===========================
echo -e "${GREEN}🏥 HEALTH STATUS${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

# Check if services are running
if [[ "$SQL_STATE" == "RUNNABLE" ]]; then
  echo -e "  Cloud SQL:          ${GREEN}✓ Healthy${NC}"
else
  echo -e "  Cloud SQL:          ${RED}✗ $SQL_STATE${NC}"
fi

if [[ "$REDIS_STATE" == "READY" ]]; then
  echo -e "  Redis:              ${GREEN}✓ Healthy${NC}"
else
  echo -e "  Redis:              ${YELLOW}⚠ $REDIS_STATE${NC}"
fi

# Check for development tiers (not production-ready)
if [[ "$SQL_TIER" == "db-f1-micro" || "$SQL_TIER" == "db-g1-small" ]]; then
  echo -e "  Production Ready:   ${RED}✗ Cloud SQL using development tier${NC}"
  echo -e "                      ${YELLOW}⚠ Upgrade to db-custom-1-3840 or higher${NC}"
else
  echo -e "  Production Ready:   ${GREEN}✓ All services production-ready${NC}"
fi

echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
