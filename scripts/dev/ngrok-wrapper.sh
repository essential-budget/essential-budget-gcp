#!/bin/bash
# Wrapper script for ngrok that displays the public URL prominently
# Usage: ./ngrok-wrapper.sh <port>

PORT=${1:-3000}

# Colors
GREEN='\033[0;32m'
MAGENTA='\033[0;35m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Start ngrok in background
ngrok http $PORT --log stdout &
NGROK_PID=$!

# Wait for ngrok to start and get the URL
echo -e "${CYAN}Waiting for ngrok tunnel to establish...${NC}"
sleep 3

# Poll ngrok API for the public URL
for i in {1..10}; do
    NGROK_URL=$(curl -s http://localhost:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"https://[^"]*' | head -1 | cut -d'"' -f4)
    if [ -n "$NGROK_URL" ]; then
        break
    fi
    sleep 1
done

if [ -n "$NGROK_URL" ]; then
    echo ""
    echo -e "${GREEN}════════════════════════════════════════════════════════════════${NC}"
    echo -e "${GREEN}  NGROK TUNNEL READY${NC}"
    echo -e "${GREEN}════════════════════════════════════════════════════════════════${NC}"
    echo ""
    echo -e "${MAGENTA}  Public URL: ${CYAN}${NGROK_URL}${NC}"
    echo ""
    echo -e "${YELLOW}  Paddle Webhook URL:${NC}"
    echo -e "${CYAN}  ${NGROK_URL}/api/subscription/webhook${NC}"
    echo ""
    echo -e "${GREEN}  Copy the webhook URL above and paste it in:${NC}"
    echo -e "${GREEN}  Paddle Dashboard → Developer Tools → Notifications → Edit${NC}"
    echo ""
    echo -e "${GREEN}════════════════════════════════════════════════════════════════${NC}"
    echo ""
else
    echo -e "${YELLOW}Could not retrieve ngrok URL. Check http://localhost:4040${NC}"
fi

# Wait for ngrok process
wait $NGROK_PID
