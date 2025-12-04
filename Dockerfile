# Production Dockerfile using Bun for maximum performance
FROM oven/bun:1.3.3-alpine

# Update Alpine packages to fix known CVEs (busybox)
RUN apk upgrade --no-cache

WORKDIR /app

# Copy package files and workspace config for better caching
COPY package.json bun.lock turbo.json ./
COPY apps/backend/package.json apps/backend/
COPY packages/shared/package.json packages/shared/

# Install dependencies using Bun (much faster than npm)
# Using --no-save to allow platform-specific dependencies while keeping lockfile unchanged
RUN bun install --no-save

# Copy source code
COPY . .

# Remove any .env files that might have been copied despite .dockerignore
# This ensures .env.local never accidentally loads in production
RUN find /app -name ".env*" -type f -delete

# Set NODE_ENV=production BEFORE build so Bun inlines the correct value
# Bun's bundler evaluates process.env.* at compile time for dead-code elimination
ENV NODE_ENV=production

# Build shared package
WORKDIR /app/packages/shared
RUN bun run build

# Build backend (creates optimized bundle)
WORKDIR /app/apps/backend
RUN bun run build

# Build migration script separately (for Cloud Run Jobs)
RUN bun build src/db/migrate.ts --target=bun --outdir=dist --outfile=dist/migrate.js

# Remove node_modules after build (not needed in production, reduces image size and attack surface)
RUN rm -rf /app/node_modules

# Runtime configuration (NODE_ENV already set above before build)
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

# Use Bun runtime for production
CMD ["bun", "run", "dist/index.js"]