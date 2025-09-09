import { NextResponse } from 'next/server';

const openApiSpec = {
  openapi: '3.0.0',
  info: {
    title: 'My EB App Backend API',
    version: '1.0.0',
    description: 'Backend API for My EB App - Personal Budgeting Application',
  },
  servers: [
    {
      url: 'https://my-eb-app-backend--your-firebase-app.us-central1.hosted.app',
      description: 'Production'
    },
    {
      url: 'http://localhost:3000',
      description: 'Development'
    }
  ],
  paths: {
    '/api/health': {
      get: {
        summary: 'Health check endpoint',
        description: 'Returns the health status of the API',
        tags: ['Health'],
        responses: {
          '200': {
            description: 'API is healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: {
                      type: 'string',
                      example: 'healthy'
                    },
                    timestamp: {
                      type: 'string',
                      format: 'date-time'
                    },
                    version: {
                      type: 'string',
                      example: '1.0.0'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/test-auth': {
      get: {
        summary: 'Test authentication endpoint',
        description: 'Verifies Firebase authentication token and returns user information',
        tags: ['Authentication'],
        security: [
          {
            firebaseAuth: []
          }
        ],
        responses: {
          '200': {
            description: 'Authentication successful',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    authenticated: {
                      type: 'boolean',
                      example: true
                    },
                    uid: {
                      type: 'string',
                      example: 'user123'
                    },
                    email: {
                      type: 'string',
                      format: 'email',
                      example: 'user@example.com'
                    }
                  }
                }
              }
            }
          },
          '401': {
            description: 'Unauthorized - Invalid or missing token',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: {
                      type: 'string',
                      example: 'No token provided'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/chat': {
      post: {
        summary: 'AI Chat Completion',
        description: 'Send messages to AI and receive a complete response with session management',
        tags: ['AI Chat'],
        security: [
          {
            firebaseAuth: []
          }
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['messages'],
                properties: {
                  messages: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        role: {
                          type: 'string',
                          enum: ['user', 'assistant', 'system']
                        },
                        content: {
                          type: 'string'
                        }
                      }
                    }
                  },
                  reasoningLevel: {
                    type: 'string',
                    enum: ['minimal', 'low', 'medium', 'high'],
                    default: 'medium',
                    description: 'AI reasoning level - minimal (fastest), low, medium (balanced), high (most thorough)'
                  },
                  sessionId: {
                    type: 'string',
                    description: 'Optional session ID to continue existing conversation'
                  }
                }
              }
            }
          }
        },
        responses: {
          '200': {
            description: 'Successful response',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    content: {
                      type: 'string'
                    },
                    sessionId: {
                      type: 'string'
                    },
                    tokens: {
                      type: 'object',
                      properties: {
                        prompt: { type: 'number' },
                        completion: { type: 'number' },
                        total: { type: 'number' }
                      }
                    },
                    provider: {
                      type: 'string',
                      enum: ['gemini', 'openai']
                    },
                    model: {
                      type: 'string'
                    },
                    usage: {
                      type: 'object',
                      properties: {
                        dailyLimit: { type: 'number' },
                        used: { type: 'number' },
                        remaining: { type: 'number' }
                      }
                    }
                  }
                }
              }
            }
          },
          '401': {
            description: 'Unauthorized'
          },
          '429': {
            description: 'Daily token limit exceeded'
          }
        }
      },
      get: {
        summary: 'Get User Sessions',
        description: 'Retrieve user chat sessions and token usage information',
        tags: ['AI Chat'],
        security: [
          {
            firebaseAuth: []
          }
        ],
        responses: {
          '200': {
            description: 'List of user sessions',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sessions: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'string' },
                          status: { type: 'string' },
                          messagesCount: { type: 'number' },
                          tokensUsed: { type: 'number' },
                          createdAt: { type: 'string' },
                          updatedAt: { type: 'string' }
                        }
                      }
                    },
                    usage: {
                      type: 'object',
                      properties: {
                        dailyLimit: { type: 'number' },
                        used: { type: 'number' },
                        remaining: { type: 'number' }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/chat/stream': {
      post: {
        summary: 'AI Chat Streaming',
        description: 'Stream AI responses in real-time using Server-Sent Events',
        tags: ['AI Chat'],
        security: [
          {
            firebaseAuth: []
          }
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['messages'],
                properties: {
                  messages: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        role: {
                          type: 'string',
                          enum: ['user', 'assistant', 'system']
                        },
                        content: {
                          type: 'string'
                        }
                      }
                    }
                  },
                  reasoningLevel: {
                    type: 'string',
                    enum: ['minimal', 'low', 'medium', 'high'],
                    default: 'medium',
                    description: 'AI reasoning level - minimal (fastest), low, medium (balanced), high (most thorough)'
                  },
                  sessionId: {
                    type: 'string',
                    description: 'Optional session ID to continue existing conversation'
                  }
                }
              }
            }
          }
        },
        responses: {
          '200': {
            description: 'Server-Sent Events stream',
            content: {
              'text/event-stream': {
                schema: {
                  type: 'string',
                  description: 'SSE stream with session info, content chunks, and token usage'
                }
              }
            }
          },
          '401': {
            description: 'Unauthorized'
          },
          '429': {
            description: 'Daily token limit exceeded'
          }
        }
      }
    }
  },
  components: {
    securitySchemes: {
      firebaseAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Firebase ID token - Add "Bearer " prefix to your token'
      }
    }
  },
  tags: [
    {
      name: 'Health',
      description: 'Health check endpoints'
    },
    {
      name: 'Authentication',
      description: 'Authentication test endpoints'
    },
    {
      name: 'AI Chat',
      description: 'AI-powered chat endpoints with Gemini and OpenAI integration'
    }
  ]
};

export async function GET() {
  return NextResponse.json(openApiSpec);
}