# Production Dockerfile using Bun for maximum performance
FROM oven/bun:1.2.22-alpine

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

# Build shared package
WORKDIR /app/packages/shared
RUN bun run build

# Build backend (creates optimized bundle)
WORKDIR /app/apps/backend
RUN bun run build

# Set production environment
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

# Use Bun runtime for production
CMD ["bun", "run", "dist/index.js"]