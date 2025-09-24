# Single stage build with all dependencies
FROM node:22-alpine

WORKDIR /app

# Copy all files first
COPY . .

# Install dependencies at root level
RUN npm ci

# Build shared package first
WORKDIR /app/packages/shared
RUN npm run build

# Copy shared to backend's node_modules
WORKDIR /app/apps/backend
RUN mkdir -p node_modules/@my-eb-app && \
    cp -r ../../packages/shared node_modules/@my-eb-app/

# Build backend (skip prebuild since we handled it manually)
RUN npx next build

# Set production environment
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

# Start the application
CMD ["npm", "start"]