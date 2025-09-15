# AI Chat API Documentation

## Overview

The AI Chat API provides access to advanced AI models (Gemini 2.5 and OpenAI GPT-5) with support for both streaming and non-streaming responses. The API includes session management, token usage tracking, and rate limiting.

## Authentication

All endpoints require Firebase Authentication. Include the ID token in the Authorization header:

```
Authorization: Bearer <firebase-id-token>
```

## Rate Limits

- **Daily Token Limit**: 100,000 tokens per user per day
- **Session Timeout**: 30 minutes of inactivity

## Endpoints

### 1. Non-Streaming Chat

**POST** `/api/chat`

Send messages and receive a complete response.

#### Request Body

```json
{
  "messages": [
    {
      "role": "user" | "assistant" | "system",
      "content": "string"
    }
  ],
  "reasoningLevel": "minimal" | "low" | "medium" | "high",  // optional, default: "medium"
  "sessionId": "string"  // optional, continues existing session
}
```

#### Response

```json
{
  "content": "AI response text",
  "sessionId": "session-id",
  "tokens": {
    "prompt": 100,
    "completion": 50,
    "total": 150
  },
  "provider": "gemini" | "openai",
  "model": "model-name",
  "usage": {
    "dailyLimit": 100000,
    "used": 1500,
    "remaining": 98500
  }
}
```

### 2. Streaming Chat

**POST** `/api/chat/stream`

Send messages and receive a streamed response using Server-Sent Events.

#### Request Body

Same as non-streaming endpoint.

#### Response

Server-Sent Events stream with the following event types:

```javascript
// Session info
data: {"type": "session", "sessionId": "...", "provider": "...", "model": "..."}

// Content chunks
data: {"type": "content", "content": "partial response text"}

// Token usage (sent at end)
data: {"type": "tokens", "tokens": {"prompt": 100, "completion": 50, "total": 150}}

// Error
data: {"type": "error", "error": "error message"}

// Stream end
data: [DONE]
```

### 3. Get User Sessions

**GET** `/api/chat`

Retrieve user's chat sessions and usage information.

#### Response

```json
{
  "sessions": [
    {
      "id": "session-id",
      "status": "active" | "completed" | "expired",
      "messagesCount": 5,
      "tokensUsed": 1500,
      "createdAt": "2024-01-01T00:00:00Z",
      "updatedAt": "2024-01-01T00:30:00Z",
      "metadata": {
        "reasoningLevel": "medium",
        "provider": "gemini",
        "model": "gemini-2.5-pro"
      }
    }
  ],
  "usage": {
    "dailyLimit": 100000,
    "used": 15000,
    "remaining": 85000
  }
}
```

## Reasoning Levels

The API automatically selects the best model based on the reasoning level:

| Level | Description | Gemini Model | OpenAI Model |
|-------|------------|--------------|--------------|
| `minimal` | Fastest responses for simple tasks (no reasoning) | gemini-2.5-flash | gpt-5-nano-2025-08-07 |
| `low` | Basic reasoning for straightforward tasks | gemini-2.5-flash | gpt-5-mini-2025-08-07 |
| `medium` | Balanced performance (default) | gemini-2.5-pro | gpt-5-mini-2025-08-07 |
| `high` | Maximum reasoning for complex analysis | gemini-2.5-pro | gpt-5-2025-08-07 |

## Error Codes

| Status Code | Description |
|------------|-------------|
| 401 | Unauthorized - Invalid or missing authentication token |
| 400 | Bad Request - Invalid request body |
| 404 | Not Found - Session not found |
| 429 | Too Many Requests - Daily token limit exceeded |
| 500 | Internal Server Error |

## Example Usage

### JavaScript/TypeScript

```typescript
// Non-streaming request
const response = await fetch('https://api.example.com/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${idToken}`
  },
  body: JSON.stringify({
    messages: [
      { role: 'user', content: 'Help me create a budget' }
    ],
    reasoningLevel: 'medium'
  })
});

const data = await response.json();
console.log(data.content);
```

### Streaming with EventSource

```typescript
const eventSource = new EventSource('/api/chat/stream', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${idToken}`
  },
  body: JSON.stringify({
    messages: [
      { role: 'user', content: 'Write a haiku about budgeting' }
    ]
  })
});

eventSource.onmessage = (event) => {
  if (event.data === '[DONE]') {
    eventSource.close();
    return;
  }
  
  const data = JSON.parse(event.data);
  if (data.type === 'content') {
    console.log(data.content);
  }
};
```

### cURL

```bash
# Non-streaming
curl -X POST https://api.example.com/api/chat \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_ID_TOKEN" \
  -d '{
    "messages": [{"role": "user", "content": "Hello"}],
    "reasoningLevel": "minimal"
  }'

# Streaming
curl -N -X POST https://api.example.com/api/chat/stream \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_ID_TOKEN" \
  -H "Accept: text/event-stream" \
  -d '{
    "messages": [{"role": "user", "content": "Hello"}]
  }'
```

## Testing

Use the provided test script:

```bash
cd apps/backend
export AUTH_TOKEN="your-firebase-id-token"
./test-ai-endpoint.sh
```