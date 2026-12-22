import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const AGENT_PATH = '/a2a/academic-advisor';

const CATALOG = {
  CSE: [
    { code: 'CS104', reason: 'Deepens the CSE core with artificial intelligence.' },
    { code: 'CS105', reason: 'Adds cloud computing to the CSE specialization.' }
  ],
  ECE: [
    { code: 'EC103', reason: 'Strengthens the ECE networking foundation.' }
  ],
  MBA: [
    { code: 'MB102', reason: 'Adds financial accounting to the management track.' }
  ]
};

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
    ...extraHeaders
  });
  res.end(payload);
}

function rpcError(res, id, code, message) {
  return sendJson(res, 200, {
    jsonrpc: '2.0',
    id,
    error: { code, message }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function buildCard(baseUrl) {
  return {
    name: 'Academic Advisor Agent',
    description: 'Read-only course advice for Student Hub students.',
    url: `${baseUrl}${AGENT_PATH}`,
    version: '1.0.0',
    protocolVersion: '0.3.0',
    preferredTransport: 'JSONRPC',
    capabilities: {
      streaming: false,
      pushNotifications: false
    },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [
      {
        id: 'course-advice',
        name: 'Course advice',
        description: 'Recommends courses from a student profile without changing any data.',
        tags: ['academic', 'courses', 'advice'],
        examples: ['Recommend courses for a CSE student enrolled in CS101']
      }
    ]
  };
}

function buildAdvice(profile) {
  const enrolled = new Set(
    (profile?.enrolledCourses || []).map((course) => course.code)
  );
  const recommendations = (CATALOG[profile?.department] || [])
    .filter((course) => !enrolled.has(course.code))
    .slice(0, 2)
    .map((course, index) => ({
      courseCode: course.code,
      reason: course.reason,
      priority: index + 1
    }));

  return {
    summary: recommendations.length
      ? `Recommended ${recommendations.length} course(s) for the ${profile.department} track.`
      : `No additional ${profile?.department || 'department'} courses are currently recommended.`,
    recommendations,
    confidence: recommendations.length ? 0.82 : 0.5
  };
}

export async function createMockExternalAgent(options = {}) {
  const {
    port = 0,
    host = 'localhost',
    behavior = 'normal'
  } = options;

  let baseUrl;
  let requestCount = 0;
  let lastPayload = null;
  let lastMessageMetadata = null;

  const server = http.createServer(async (req, res) => {
    requestCount += 1;
    const url = new URL(req.url, 'http://localhost');

    if (req.method === 'POST' && url.pathname === '/oauth/token') {
      await readBody(req);
      return sendJson(res, 200, {
        access_token: 'mock-external-token',
        token_type: 'Bearer',
        expires_in: 3600
      });
    }

    if (behavior === 'require-auth' &&
        req.headers.authorization !== 'Bearer mock-external-token') {
      return sendJson(res, 401, { error: 'unauthorized' });
    }

    if (req.method === 'GET' &&
        (url.pathname === '/.well-known/agent-card.json' ||
         url.pathname === `${AGENT_PATH}/.well-known/agent-card.json`)) {
      const card = buildCard(baseUrl);
      if (behavior === 'bad-origin') {
        card.url = 'http://evil.example/a2a/academic-advisor';
      }
      if (behavior === 'bad-endpoint') {
        card.url = `${baseUrl}/a2a/other-agent`;
      }
      return sendJson(res, 200, card);
    }

    if (req.method !== 'POST' || url.pathname !== AGENT_PATH) {
      return sendJson(res, 404, { error: 'not found' });
    }

    if (behavior === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (behavior === 'server-error') {
      return sendJson(res, 500, { error: 'mock failure' });
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return rpcError(res, null, -32700, 'Parse error');
    }

    if (body.method !== 'message/send') {
      return rpcError(res, body.id, -32601, 'Method not found');
    }

    const dataPart = body.params?.message?.parts?.find((part) => part.kind === 'data');
    const data = dataPart?.data;
    if (!data || data.task !== 'course-advice' || !data.profile) {
      return rpcError(res, body.id, -32602, 'Invalid course-advice payload');
    }

    lastPayload = data;
    lastMessageMetadata = body.params.message.metadata || null;
    const advice = buildAdvice(data.profile);
    if (behavior === 'invalid-schema') {
      advice.recommendations.push({
        courseCode: 'NOT-A-COURSE',
        reason: 'This should be rejected by the client.',
        priority: 99,
        extra: 'unexpected'
      });
    }
    if (behavior === 'unknown-course') {
      advice.recommendations = [{
        courseCode: 'CS999',
        reason: 'This is schema-valid but does not exist in Student Hub.',
        priority: 1
      }];
    }

    return sendJson(res, 200, {
      jsonrpc: '2.0',
      id: body.id,
      result: {
        kind: 'message',
        role: 'agent',
        messageId: randomUUID(),
        parts: [{ kind: 'data', data: advice }]
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const address = server.address();
  baseUrl = `http://${host}:${address.port}`;

  return {
    baseUrl,
    url: `${baseUrl}${AGENT_PATH}`,
    get requestCount() {
      return requestCount;
    },
    get lastPayload() {
      return lastPayload;
    },
    get lastMessageMetadata() {
      return lastMessageMetadata;
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}

const isMain = process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.MOCK_EXTERNAL_AGENT_PORT || 4005);
  const behavior = process.env.MOCK_EXTERNAL_AGENT_BEHAVIOR || 'normal';
  try {
    const agent = await createMockExternalAgent({ port, behavior });
    console.log(`Mock external A2A agent listening at ${agent.url}`);
    console.log(`Agent card: ${agent.baseUrl}/.well-known/agent-card.json`);
    console.log(`Behavior: ${behavior}`);
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use.`);
      console.error('Another mock agent may still be running.');
      console.error(`Find it:  Get-NetTCPConnection -LocalPort ${port} | Select-Object OwningProcess`);
      console.error('Stop it:  Stop-Process -Id <PID>');
      console.error(`Or use:   $env:MOCK_EXTERNAL_AGENT_PORT=${port + 1}; npm run mock:external-agent`);
      process.exit(1);
    }
    throw error;
  }
}
