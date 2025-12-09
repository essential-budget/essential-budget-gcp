# =============================================================================
# Production Dockerfile - run TypeScript directly for reliability
# Bun handles TS natively, avoiding native module bundling issues (sharp, potrace)
# =============================================================================
# Pin to specific version for reproducible builds and security auditing
FROM oven/bun:1.3.4-debian

# Set environment to production BEFORE installing dependencies
ENV NODE_ENV=production

WORKDIR /app

# Copy package files and workspace config for better caching
COPY package.json bun.lock turbo.json ./
COPY apps/backend/package.json apps/backend/
COPY packages/shared/package.json packages/shared/

# Install dependencies
# Using --no-save to allow platform-specific deps while keeping lockfile unchanged
RUN bun install --no-save

# Copy source code
COPY . .

# Remove any .env files that might have been copied despite .dockerignore
# This ensures .env.local never accidentally loads in production
RUN find /app -name ".env*" -type f -delete

# Build shared package (required for @my-eb-app/shared imports)
WORKDIR /app/packages/shared
RUN bun run build

# Set working directory to backend
WORKDIR /app/apps/backend

# Change ownership to bun user and switch to non-root for security
RUN chown -R bun:bun /app
USER bun

# Runtime configuration
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

# Run TypeScript directly - bun handles TS natively
CMD ["bun", "run", "src/index.ts"]