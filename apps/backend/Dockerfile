# =============================================================================
# STAGE 1: Builder - Install dependencies, compile native modules, bundle app
# =============================================================================
FROM oven/bun:1-alpine AS builder

# Set environment to production BEFORE installing dependencies
# This ensures bun install and build commands use production behavior
ENV NODE_ENV=production

# Install build tools for native module compilation
# - build-base: gcc, g++, make for compiling native modules
# - python3: required by node-gyp for native module compilation
# - vips-dev: required by sharp for image processing
# - pkgconfig: required for finding vips library
RUN apk add --no-cache \
    build-base \
    python3 \
    vips-dev \
    pkgconfig

WORKDIR /app

# Copy package files for dependency installation
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install all dependencies (native modules compile here)
RUN bun install

# Copy source code
COPY apps/backend ./apps/backend
COPY packages/shared ./packages/shared

# Build shared package
WORKDIR /app/packages/shared
RUN bun run build

# Bundle the backend application
WORKDIR /app/apps/backend
# Mark native modules as external - they'll be copied separately to runtime image
RUN bun build src/index.ts --target=bun --outdir=dist \
    --define process.env.NODE_ENV="'production'" \
    --external sharp \
    --external potrace

# =============================================================================
# STAGE 2: Runtime - Minimal image with only what's needed to run
# =============================================================================
FROM oven/bun:1-alpine AS runtime

# Set environment to production
ENV NODE_ENV=production

# Install only runtime dependencies for native modules (no build tools)
# vips is needed by sharp at runtime
RUN apk add --no-cache vips

WORKDIR /app

# Copy the bundled application
COPY --from=builder /app/apps/backend/dist ./dist

# Copy native modules and their dependencies from builder
# These are the only node_modules needed at runtime
COPY --from=builder /app/node_modules/sharp ./node_modules/sharp
COPY --from=builder /app/node_modules/potrace ./node_modules/potrace
# Sharp's dependencies
COPY --from=builder /app/node_modules/@img ./node_modules/@img
COPY --from=builder /app/node_modules/detect-libc ./node_modules/detect-libc
COPY --from=builder /app/node_modules/semver ./node_modules/semver

# Expose port (Cloud Run injects PORT=8080)
EXPOSE 8080

# Run the bundled application
CMD ["bun", "run", "dist/index.js"]