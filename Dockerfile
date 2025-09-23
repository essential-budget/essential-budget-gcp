# Minimal Dockerfile for debugging Cloud Run deployment
FROM node:22-alpine

WORKDIR /app

# Copy everything
COPY . .

# Just run npm install in the backend directory
WORKDIR /app/apps/backend

# Install only production dependencies
RUN npm install --production

ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

EXPOSE 8080

# Use a simple node command to start
CMD ["npx", "next", "start"]