import { Hono } from 'hono';
import { cors } from 'hono/cors';

const app = new Hono().basePath('/openapi-mcp-bridge');

app.use('*', cors());

// ─── Utility Functions ──────────────────────────────────────

function extractTools(spec) {
  const tools = [];
  if (!spec.paths) return tools;

  for (const [path, pathItem] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method.toLowerCase())) continue;

      const operationId = operation.operationId || `${method}_${path.replace(/[^a-z0-9]/gi, '_')}`;
      const parameters = operation.parameters || [];
      const requestBody = operation.requestBody;

      const properties = {};
      const required = [];

      parameters.forEach(param => {
        if (param.in === 'path' || param.in === 'query') {
          properties[param.name] = {
            type: param.schema?.type || 'string',
            description: param.description || '',
          };
          if (param.required) required.push(param.name);
        }
      });

      if (requestBody?.content?.['application/json']) {
        const schema = requestBody.content['application/json'].schema;
        if (schema.properties) {
          Object.assign(properties, schema.properties);
          if (schema.required) required.push(...schema.required);
        }
      }

      tools.push({
        name: operationId,
        description: operation.summary || operation.description || `${method.toUpperCase()} ${path}`,
        inputSchema: {
          type: 'object',
          properties,
          required: [...new Set(required)],
        },
      });
    }
  }

  return tools;
}

function mcpToolsFromSpec(spec) {
  const tools = extractTools(spec);
  return tools.map(tool => ({
    ...tool,
    _meta: {
      spec: spec.info?.title || 'Unknown API',
      version: spec.info?.version || '1.0.0',
    },
  }));
}

function generateAgentConfig(tools, spec) {
  return {
    name: 'openapi-agent',
    description: `AI Agent powered by ${spec.info?.title || 'REST API'}`,
    version: '1.0.0',
    tools: tools.map(t => ({
      name: t.name,
      description: t.description,
      schema: t.inputSchema,
    })),
    capabilities: {
      parallel_tool_calls: true,
      streaming: false,
    },
  };
}

// ─── Info / Health ──────────────────────────────────────────

app.get('/', (c) => {
  return c.json({
    name: 'OpenAPI to MCP Bridge',
    display_name: 'OpenAPI to MCP Server Generator',
    description: 'Convert REST API OpenAPI specs to AI Agent-ready MCP tool definitions',
    version: '1.0.0',
    tier: 'A',
    price_usd: 12.99,
    endpoints: {
      health: 'GET /openapi-mcp-bridge/health',
      tools: [
        'POST /api/v1/openapi_parse',
        'POST /api/v1/mcp_schema_generate',
        'POST /api/v1/tool_binding_auto',
        'POST /api/v1/agent_ready_export',
      ],
      mcp: 'POST /openapi-mcp-bridge/mcp (JSON-RPC 2.0)',
    },
  });
});

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'openapi-mcp-bridge-worker',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ─── API v1 Routes ──────────────────────────────────────────

// Tool 1: Parse OpenAPI spec
app.post('/api/v1/openapi_parse', async (c) => {
  try {
    const { spec } = await c.req.json();

    if (!spec) {
      return c.json({ error: 'spec is required' }, 400);
    }

    const tools = extractTools(spec);

    return c.json({
      success: true,
      api_name: spec.info?.title || 'Unknown API',
      api_version: spec.info?.version || '1.0.0',
      base_url: spec.servers?.[0]?.url || '',
      total_endpoints: tools.length,
      endpoints: tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: Object.keys(t.inputSchema.properties || {}),
      })),
    });
  } catch (err) {
    return c.json({ error: err.message }, 500);
  }
});

// Tool 2: Generate MCP schema from OpenAPI
app.post('/api/v1/mcp_schema_generate', async (c) => {
  try {
    const { spec } = await c.req.json();

    if (!spec) {
      return c.json({ error: 'spec is required' }, 400);
    }

    const mcpTools = mcpToolsFromSpec(spec);

    return c.json({
      success: true,
      mcp_version: '2024-11-05',
      server: {
        name: `${spec.info?.title || 'API'}-mcp-bridge`,
        version: spec.info?.version || '1.0.0',
      },
      tools: mcpTools,
    });
  } catch (err) {
    return c.json({ error: err.message }, 500);
  }
});

// Tool 3: Auto tool binding
app.post('/api/v1/tool_binding_auto', async (c) => {
  try {
    const { spec, api_endpoint } = await c.req.json();

    if (!spec) {
      return c.json({ error: 'spec is required' }, 400);
    }

    const tools = extractTools(spec);
    const bindings = tools.map(tool => {
      const match = tool.name.match(/^(get|post|put|patch|delete)_(.+)$/i);
      const method = match ? match[1].toUpperCase() : 'GET';
      const path = match ? `/${match[2].replace(/_/g, '/')}` : '/';

      return {
        tool_name: tool.name,
        http_method: method,
        endpoint_path: path,
        api_url: (api_endpoint || '').replace(/\/$/, '') + path,
        parameter_mapping: Object.entries(tool.inputSchema.properties || {}).reduce((acc, [key, val]) => {
          acc[key] = { location: 'query', required: tool.inputSchema.required?.includes(key) };
          return acc;
        }, {}),
      };
    });

    return c.json({
      success: true,
      total_bindings: bindings.length,
      bindings,
      configuration: {
        timeout_ms: 30000,
        retry_attempts: 3,
        cache_ttl_seconds: 3600,
      },
    });
  } catch (err) {
    return c.json({ error: err.message }, 500);
  }
});

