import cds from '@sap/cds';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const LOG = cds.log('external-agent');

const MAX_RECOMMENDATIONS = 5;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TIMEOUT_MS = 30000;

const CourseProfileSchema = z.object({
  department: z.string().trim().min(1).max(50),
  status: z.string().trim().min(1).max(20),
  enrolledCourses: z.array(z.object({
    code: z.string().trim().min(1).max(10),
    title: z.string().trim().min(1).max(100),
    credits: z.number().int().min(0).max(30)
  }).strict()).max(30)
}).strict();

const RecommendationSchema = z.object({
  courseCode: z.string().trim().min(1).max(10),
  reason: z.string().trim().min(1).max(300),
  priority: z.number().int().min(1).max(MAX_RECOMMENDATIONS)
}).strict();

const AdviceSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  recommendations: z.array(RecommendationSchema).max(MAX_RECOMMENDATIONS),
  confidence: z.number().min(0).max(1)
}).strict();

export class ExternalAgentError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'ExternalAgentError';
    this.code = code;
    this.status = status;
  }
}

function readConfig() {
  const config = cds.env.externalAgent || {};
  const url = String(config.url || '').trim();
  if (!url) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_NOT_CONFIGURED',
      'External agent URL is not configured.'
    );
  }

  let base;
  try {
    base = new URL(url);
  } catch {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_CONFIG',
      'External agent URL is invalid.'
    );
  }

  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_CONFIG',
      'External agent URL must be an http(s) URL without embedded credentials.'
    );
  }

  if (cds.env.production &&
      ['localhost', '127.0.0.1', '::1'].includes(base.hostname)) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_CONFIG',
      'The local mock external agent cannot be used in production.'
    );
  }

  const timeoutMs = Math.min(
    Math.max(Number(config.timeoutMs) || DEFAULT_TIMEOUT_MS, 1000),
    MAX_TIMEOUT_MS
  );
  const retries = Math.min(Math.max(Number(config.retries) || 0, 0), 2);
  const cardPath = String(config.agentCardPath || '/.well-known/agent-card.json');
  const endpointPath = String(config.endpointPath || '');

  if (!cardPath.startsWith('/') || (endpointPath && !endpointPath.startsWith('/'))) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_CONFIG',
      'External-agent card and endpoint paths must start with "/".'
    );
  }

  return {
    base,
    cardPath,
    endpointPath,
    timeoutMs,
    retries,
    protocolVersion: String(config.protocolVersion || '0.3'),
    auth: config.auth || { type: 'none' }
  };
}

function isRetryable(error) {
  if (!error) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN'].includes(error.code)) return true;
  if (Number(error.upstreamStatus) >= 500) return true;
  if (Number(error.status) >= 500) return true;
  if (Number(error.code) >= 500) return true;
  return false;
}

function describeFetchError(error) {
  if (!error) return 'unknown error';
  const cause = error.cause || {};
  const code = cause.code || error.code;
  const message = cause.message || error.message || 'unknown error';
  return code && !message.includes(code) ? `${message} (${code})` : message;
}

const tokenCache = new Map();

