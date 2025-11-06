# Infrastructure Management Scripts

Scripts for querying and upgrading Essential Budget infrastructure across scaling tiers.

## Overview

Essential Budget scales from 10k to 5M MAU across 5 tiers. These scripts automate the infrastructure upgrade process.

## Scripts

### `show-infrastructure.sh`

Queries and displays complete GCP infrastructure configuration.

**Usage:**
```bash
./scripts/infrastructure/show-infrastructure.sh
```

**Output:**
- Cloud Run configuration (CPU, memory, instances, concurrency)
- Database pool size and total connections
- Cloud SQL tier and specifications
- Redis configuration
- Capacity summary
- Current tier assessment
- Health status

**No side effects** - read-only query of infrastructure state.

---

### `upgrade-to-tier-2.sh`

Upgrades from Tier 1 (10k MAU) to Tier 2 (100k MAU).

**Target Configuration:**
- Cloud Run: 75 max instances, 1Gi RAM, 1 vCPU
- Cloud SQL: db-custom-2-7680 (2 vCPU, 7.5GB RAM)
- Redis: 4GB
- DB Pool: 25 connections/instance
- Capacity: 6,000 concurrent requests, 1,875 DB connections
- Cost: ~$540-870/month

**Usage:**
```bash
./scripts/infrastructure/upgrade-to-tier-2.sh
```

**Downtime:** 5-10 minutes (Cloud SQL + Redis upgrade)

---

### `upgrade-to-tier-3.sh`

Upgrades from Tier 2 (100k MAU) to Tier 3 (500k MAU).

**Target Configuration:**
- Cloud Run: 350 max instances, 1Gi RAM, 2 vCPU
- Cloud SQL: db-custom-8-30720 (8 vCPU, 30GB RAM)
- Redis: 16GB
- DB Pool: 25 connections/instance
- Capacity: 28,000 concurrent requests, 8,750 DB connections
- Cost: ~$2,850-4,850/month

**Usage:**
```bash
./scripts/infrastructure/upgrade-to-tier-3.sh
```

**Downtime:** 5-10 minutes (Cloud SQL + Redis upgrade)

**Recommendations:** Consider adding Cloud SQL read replicas at this scale.

---

### `upgrade-to-tier-4.sh`

Upgrades from Tier 3 (500k MAU) to Tier 4 (1M MAU).

**Target Configuration:**
- Cloud Run: 700 max instances, 1Gi RAM, 2 vCPU
- Cloud SQL: db-custom-16-61440 (16 vCPU, 60GB RAM)
- Redis: 32GB
- DB Pool: 25 connections/instance
- Capacity: 56,000 concurrent requests, 17,500 DB connections
- Cost: ~$9,000-13,300/month

**Usage:**
```bash
./scripts/infrastructure/upgrade-to-tier-4.sh
```

**Downtime:** 5-10 minutes (Cloud SQL + Redis upgrade)

**Post-Upgrade Required Steps:**
1. Create 2 Cloud SQL read replicas
2. Implement read/write splitting in application
3. Set up advanced monitoring and alerting
4. Configure PgBouncer for connection pooling optimization

---

### `upgrade-to-tier-5.sh`

Upgrades from Tier 4 (1M MAU) to Tier 5 (5M MAU).

**Target Configuration:**
- Cloud Run: 3,500 max instances, 1Gi RAM, 2 vCPU
- Cloud SQL: db-custom-32-122880 (32 vCPU, 120GB RAM)
- Redis: 100GB (or Redis Cluster)
- DB Pool: 25 connections/instance (with PgBouncer pooling)
- Capacity: 280,000 concurrent requests, 87,500 pooled connections
- Cost: ~$43,000-65,500/month

**Usage:**
```bash
./scripts/infrastructure/upgrade-to-tier-5.sh
```

**Downtime:** 5-10 minutes (Cloud SQL + Redis upgrade)

**CRITICAL Post-Upgrade Required Steps:**
1. Deploy PgBouncer connection pooling layer (REQUIRED)
2. Create 5 Cloud SQL read replicas
3. Implement advanced Redis caching (60-80% cache hit rate target)
4. Set up distributed tracing (OpenTelemetry)
5. Configure real-time capacity planning and alerting
6. Implement auto-scaling policies based on time-of-day patterns

---

## Tier Comparison

