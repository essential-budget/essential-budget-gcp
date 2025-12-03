# Use Bun Alpine image for smaller size
FROM oven/bun:1-alpine

# Set environment to production - CRITICAL: This ensures pino uses JSON logging
# instead of pino-pretty transport (which uses worker threads that can't be bundled)
ENV NODE_ENV=production

# Set working directory
WORKDIR /app

# Copy package files for better caching
COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install dependencies
RUN bun install

# Copy source code
COPY apps/backend ./apps/backend
COPY packages/shared ./packages/shared

# Build shared package first
WORKDIR /app/packages/shared
RUN bun run build

# Build the backend application
WORKDIR /app/apps/backend
# Explicitly define NODE_ENV='production' to ensure dev-only code (like unsafe auth) is dead-code eliminated
RUN bun build src/index.ts --target=bun --outdir=dist --define process.env.NODE_ENV="'production'"

# Expose port
EXPOSE 8000

# Run the application
CMD ["bun", "run", "dist/index.js"]