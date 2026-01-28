# =============================================================================
# Single stage build - run TypeScript directly for reliability
# Bun handles TS natively, avoiding native module bundling issues
# =============================================================================
# Pin to specific version for reproducible builds and security auditing
FROM oven/bun:1.3.7-debian

# Update system packages to patch security vulnerabilities (OpenSSL CVEs)
# Use dist-upgrade to ensure all security patches are pulled, including held packages
# Explicitly upgrade OpenSSL packages to get latest security fixes (CVE-2025-15467, CVE-2025-69419)
USER root
RUN apt-get update && \
    apt-get dist-upgrade -y && \
    apt-get install -y --only-upgrade libssl3t64 openssl openssl-provider-legacy 2>/dev/null || true && \
    rm -rf /var/lib/apt/lists/*
USER bun

# Update system packages to patch security vulnerabilities (OpenSSL CVEs)
USER root
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
USER bun

# Set environment to production BEFORE installing dependencies
ENV NODE_ENV=production

WORKDIR /app

# Copy package files for dependency installation
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install production dependencies only
RUN bun install --production

# Copy source code
COPY apps/backend ./apps/backend
COPY packages/shared ./packages/shared

# Build shared package (required for @my-eb-app/shared imports)
WORKDIR /app/packages/shared
RUN bun run build

# Set working directory to backend
WORKDIR /app/apps/backend

# Change ownership to bun user and switch to non-root for security
RUN chown -R bun:bun /app
USER bun

# Expose port (Cloud Run injects PORT=8080)
EXPOSE 8080

# Run TypeScript directly - bun handles TS natively
CMD ["bun", "run", "src/index.ts"]