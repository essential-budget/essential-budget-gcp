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
    }
  ]
};

export async function GET() {
  return NextResponse.json(openApiSpec);
}