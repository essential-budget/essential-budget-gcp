# Use Bun Alpine image for smaller size
FROM oven/bun:1-alpine

# Set working directory
WORKDIR /app

# Copy package files for better caching
COPY package.json bun.lockb ./
COPY bunfig.toml ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install dependencies with frozen lockfile
RUN bun install --frozen-lockfile

# Copy source code
COPY apps/backend ./apps/backend
COPY packages/shared ./packages/shared

# Build the application
WORKDIR /app/apps/backend
RUN bun build src/index.ts --target=bun --outdir=dist

# Expose port
EXPOSE 8000

# Run the application
CMD ["bun", "run", "dist/index.js"]