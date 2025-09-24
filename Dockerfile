# Build stage - compile the application
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install all dependencies (including dev)
RUN npm ci

# Copy source code
COPY . .

# Build the shared package and backend
RUN npm run build:shared || true
RUN npm run build:backend

# Production stage - minimal runtime image
FROM node:22-alpine AS runner

WORKDIR /app

# Copy package files
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install only production dependencies
RUN npm ci --production

# Copy built application from builder stage
COPY --from=builder /app/apps/backend/.next ./apps/backend/.next
COPY --from=builder /app/apps/backend/public ./apps/backend/public
COPY --from=builder /app/apps/backend/next.config.js ./apps/backend/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist

# Copy necessary source files
COPY apps/backend/lib ./apps/backend/lib
COPY apps/backend/app ./apps/backend/app

WORKDIR /app/apps/backend

ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

CMD ["npm", "start"]