async function getClientCredentialsToken(config) {
  const auth = config.auth || {};
  const tokenUrl = process.env.EXTERNAL_AGENT_TOKEN_URL || auth.tokenUrl;
  const clientId = process.env.EXTERNAL_AGENT_CLIENT_ID || auth.clientId;
  const clientSecret = process.env.EXTERNAL_AGENT_CLIENT_SECRET || auth.clientSecret;
  const scope = process.env.EXTERNAL_AGENT_SCOPE || auth.scope || '';

  if (!tokenUrl || !clientId || !clientSecret) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_AUTH_NOT_CONFIGURED',
      'External agent client credentials are not configured.'
    );
  }

  const cacheKey = `${tokenUrl}|${clientId}|${scope}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30000) {
    return cached.token;
  }

  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (scope) body.set('scope', scope);

  let response;
  try {
    response = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json'
      },
      body,
      signal: AbortSignal.timeout(config.timeoutMs)
    });
  } catch (error) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_AUTH_FAILED',
      `Could not obtain an external-agent token from ${tokenUrl}: ${describeFetchError(error)}`
    );
  }

  if (!response.ok) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_AUTH_FAILED',
      `External-agent token endpoint returned HTTP ${response.status}.`
    );
  }

  const payload = await response.json().catch(() => null);
  if (!payload?.access_token || typeof payload.access_token !== 'string') {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_AUTH_FAILED',
      'External-agent token endpoint returned no access token.'
    );
  }

  const expiresIn = Math.max(Number(payload.expires_in) || 300, 60);
  tokenCache.set(cacheKey, {
    token: payload.access_token,
    expiresAt: Date.now() + expiresIn * 1000
  });

  return payload.access_token;
}

async function getAuthHeaders(config) {
  const auth = config.auth || { type: 'none' };

  if (auth.type === 'none') {
    return {};
  }

  if (auth.type === 'bearer') {
    const token = process.env.EXTERNAL_AGENT_TOKEN || auth.token;
    if (!token) {
      throw new ExternalAgentError(
        'EXTERNAL_AGENT_AUTH_NOT_CONFIGURED',
        'External agent bearer token is not configured.'
      );
    }
    return { authorization: `Bearer ${token}` };
  }

  if (auth.type === 'client-credentials') {
    return { authorization: `Bearer ${await getClientCredentialsToken(config)}` };
  }

  throw new ExternalAgentError(
    'EXTERNAL_AGENT_INVALID_CONFIG',
    `Unsupported external-agent auth type: ${auth.type}`
  );
}

function createFetch(config, correlationId) {
  let authHeadersPromise;
  const authHeaders = () => {
    authHeadersPromise ??= getAuthHeaders(config);
    return authHeadersPromise;
  };

  return async (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    const auth = await authHeaders();
    for (const [name, value] of Object.entries(auth)) {
      headers.set(name, value);
    }
    headers.set('x-correlation-id', correlationId);

    return fetch(input, {
      ...init,
      headers,
      signal: AbortSignal.timeout(config.timeoutMs)
    });
  };
}

async function fetchAgentCard(config, fetchImpl) {
  const cardUrl = `${config.base.toString().replace(/\/$/, '')}${config.cardPath}`;
  let lastError;

  for (let attempt = 0; attempt <= config.retries; attempt += 1) {
    try {
      const response = await fetchImpl(cardUrl, {
        method: 'GET',
        headers: { accept: 'application/json' }
      });

      if (!response.ok) {
        const error = new ExternalAgentError(
          'EXTERNAL_AGENT_CARD_FAILED',
          `External-agent card returned HTTP ${response.status}.`
        );
        error.upstreamStatus = response.status;
        throw error;
      }

      const card = await response.json();
      if (!card || typeof card !== 'object' || typeof card.url !== 'string') {
        throw new ExternalAgentError(
          'EXTERNAL_AGENT_CARD_INVALID',
          'External-agent card is missing a valid url.'
        );
      }
      return card;
    } catch (error) {
      lastError = error;
      if (attempt >= config.retries || !isRetryable(error)) {
        break;
      }
      LOG.warn(`Retrying external-agent card fetch (${attempt + 1}/${config.retries})`);
    }
  }

  if (lastError instanceof ExternalAgentError) throw lastError;
  throw new ExternalAgentError(
    'EXTERNAL_AGENT_UNAVAILABLE',
    `External-agent card could not be fetched from ${cardUrl}: ${describeFetchError(lastError)}`
  );
}

function verifyAgentCard(config, card) {
  let endpoint;
  try {
    endpoint = new URL(card.url);
  } catch {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_CARD_INVALID',
      'External-agent card contains an invalid endpoint URL.'
    );
  }

  if (endpoint.username || endpoint.password) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_CARD_INVALID',
      'External-agent endpoint must not contain embedded credentials.'
    );
  }

  if (endpoint.origin !== config.base.origin) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_CARD_ORIGIN_MISMATCH',
      'External-agent card endpoint does not match the approved origin.'
    );
  }

  if (config.endpointPath && endpoint.pathname !== config.endpointPath) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_CARD_ENDPOINT_MISMATCH',
      'External-agent card endpoint does not match the approved endpoint path.'
    );
  }

  const version = String(card.protocolVersion || '');
  if (config.protocolVersion && !version.startsWith(config.protocolVersion)) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_PROTOCOL_UNSUPPORTED',
      `External agent protocol ${version || '(missing)'} is not supported.`
    );
  }

  return endpoint;
}

function extractAdvice(result) {
  if (result?.kind === 'task' && result.status?.state && result.status.state !== 'completed') {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_TASK_FAILED',
      `External agent task ended in state ${result.status.state}.`
    );
  }

  const parts = result?.kind === 'message'
    ? result.parts
    : result?.artifacts?.flatMap((artifact) => artifact.parts || []) || [];
  const dataPart = (parts || []).find((part) => part.kind === 'data');
  if (!dataPart) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_RESPONSE',
      'External agent returned no data part.'
    );
  }

  const parsed = AdviceSchema.safeParse(dataPart.data);
  if (!parsed.success) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_RESPONSE',
      'External agent response failed schema validation.'
    );
  }

  return parsed.data;
}

export async function requestCourseAdvice(profile, options = {}) {
  const config = readConfig();
  const correlationId = String(options.correlationId || randomUUID()).slice(0, 64);
  const parsedProfile = CourseProfileSchema.safeParse(profile);

  if (!parsedProfile.success) {
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_INVALID_REQUEST',
      'Course profile failed validation.',
      400
    );
  }

  const fetchImpl = createFetch(config, correlationId);
  const card = await fetchAgentCard(config, fetchImpl);
  verifyAgentCard(config, card);

  const { ClientFactory, ClientFactoryOptions, JsonRpcTransportFactory } =
    await import('@a2a-js/sdk/client');

  const factory = new ClientFactory(ClientFactoryOptions.createFrom(
    ClientFactoryOptions.default,
    {
      transports: [new JsonRpcTransportFactory({ fetchImpl })],
      preferredTransports: ['JSONRPC']
    }
  ));
  const client = await factory.createFromAgentCard(card);

  const message = {
    kind: 'message',
    messageId: randomUUID(),
    role: 'user',
    metadata: { correlationId },
    parts: [{
      kind: 'data',
      data: {
        task: 'course-advice',
        profile: parsedProfile.data
      }
    }]
  };

  let result;
  let lastError;
  for (let attempt = 0; attempt <= config.retries; attempt += 1) {
    try {
      result = await client.sendMessage({
        message,
        configuration: {
          blocking: true,
          acceptedOutputModes: ['application/json']
        }
      });
      break;
    } catch (error) {
      lastError = error;
      if (attempt >= config.retries || !isRetryable(error)) {
        break;
      }
      LOG.warn(`Retrying external-agent message (${attempt + 1}/${config.retries})`);
    }
  }

  if (!result) {
    if (lastError instanceof ExternalAgentError) throw lastError;
    throw new ExternalAgentError(
      'EXTERNAL_AGENT_UNAVAILABLE',
      `External agent call failed: ${describeFetchError(lastError)}`
    );
  }

  const advice = extractAdvice(result);
  LOG.info(
    `External advice received (${advice.recommendations.length} recommendation(s), correlation ${correlationId})`
  );

  return {
    ...advice,
    source: String(card.name || config.base.origin).slice(0, 200),
    trust: 'UNTRUSTED_EXTERNAL',
    correlationId
  };
}