| Tier | MAU | Max Instances | Cloud SQL | Redis | DB Connections | Cost/Month |
|------|-----|---------------|-----------|-------|----------------|------------|
| **1** | 10k | 10 | db-custom-1-3840 | 1GB | 250 | $180-270 |
| **2** | 100k | 75 | db-custom-2-7680 | 4GB | 1,875 | $540-870 |
| **3** | 500k | 350 | db-custom-8-30720 | 16GB | 8,750 | $2,850-4,850 |
| **4** | 1M | 700 | db-custom-16-61440 + 2 replicas | 32GB | 17,500 | $9,000-13,300 |
| **5** | 5M | 3,500 | db-custom-32-122880 + 5 replicas | 100GB | 87,500 (pooled) | $43,000-65,500 |

---

## Upgrade Triggers

**Plan upgrade when reaching 60% capacity:**
- Cloud Run instances at 60% of max
- Database connections at 60% of max
- Redis QPS at 60% of max

**Execute upgrade when reaching 70% capacity:**
- Prevents hitting limits during traffic spikes
- Maintains 30% headroom for safety

**Monitor these metrics:**
- Cloud Run instance count
- Database connection count (via Cloud SQL monitoring)
- Redis QPS (via Redis metrics)
- API p99 latency (alert if > 500ms)
- Database CPU (alert if > 70%)

---

## Upgrade Process

Each upgrade script follows this process:

1. **Show Current State** - Displays current infrastructure configuration
2. **Confirm with User** - Shows upgrade plan and cost impact
3. **Upgrade Cloud SQL** - Patches database tier (5-10 min downtime)
4. **Upgrade Redis** - Updates memory size (brief downtime)
5. **Update Cloud Run** - Scales instances and resources (no downtime)
6. **Update DB Pool** - Modifies `backend.env.yaml` configuration
7. **Deploy Configuration** - Applies changes via `set-prod-vars.sh`
8. **Verify** - Runs `show-infrastructure.sh` to confirm

---

## Important Notes

### Downtime Expectations

- **Cloud SQL upgrades:** 5-10 minutes downtime (instance restart required)
- **Redis upgrades:** Brief downtime during failover (~30 seconds)
- **Cloud Run updates:** Zero downtime (rolling deployment)

### Cost Management

Each tier upgrade significantly increases monthly costs. Review the cost impact in each script before proceeding.

### Manual Steps Required

**Tier 4 (1M MAU):**
- Create read replicas for read traffic
- Implement read/write splitting
- Set up replica lag monitoring

**Tier 5 (5M MAU):**
- Deploy PgBouncer (REQUIRED - connection pooling layer)
- Create 5 read replicas
- Implement aggressive caching strategy
- Set up distributed tracing
- Configure advanced monitoring

### Backend Environment Variable Updates

All upgrade scripts automatically update `backend.env.yaml` with:
- New `DB_POOL_SIZE` value
- Updated comments reflecting the new tier
- Capacity calculations

**Note:** The `set-prod-vars.sh` script does NOT preserve Cloud Run resource settings (memory, CPU, max instances). Each upgrade script re-applies these settings after running `set-prod-vars.sh`.

---

## Rollback

If an upgrade causes issues, you can manually rollback:

### Rollback Cloud Run
```bash
gcloud run services update backend \
  --region=us-central1 \
  --max-instances=<previous-value> \
  --memory=<previous-value> \
  --cpu=<previous-value>
```

### Rollback Cloud SQL
⚠️ **Cloud SQL rollback requires downtime** and is not recommended. Instead, scale forward by optimizing queries or adding read replicas.

### Rollback Redis
```bash
gcloud redis instances update redis-pubsub \
  --region=us-central1 \
  --size=<previous-GB>
```

### Rollback DB Pool Size
1. Edit `backend.env.yaml` and change `DB_POOL_SIZE` back
2. Run `./scripts/security/secrets/set-prod-vars.sh`
3. Re-apply Cloud Run resource settings

---

## Monitoring After Upgrade

After each upgrade, monitor for 24-48 hours:

```bash
# Check Cloud Run instance count
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="backend"' \
  --limit=100 \
  --format="table(timestamp, resource.labels.revision_name)"

# Check database connections
gcloud sql operations list --instance=your-app-prod --limit=10

# Check API latency
# (Use Cloud Monitoring or Datadog for detailed metrics)
```

---

## Architecture Documentation

For detailed scaling architecture:
- `docs/architecture/scaling-upgrade-plan.md` - Full tier-by-tier upgrade plan
- `docs/architecture/system-diagram-review.md` - Current infrastructure diagram

---

## Questions?

If you encounter issues:
1. Run `./scripts/infrastructure/show-infrastructure.sh` to check current state
2. Review logs: `gcloud logging read 'resource.type="cloud_run_revision"' --limit=50`
3. Check Cloud SQL operations: `gcloud sql operations list --instance=your-app-prod`
4. Verify configuration: `./scripts/security/verification/verify-production-config.sh`
