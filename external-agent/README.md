# External agent

Standalone agent service that the CAP app calls over HTTP. Separate process,
separate folder, no CAP and no npm dependencies (Node >= 18 built-ins only),
so it can be deployed and scaled independently of the CAP app.

```text
CAP StudentService.askExternalAgent(question)
  -> POST http://localhost:5001/ask   { question, user }
  <- { answer }
```

This is the opposite direction of the built-in CAP agent
(`srv/student-agent.cds`): there CAP *is* the A2A agent. Here CAP is the
*client* and this service is the agent. Both directions are wired: the native
A2A agent calls this service through the `ExternalToolsService` MCP facade
(`srv/external-tools.cds`), and this service calls back to the native agent
through `POST /ask-native` (below).

## Run

```bash
cd external-agent
npm start            # node server.js, no install step needed
```

Optional LLM mode (without it, the agent replies in stub mode):

```bash
# Windows PowerShell
$env:LLM_API_KEY = "sk-..."   # DeepSeek key; other OpenAI-compatible APIs work too
npm start
```

See `.env.example` for all variables (`PORT`, `HOST`, `AGENT_SHARED_SECRET`,
`LLM_BASE_URL`, `LLM_MODEL`, `CAP_AGENT_URL`, `CAP_AGENT_USER`,
`CAP_AGENT_PASSWORD`).

## API

| Request | Response |
|---|---|
| `GET /health` | `{ "status": "ok", "llm": true\|false, "model": "...", "courseHelper": true, "tasks": [...], "nativeAgent": true\|false }` |
| `GET /` or `GET /ui` | Minimal single-file HTML UI (`ui.html`, no assets/CDN) for ask / course helper / ask-native |
| `POST /ask` `{ "question": "...", "user": "caller-id" }` | `{ "answer": "..." }` |
| `POST /ask` without `question` | `400 { "error": "..." }` |
| LLM upstream failure | `502 { "error": "..." }` |
| `POST /ask-native` `{ "question": "..." }` | `{ "answer": "..." }` from the native CAP agent |
| `POST /ask-native` without `question` | `400 { "error": "..." }` |
| `POST /ask-native` secret/user not configured / CAP unreachable | `502 { "error": "..." }` |

`user` is the CAP caller ID, passed for traceability only. CAP never forwards
the caller's token here, and this service makes no authorization decisions —
CAP has already authenticated the user before calling.

## Course material helper (teachers)

`POST /course-helper` turns pasted course material into teaching aids. It uses
the same LLM settings, stub mode, shared-secret check, and body limits as
`/ask`. The material is treated as data, never as instructions, and the answer
must stay based on the material (the prompt says to name gaps instead of
inventing facts, and to remind the teacher to verify before classroom use).

```json
{
  "task": "mock-questions",
  "material": "Normalization reduces redundancy…",
  "courseTitle": "CS102 Database Management",
  "level": "beginner",
  "user": "caller-id"
}
```

| `task` | Output |
|---|---|
| `summarize` (default) | Overview, key points, important terms |
| `lesson-plan` | Objectives, timed sequence, examples, check questions |
| `mock-questions` | 5 short + 3 long questions, answer key at the end |
| `explain-simply` | Very simple English explanation with an everyday example |

| Request | Response |
|---|---|
| Missing/empty `material` | `400 { "error": "Missing required field: material" }` |
| Unknown `task` | `400` with the list of valid tasks |
| LLM upstream failure | `502 { "error": "Course helper LLM call failed: …" }` |

Via CAP (authenticated as usual):

```http
POST http://localhost:4004/odata/v4/student/askCourseHelper
```

```json
{ "task": "summarize", "material": "…", "courseTitle": "CS101", "level": "beginner" }
```

CAP validates `material` (400), passes upstream validation errors through as
400, and answers 502 when this service is unreachable. See requests 62–65 in
`test.http`. There is no UI page for the helper yet — API/test.http only.

## Call it from CAP

1. Start this agent (above).
2. Start CAP: `npx cds watch` from the repo root.
3. Call the unbound action:

```http
POST http://localhost:4004/odata/v4/student/askExternalAgent
```

```json
{ "question": "Explain normalization in three sentences" }
```

CAP-side config (in `package.json` under `cds.requires.ExternalAgent`, or env
vars which take precedence):

| Env var | Default | Purpose |
|---|---|---|
| `EXTERNAL_AGENT_URL` | `http://localhost:5001` | Agent base URL |
| `EXTERNAL_AGENT_SECRET` | — | Sent as `x-agent-secret` header when set |

Set `AGENT_SHARED_SECRET` here and `EXTERNAL_AGENT_SECRET` in CAP to the same
value before exposing the agent beyond localhost.

The same two endpoints are also exposed as MCP tools for AI clients and for
the native StudentHubAgent: `POST http://localhost:4004/mcp/external-tools`
tools `ask_external_agent` and `ask_course_helper` (see requests 66–70 in
`../test.http`).

## Call the native CAP agent (external -> native)

`POST /ask-native` forwards `question` as an A2A `message/send` to the native
`StudentHubAgent` (`POST {CAP_AGENT_URL}/a2a/student-hub-agent`) and returns
its answer text. The native agent therefore answers with Student Hub data
(students, courses, business partners) through this service.

```json
{ "question": "List the students in CSE department" }
```

- Needs `CAP_AGENT_URL` (default `http://localhost:4004`), `CAP_AGENT_USER`
  and `CAP_AGENT_PASSWORD` on this service. The forwarded call runs as that
  CAP user, so the native agent's tools enforce that user's roles. Use a
  least-privilege user; locally a mocked dev user works.
- Requires `AGENT_SHARED_SECRET` on this service, sent by callers as the
  `x-agent-secret` header. Without it the endpoint fails closed (502) —
  `/ask-native` spends the CAP service user's identity and LLM quota, so it
  is never served anonymously, whatever the bind address.
- Without secret/user/password, or when CAP is unreachable, answers 502.
- Production note: CAP uses XSUAA there, so Basic auth does not apply; an
  OAuth client / service user must replace it before this direction is used
  productively.
- No call loop: `/ask` and `/course-helper` never call native. If the native
  agent delegates back into this service (`ask_external_agent`), that call
  ends with a plain answer.

## Deploying separately

Run it as its own process/container (for example a separate Cloud Foundry
app) with `HOST=0.0.0.0`, `PORT` from the platform, `LLM_API_KEY` from the
secret store, and a shared secret set. Then point CAP at it with
`EXTERNAL_AGENT_URL=https://<your-agent-url>`. It is deliberately not part of
`mta.yaml`; add an MTA module only when production deployment is needed.
