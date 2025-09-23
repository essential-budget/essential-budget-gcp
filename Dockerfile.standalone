# Multi-stage Dockerfile for Cloud Run deployment
FROM node:22-alpine AS base

# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Copy package files from monorepo structure
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install dependencies with npm ci for reproducible builds
RUN npm ci

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy entire monorepo for building
COPY . .

# Build shared package first (if it has a build script)
WORKDIR /app/packages/shared
RUN npm run build || echo "No build script for shared package, skipping..."

# Build backend application with verbose output
WORKDIR /app/apps/backend
RUN echo "Building backend..." && \
    npm run build && \
    echo "Backend build completed successfully"

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Create non-root user
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy public assets if they exist
COPY --from=builder /app/apps/backend/public ./public || true

# Copy the standalone build output
# The postbuild script flattens the structure so server.js is at the root
COPY --from=builder --chown=nextjs:nodejs /app/apps/backend/.next/standalone ./

# Copy static assets
COPY --from=builder --chown=nextjs:nodejs /app/apps/backend/.next/static ./.next/static

USER nextjs

# Cloud Run expects port 8080 by default
EXPOSE 8080
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

# Start the Next.js server (server.js is at the root after postbuild)
CMD ["node", "server.js"]