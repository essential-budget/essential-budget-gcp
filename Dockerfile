# Use pre-built backend - assumes npm run build has been run locally
FROM node:22-alpine

WORKDIR /app

# Copy package files for dependency installation
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install production dependencies only
RUN npm ci --production

# Copy the pre-built backend
COPY apps/backend/.next ./apps/backend/.next
COPY apps/backend/public ./apps/backend/public
COPY apps/backend/next.config.js ./apps/backend/
COPY apps/backend/lib ./apps/backend/lib
COPY apps/backend/app ./apps/backend/app

# Copy shared package built files
COPY packages/shared/dist ./packages/shared/dist
COPY packages/shared/package.json ./packages/shared/

# Set working directory to backend
WORKDIR /app/apps/backend

ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

CMD ["npm", "start"]