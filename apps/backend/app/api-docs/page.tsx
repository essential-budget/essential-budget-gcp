interface OpenAPIOperation {
  summary?: string;
  description?: string;
  security?: Array<Record<string, string[]>>;
  responses?: Record<string, {
    description: string;
    content?: {
      'application/json'?: {
        schema?: {
          properties?: Record<string, unknown>;
        };
      };
    };
  }>;
}

interface OpenAPISpec {
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: Array<{
    url: string;
    description?: string;
  }>;
  paths?: Record<string, Record<string, OpenAPIOperation>>;
}

async function getOpenApiSpec(): Promise<OpenAPISpec> {
  const baseUrl = process.env.NODE_ENV === 'production' 
    ? 'https://my-eb-app-backend--your-firebase-app.us-central1.hosted.app'
    : 'http://localhost:3000';
  
  try {
    const res = await fetch(`${baseUrl}/api/openapi.json`, { cache: 'no-store' });
    return await res.json();
  } catch {
    // Fallback to static spec if fetch fails
    return {
      info: { title: 'My EB App Backend API', version: '1.0.0' },
      paths: {}
    };
  }
}

export default async function ApiDocs() {
  const spec = await getOpenApiSpec();
  
  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '2rem', fontFamily: 'system-ui, -apple-system, sans-serif', color: '#333', background: '#fff' }}>
      <h1 style={{ color: '#333' }}>{spec.info.title}</h1>
      <p style={{ color: '#666' }}>Version: {spec.info.version}</p>
      <p style={{ color: '#666' }}>{spec.info.description}</p>
      
      <h2 style={{ color: '#333' }}>Available Endpoints</h2>
      
      <div style={{ marginTop: '2rem' }}>
        {Object.entries(spec.paths || {}).map(([path, methods]) => (
          <div key={path} style={{ marginBottom: '2rem', border: '1px solid #ddd', borderRadius: '8px', padding: '1rem' }}>
            <h3 style={{ margin: 0, color: '#333' }}>{path}</h3>
            {Object.entries(methods).map(([method, details]) => (
              <div key={method} style={{ marginTop: '1rem' }}>
                <span style={{ 
                  background: method === 'get' ? '#61affe' : '#49cc90',
                  color: 'white',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  fontWeight: 'bold',
                  fontSize: '12px',
                  textTransform: 'uppercase'
                }}>
                  {method}
                </span>
                <span style={{ marginLeft: '1rem', fontWeight: 'bold' }}>{details.summary}</span>
                <p style={{ color: '#666', marginTop: '0.5rem' }}>{details.description}</p>
                
                {details.security && (
                  <p style={{ fontSize: '14px', color: '#f93e3e' }}>
                    🔒 Requires Authentication (Bearer token)
                  </p>
                )}
                
                <details style={{ marginTop: '1rem' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 'bold', color: '#333' }}>Response Details</summary>
                  <div style={{ marginTop: '0.5rem', padding: '1rem', background: '#f5f5f5', borderRadius: '4px' }}>
                    {Object.entries(details.responses || {}).map(([status, response]) => (
                      <div key={status} style={{ marginBottom: '1rem', color: '#333' }}>
                        <strong>Status {status}:</strong> {response.description}
                        {response.content?.['application/json']?.schema && (
                          <pre style={{ background: '#fff', padding: '0.5rem', borderRadius: '4px', marginTop: '0.5rem', color: '#333', overflow: 'auto' }}>
                            {JSON.stringify(response.content['application/json'].schema.properties, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            ))}
          </div>
        ))}
      </div>
      
      <div style={{ marginTop: '3rem', paddingTop: '2rem', borderTop: '1px solid #ddd' }}>
        <h2 style={{ color: '#333' }}>Testing the API</h2>
        <p style={{ color: '#666' }}>You can test these endpoints using:</p>
        <ul style={{ color: '#666' }}>
          <li>curl from the command line</li>
          <li>Postman or similar API testing tools</li>
          <li>Your browser (for GET endpoints without authentication)</li>
        </ul>
        
        <h3 style={{ color: '#333' }}>Example: Health Check</h3>
        <pre style={{ background: '#f5f5f5', padding: '1rem', borderRadius: '4px', color: '#333', overflow: 'auto' }}>
{`curl ${spec.servers?.[0]?.url || 'https://your-api-url'}/api/health`}
        </pre>
        
        <h3 style={{ color: '#333' }}>Example: Authenticated Request</h3>
        <pre style={{ background: '#f5f5f5', padding: '1rem', borderRadius: '4px', color: '#333', overflow: 'auto' }}>
{`curl -H "Authorization: Bearer YOUR_FIREBASE_TOKEN" \\
  ${spec.servers?.[0]?.url || 'https://your-api-url'}/api/test-auth`}
        </pre>
      </div>
      
      <div style={{ marginTop: '2rem', fontSize: '14px', color: '#666' }}>
        <p>OpenAPI Specification: <a href="/api/openapi.json" target="_blank">/api/openapi.json</a></p>
      </div>
    </div>
  );
}