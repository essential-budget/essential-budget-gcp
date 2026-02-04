# =============================================================================
# Single stage build - run TypeScript directly for reliability
# Bun handles TS natively, avoiding native module bundling issues
# =============================================================================
# Pin to specific version for reproducible builds and security auditing
FROM oven/bun:1.3.7-debian

# Update system packages to patch security vulnerabilities
# Base image has correct mirrors but packages are from build-time snapshot
# Running apt-get update pulls latest package lists from live mirrors
USER root
RUN apt-get update && \
    apt-get upgrade -y && \
    rm -rf /var/lib/apt/lists/*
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