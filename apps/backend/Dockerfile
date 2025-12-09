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

# Create minimal node_modules with only sharp, potrace and their dependencies
WORKDIR /app
RUN mkdir -p /app/node_modules_runtime && \
    # Copy sharp and potrace with all their transitive dependencies
    for pkg in sharp potrace; do \
        if [ -d "node_modules/$pkg" ]; then \
            cp -r "node_modules/$pkg" /app/node_modules_runtime/; \
        fi; \
    done && \
    # Copy @-scoped packages (sharp's @img deps, potrace's @jimp deps)
    for scope in @img @jimp @babel; do \
        if [ -d "node_modules/$scope" ]; then \
            cp -r "node_modules/$scope" /app/node_modules_runtime/; \
        fi; \
    done && \
    # Copy known dependencies of sharp and potrace
    for dep in detect-libc semver jimp regenerator-runtime any-base buffer exif-parser \
               file-type load-bmfont mkdirp phin pixelmatch tinycolor2 bmp-js; do \
        if [ -d "node_modules/$dep" ]; then \
            cp -r "node_modules/$dep" /app/node_modules_runtime/; \
        fi; \
    done

# =============================================================================
# STAGE 2: Runtime - Minimal image with only what's needed to run
# =============================================================================
FROM oven/bun:1-alpine AS runtime

# Set environment to production
ENV NODE_ENV=production

# Install vips runtime library from edge repository for latest version
# Sharp 0.34.x requires libvips 8.17+, which is only in Alpine edge
RUN apk add --no-cache --repository=https://dl-cdn.alpinelinux.org/alpine/edge/community vips

WORKDIR /app

# Copy the bundled application
COPY --from=builder /app/apps/backend/dist ./dist

# Copy only the required native modules and their dependencies
COPY --from=builder /app/node_modules_runtime ./node_modules

# Expose port (Cloud Run injects PORT=8080)
EXPOSE 8080

# Run the bundled application
CMD ["bun", "run", "dist/index.js"]