// Tool 4: Export agent-ready config
app.post('/api/v1/agent_ready_export', async (c) => {
  try {
    const { spec, agent_name } = await c.req.json();

    if (!spec) {
      return c.json({ error: 'spec is required' }, 400);
    }

    const tools = extractTools(spec);
    const config = generateAgentConfig(tools, spec);

    return c.json({
      success: true,
      agent_config: {
        ...config,
        name: agent_name || config.name,
      },
      deployment_format: {
        json: 'Direct config import',
        yaml: 'For Kubernetes/container deployments',
        terraform: 'For infrastructure as code',
      },
      usage_examples: [
        {
          framework: 'Claude AI',
          code: `const tools = ${JSON.stringify(tools.slice(0, 1), null, 2)};`,
        },
      ],
    });
  } catch (err) {
    return c.json({ error: err.message }, 500);
  }
});

// ─── MCP Endpoint (JSON-RPC 2.0) ───────────────────────────

const MCP_SERVER_INFO = {
  name: 'openapi-mcp-bridge-server',
  version: '1.0.0',
};

// In-memory store for MCP context
const mcpContext = new Map();

async function handleMcpToolCall(toolName, args) {
  switch (toolName) {
    case 'openapi_parse': {
      const tools = extractTools(args.spec || {});
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            total_tools: tools.length,
            tools: tools.slice(0, 5),
          }, null, 2),
        }],
      };
    }

    case 'mcp_schema_generate': {
      const mcpTools = mcpToolsFromSpec(args.spec || {});
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            tools: mcpTools.slice(0, 3),
            mcp_version: '2024-11-05',
          }, null, 2),
        }],
      };
    }

    case 'tool_binding_auto': {
      const tools = extractTools(args.spec || {});
      const bindings = tools.slice(0, 3).map(t => ({
        tool: t.name,
        method: 'GET',
        path: '/api/endpoint',
      }));
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ bindings }, null, 2),
        }],
      };
    }

    case 'agent_ready_export': {
      const tools = extractTools(args.spec || {});
      const config = generateAgentConfig(tools, args.spec || {});
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(config, null, 2),
        }],
      };
    }

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

const MCP_TOOLS = [
  {
    name: 'openapi_parse',
    description: 'Parse OpenAPI specification and extract endpoints',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'OpenAPI 3.0+ specification',
        },
      },
      required: ['spec'],
    },
  },
  {
    name: 'mcp_schema_generate',
    description: 'Generate MCP tool schema from OpenAPI spec',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'OpenAPI specification',
        },
      },
      required: ['spec'],
    },
  },
  {
    name: 'tool_binding_auto',
    description: 'Auto-bind tools to API endpoints',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'OpenAPI specification',
        },
        api_endpoint: {
          type: 'string',
          description: 'Base API endpoint URL',
        },
      },
      required: ['spec'],
    },
  },
  {
    name: 'agent_ready_export',
    description: 'Export configuration ready for AI Agent deployment',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'OpenAPI specification',
        },
        agent_name: {
          type: 'string',
          description: 'Custom agent name',
        },
      },
      required: ['spec'],
    },
  },
];

app.post('/mcp', async (c) => {
  try {
    const body = await c.req.json();
    const { method, id, params, jsonrpc } = body;

    if (!method || !id) {
      return c.json({
        jsonrpc: '2.0',
        id: id || null,
        error: { code: -32600, message: 'Invalid Request' },
      }, 400);
    }

    switch (method) {
      case 'initialize':
        mcpContext.set('initialized', true);
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: MCP_SERVER_INFO,
          },
        });

      case 'tools/list':
        return c.json({
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOLS },
        });

      case 'tools/call': {
        if (!params?.name) {
          return c.json({
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing tool name' },
          }, 400);
        }

        try {
          const result = await handleMcpToolCall(params.name, params.arguments || {});
          return c.json({
            jsonrpc: '2.0',
            id,
            result,
          });
        } catch (err) {
          return c.json({
            jsonrpc: '2.0',
            id,
            error: {
              code: -32603,
              message: err.message,
            },
          }, 500);
        }
      }

      default:
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        }, 404);
    }
  } catch (err) {
    return c.json({
      jsonrpc: '2.0',
      error: {
        code: -32700,
        message: 'Parse error',
      },
    }, 400);
  }
});

export default app;
