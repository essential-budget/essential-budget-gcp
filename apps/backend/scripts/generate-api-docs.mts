#!/usr/bin/env tsx
/**
 * Generate OpenAPI documentation from the backend API
 *
 * Usage:
 *   npm run generate:api-docs
 *
 * This will generate:
 *   - apps/backend/docs/openapi.json - OpenAPI specification
 *   - apps/backend/docs/api-docs.md - Markdown documentation
 */

import { getApiDocs } from '../lib/swagger';
import fs from 'fs/promises';
import path from 'path';

interface OpenAPIOperation {
  summary?: string;
  description?: string;
  security?: Array<Record<string, string[]>>;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    schema?: any;
  }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, any>;
  };
  responses?: Record<string, {
    description: string;
    content?: Record<string, any>;
  }>;
}

async function generateDocs() {
  console.log('🔧 Generating API documentation...\n');

  // Get the OpenAPI spec
  const spec = getApiDocs();

  // Create docs directory if it doesn't exist
  const docsDir = path.join(process.cwd(), 'docs');
  await fs.mkdir(docsDir, { recursive: true });

  // Save OpenAPI JSON
  const openApiPath = path.join(docsDir, 'openapi.json');
  await fs.writeFile(openApiPath, JSON.stringify(spec, null, 2));
  console.log(`✅ OpenAPI spec saved to: ${openApiPath}`);

  // Generate Markdown documentation
  const markdown = generateMarkdown(spec);
  const mdPath = path.join(docsDir, 'api-docs.md');
  await fs.writeFile(mdPath, markdown);
  console.log(`✅ Markdown docs saved to: ${mdPath}`);

  // Print summary
  console.log('\n📊 Documentation Summary:');
  console.log(`   - Title: ${spec.info.title}`);
  console.log(`   - Version: ${spec.info.version}`);
  console.log(`   - Endpoints: ${Object.keys(spec.paths || {}).length}`);

  const authEndpoints = countAuthEndpoints(spec);
  console.log(`   - Authenticated: ${authEndpoints.authenticated}`);
  console.log(`   - Public: ${authEndpoints.public}`);

  console.log('\n🚀 To view the docs:');
  console.log('   - JSON: apps/backend/docs/openapi.json');
  console.log('   - Markdown: apps/backend/docs/api-docs.md');
  console.log('   - Interactive: Run backend and visit http://localhost:8080/api-docs (requires auth)');
}

function countAuthEndpoints(spec: any): { authenticated: number; public: number } {
  let authenticated = 0;
  let public = 0;

  Object.values(spec.paths || {}).forEach((pathMethods: any) => {
    Object.values(pathMethods).forEach((operation: any) => {
      if (operation.security && operation.security.length > 0) {
        authenticated++;
      } else {
        public++;
      }
    });
  });

  return { authenticated, public };
}

function generateMarkdown(spec: any): string {
  let md = `# ${spec.info.title}\n\n`;
  md += `**Version:** ${spec.info.version}\n\n`;

  if (spec.info.description) {
    md += `${spec.info.description}\n\n`;
  }

  md += `## Base URL\n\n`;
  md += spec.servers?.map((s: any) => `- ${s.description}: \`${s.url}\``).join('\n') || '- Development: `http://localhost:8080`\n';
  md += '\n\n';

  md += `## Authentication\n\n`;
  md += `Most endpoints require authentication via Firebase Bearer token.\n\n`;
  md += `Include the token in the Authorization header:\n`;
  md += '```\nAuthorization: Bearer YOUR_FIREBASE_TOKEN\n```\n\n';

  md += `## Endpoints\n\n`;

  // Group endpoints by tag
  const byTag: Record<string, Array<{ path: string; method: string; operation: OpenAPIOperation }>> = {};

  Object.entries(spec.paths || {}).forEach(([path, methods]: [string, any]) => {
    Object.entries(methods).forEach(([method, operation]: [string, any]) => {
      const tags = operation.tags || ['Other'];
      tags.forEach((tag: string) => {
        if (!byTag[tag]) byTag[tag] = [];
        byTag[tag].push({ path, method: method.toUpperCase(), operation });
      });
    });
  });

  // Generate docs by tag
  Object.entries(byTag).sort(([a], [b]) => a.localeCompare(b)).forEach(([tag, endpoints]) => {
    md += `### ${tag}\n\n`;

    endpoints.forEach(({ path, method, operation }) => {
      md += `#### ${method} ${path}\n\n`;

      if (operation.summary) {
        md += `**${operation.summary}**\n\n`;
      }

      if (operation.description) {
        md += `${operation.description}\n\n`;
      }

      if (operation.security?.length > 0) {
        md += `🔒 **Authentication Required**\n\n`;
      } else {
        md += `🌍 **Public Endpoint**\n\n`;
      }

      if (operation.parameters?.length > 0) {
        md += `**Parameters:**\n\n`;
        md += `| Name | In | Required | Description |\n`;
        md += `|------|-----|----------|-------------|\n`;
        operation.parameters.forEach((param: any) => {
          md += `| ${param.name} | ${param.in} | ${param.required ? 'Yes' : 'No'} | ${param.description || '-'} |\n`;
        });
        md += '\n';
      }

      if (operation.requestBody) {
        md += `**Request Body:**\n\n`;
        const content = operation.requestBody.content?.['application/json'];
        if (content?.schema) {
          md += '```json\n';
          md += JSON.stringify(content.example || generateExample(content.schema), null, 2);
          md += '\n```\n\n';
        }
      }

      if (operation.responses) {
        md += `**Responses:**\n\n`;
        Object.entries(operation.responses).forEach(([status, response]: [string, any]) => {
          md += `- **${status}**: ${response.description}\n`;

          const content = response.content?.['application/json'];
          if (content?.example) {
            md += '  ```json\n';
            md += '  ' + JSON.stringify(content.example, null, 2).split('\n').join('\n  ');
            md += '\n  ```\n';
          }
        });
        md += '\n';
      }

      md += '---\n\n';
    });
  });

  return md;
}

function generateExample(schema: any): any {
  if (schema.example) return schema.example;

  if (schema.type === 'object' && schema.properties) {
    const example: any = {};
    Object.entries(schema.properties).forEach(([key, prop]: [string, any]) => {
      example[key] = generateExample(prop);
    });
    return example;
  }

  if (schema.type === 'array' && schema.items) {
    return [generateExample(schema.items)];
  }

  // Default examples by type
  switch (schema.type) {
    case 'string':
      return schema.format === 'date-time' ? '2024-01-01T00:00:00Z' : 'string';
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return true;
    default:
      return null;
  }
}

// Run the generator
generateDocs().catch(error => {
  console.error('❌ Error generating documentation:', error);
  process.exit(1);
});