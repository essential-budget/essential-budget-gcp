# =============================================================================
# Backend Dockerfile - used by CI/CD (deploy-backend.yml) and local development
#
# USAGE: Must run from repo root with context set to root:
#   docker build -f apps/backend/Dockerfile -t backend .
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

# Set environment to production BEFORE installing dependencies
ENV NODE_ENV=production

WORKDIR /app

# Copy package files for dependency installation
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/
COPY packages/admin-shared/package.json ./packages/admin-shared/
COPY packages/sse-server/package.json ./packages/sse-server/

# Install dependencies
# Using --no-save to allow platform-specific deps while keeping lockfile unchanged
RUN bun install --no-save

# Copy source code
COPY apps/backend ./apps/backend
COPY packages/shared ./packages/shared
COPY packages/admin-shared ./packages/admin-shared
COPY packages/sse-server ./packages/sse-server

# Remove any .env files that might have been copied despite .dockerignore
# This ensures .env.local never accidentally loads in production
RUN find /app -name ".env*" -type f -delete

# Build shared package (required for @my-eb-app/shared imports)
WORKDIR /app/packages/shared
RUN bun run build

# Build admin-shared package (required for @my-eb-app/admin-shared imports;
# it imports @my-eb-app/shared, so it builds after shared)
WORKDIR /app/packages/admin-shared
RUN bun run build

# Build sse-server package (required for @eb-app/sse-server imports)
WORKDIR /app/packages/sse-server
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
