# Simple Dockerfile for Next.js Cloud Run deployment
FROM node:22-alpine

# Set working directory
WORKDIR /app

# Copy package files
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install dependencies
RUN npm ci --production=false

# Copy all source code
COPY . .

# Build shared package if needed
WORKDIR /app/packages/shared
RUN npm run build || true

# Build backend
WORKDIR /app/apps/backend
RUN npm run build

# Set production environment
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

# Expose port
EXPOSE 8080

# Start the application
CMD ["npm", "start"]