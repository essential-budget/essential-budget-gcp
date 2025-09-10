import swaggerJsdoc from 'swagger-jsdoc';

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'My EB App Backend API',
      version: '1.0.0',
      description: 'Backend API for My EB App - Personal Budgeting Application. **IMPORTANT: All authenticated routes require an active premium subscription unless explicitly marked as public.**',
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
      },
      {
        name: 'OCR',
        description: 'Optical Character Recognition for receipt scanning (Premium Feature)'
      },
      {
        name: 'Receipts',
        description: 'Receipt management and search functionality (Premium Feature)'
      },
      {
        name: 'Grocery Lists',
        description: 'Smart grocery list generation based on purchase patterns (Premium Feature)'
      },
      {
        name: 'Community Prices',
        description: 'Anonymous community price sharing and comparison (Premium Feature)'
      },
      {
        name: 'Documentation',
        description: 'API documentation endpoints'
      }
    ]
  },
  apis: [
    './app/api/**/route.ts',
    './app/api/**/*.ts'
  ],
};

export const getApiDocs = () => {
  return swaggerJsdoc(options);
};