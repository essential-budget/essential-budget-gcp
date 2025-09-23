#!/bin/bash

# Test Backend Docker Image Locally
# This script builds and runs the backend Docker image locally for testing

set -e

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Local Docker Testing Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Check if docker is installed
if ! command -v docker &> /dev/null; then
    echo -e "${RED}Error: Docker is not installed${NC}"
    echo "Please install Docker: https://docs.docker.com/get-docker/"
    exit 1
fi

# Configuration
IMAGE_NAME="my-eb-app-backend-local"
CONTAINER_NAME="backend-local"
PORT="8080"

echo -e "${YELLOW}Building Docker image for local testing...${NC}"
docker build --platform linux/amd64 -f apps/backend/Dockerfile -t $IMAGE_NAME .

echo ""
echo -e "${YELLOW}Stopping any existing container...${NC}"
docker stop $CONTAINER_NAME 2>/dev/null || true
docker rm $CONTAINER_NAME 2>/dev/null || true

echo ""
echo -e "${YELLOW}Starting container...${NC}"
docker run -d \
    --name $CONTAINER_NAME \
    -p $PORT:8080 \
    -e NODE_ENV=development \
    -e FRONTEND_URL=http://localhost:4000 \
    -e FIREBASE_PROJECT_ID=your-firebase-app \
    $IMAGE_NAME

echo ""
echo -e "${GREEN}Container started successfully!${NC}"
echo ""
echo -e "${YELLOW}Service is running at:${NC} http://localhost:$PORT"
echo ""
echo -e "${YELLOW}Useful commands:${NC}"
echo "  View logs:    docker logs -f $CONTAINER_NAME"
echo "  Stop:         docker stop $CONTAINER_NAME"
echo "  Remove:       docker rm $CONTAINER_NAME"
echo "  Health check: curl http://localhost:$PORT/health"
echo ""

# Wait for service to be ready
echo -e "${YELLOW}Waiting for service to be ready...${NC}"
sleep 5

# Test health endpoint
echo -e "${YELLOW}Testing health endpoint...${NC}"
if curl -f http://localhost:$PORT/health 2>/dev/null; then
    echo ""
    echo -e "${GREEN}✓ Service is healthy!${NC}"
else
    echo ""
    echo -e "${RED}✗ Service health check failed${NC}"
    echo "Check logs with: docker logs $CONTAINER_NAME"
fi
echo ""