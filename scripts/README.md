# Scripts Directory

Organized collection of bash scripts, utilities, and tools for the Essential Budget application.

## Directory Structure

```
scripts/
├── dev/                      # Development workflows
├── deploy/                   # Deployment scripts
├── database/                 # Database operations
├── testing/                  # Testing scripts
├── security/                 # Security & secrets management
├── setup/                    # Initial setup & configuration
├── maintenance/              # Maintenance & utilities
└── auth/                     # Authentication utilities
```

## Quick Reference

### Development
- `./scripts/dev/dev.sh` - Start development environment
- `./scripts/dev/verify.sh` - Run all checks (lint, type-check, build)

### Deployment
- `./scripts/deploy/deploy-frontend.sh` - Deploy to Firebase Hosting
- `./scripts/deploy/deploy-android.sh` - Build and deploy Android app
- `./scripts/deploy/rollback.sh` - Rollback Cloud Run deployment

### Database
- `./scripts/database/local/migrate-local-db.sh` - Run local migrations
- `./scripts/database/prod/migrate-prod-db.sh` - Run production migrations
- `./scripts/database/list-premium.sh` - List premium users

### Testing
- `./scripts/testing/integration/run-all-tests.sh` - Run all integration tests
- `./scripts/testing/performance/load-test.sh` - Run load tests
- `./scripts/testing/manual/test-checkout.js` - Test Stripe checkout

### Security
- `./scripts/security/secrets/setup-secrets.sh` - Initial secrets setup
- `./scripts/security/secrets/set-prod-secrets.sh` - Deploy production secrets
- `./scripts/security/verification/verify-production-config.sh` - Verify security config

## Usage

All scripts should be run from the project root directory:

```bash
# Good
./scripts/dev/dev.sh

# Bad
cd scripts/dev && ./dev.sh
```

## Organization Principles

1. **Logical grouping** - Scripts organized by functional domain
2. **Environment separation** - Clear local/ vs prod/ distinction
3. **Consistent naming** - Descriptive names following conventions
4. **Documentation** - README in each major directory
5. **Security first** - Secrets and sensitive operations isolated

## Contributing

When adding new scripts:
1. Place in appropriate directory based on function
2. Use descriptive naming (e.g., `deploy-backend.sh` not `deploy.sh`)
3. Add usage comments at the top of the script
4. Update this README if adding a commonly-used script
5. Make script executable: `chmod +x script-name.sh`
