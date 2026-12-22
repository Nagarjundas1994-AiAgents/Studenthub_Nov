import test from 'node:test';
import assert from 'node:assert/strict';
import cds from '@sap/cds';
import { createMockExternalAgent } from './mock-external-agent.js';
import {
  requestCourseAdvice,
  ExternalAgentError
} from '../srv/external-agent-client.js';

const PROFILE = {
  department: 'CSE',
  status: 'Active',
  enrolledCourses: [
    { code: 'CS101', title: 'Java Programming', credits: 4 }
  ]
};

function configure(agent, overrides = {}) {
  cds.env.externalAgent = {
    url: agent.baseUrl,
    agentCardPath: '/.well-known/agent-card.json',
    endpointPath: '/a2a/academic-advisor',
    timeoutMs: 2000,
    retries: 0,
    protocolVersion: '0.3',
    auth: { type: 'none' },
    ...overrides
  };
}

test('returns validated advice from the approved agent', async (t) => {
  const agent = await createMockExternalAgent();
  t.after(() => agent.close());
  configure(agent);

  const advice = await requestCourseAdvice(PROFILE, { correlationId: 'test-success' });

  assert.equal(advice.trust, 'UNTRUSTED_EXTERNAL');
  assert.equal(advice.correlationId, 'test-success');
  assert.equal(advice.recommendations[0].courseCode, 'CS104');
  assert.equal(advice.source, 'Academic Advisor Agent');
  assert.deepEqual(agent.lastPayload.profile, PROFILE);
  assert.equal(agent.lastMessageMetadata.correlationId, 'test-success');
  assert.equal(
    JSON.stringify(agent.lastPayload).includes('@example.com'),
    false,
    'no student contact data should leave Student Hub'
  );
});

test('refuses a card that advertises a different origin', async (t) => {
  const agent = await createMockExternalAgent({ behavior: 'bad-origin' });
  t.after(() => agent.close());
  configure(agent);

  await assert.rejects(
    requestCourseAdvice(PROFILE, { correlationId: 'test-origin' }),
    (error) => error instanceof ExternalAgentError &&
      error.code === 'EXTERNAL_AGENT_CARD_ORIGIN_MISMATCH'
  );
  assert.equal(agent.requestCount, 1, 'only the card should have been fetched');
});

test('refuses a card that advertises a different endpoint path', async (t) => {
  const agent = await createMockExternalAgent({ behavior: 'bad-endpoint' });
  t.after(() => agent.close());
  configure(agent);

  await assert.rejects(
    requestCourseAdvice(PROFILE, { correlationId: 'test-endpoint' }),
    (error) => error instanceof ExternalAgentError &&
      error.code === 'EXTERNAL_AGENT_CARD_ENDPOINT_MISMATCH'
  );
  assert.equal(agent.requestCount, 1, 'only the card should have been fetched');
});

test('rejects a response that does not match the strict schema', async (t) => {
  const agent = await createMockExternalAgent({ behavior: 'invalid-schema' });
  t.after(() => agent.close());
  configure(agent);

  await assert.rejects(
    requestCourseAdvice(PROFILE, { correlationId: 'test-schema' }),
    (error) => error instanceof ExternalAgentError &&
      error.code === 'EXTERNAL_AGENT_INVALID_RESPONSE'
  );
});

test('uses a workload token for client-credentials auth', async (t) => {
  const agent = await createMockExternalAgent({ behavior: 'require-auth' });
  t.after(() => agent.close());
  configure(agent, {
    auth: {
      type: 'client-credentials',
      tokenUrl: `${agent.baseUrl}/oauth/token`,
      clientId: 'student-hub-test',
      clientSecret: 'test-secret'
    }
  });

  const advice = await requestCourseAdvice(PROFILE, { correlationId: 'test-auth' });

  assert.equal(advice.recommendations[0].courseCode, 'CS104');
  assert.equal(agent.lastMessageMetadata.correlationId, 'test-auth');
});

test('fails closed when the agent exceeds the timeout', async (t) => {
  const agent = await createMockExternalAgent({ behavior: 'slow' });
  t.after(() => agent.close());
  configure(agent, { timeoutMs: 1000 });

  await assert.rejects(
    requestCourseAdvice(PROFILE, { correlationId: 'test-timeout' }),
    (error) => error instanceof ExternalAgentError &&
      error.code === 'EXTERNAL_AGENT_UNAVAILABLE'
  );
});
