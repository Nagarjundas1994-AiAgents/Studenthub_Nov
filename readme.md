# Student Hub

Student administration app built with SAP CAP (Node.js) and a SAPUI5 front end. It manages students, courses and enrollments, and reads Business Partners live from an S/4HANA sandbox.

> **Full beginner guide with diagrams:** open [docs/student-hub-complete-guide.html](docs/student-hub-complete-guide.html) in a browser. One file covers the whole project anatomy (folders, data, services, screen, request flows, roles, deployment) plus the native and external agent guides and how they connect to each other, in simple English with Mermaid diagrams. The diagrams need internet access to load the renderer.

## Architecture

```
Browser (UI5) --> App Router (xs-app.json) --> CAP server --> SQLite (dev) / SAP HANA (prod)
                                                    |
                                                    +--> S/4HANA sandbox (API_BUSINESS_PARTNER)
```

| Folder / file | Purpose |
|---|---|
| `app/studenthub/` | UI5 app: `manifest.json`, `view/*.xml`, `controller/*.js`, `css/`, `i18n/` |
| `app/router/` | App Router config (`xs-app.json`) |
| `db/schema.cds`, `db/data/*.csv` | Entities (Student, Course, Enrollments) and seed data |
| `srv/student-service.cds/.js` | `StudentService` at `/odata/v4/student/` |
| `srv/s4-service.cds/.js` | `DavidS4Service` at `/odata/v4/david-s4/` (proxies S/4HANA) |
| `srv/student-tools.cds/.js` | `StudentToolsService` MCP facade at `/mcp/student-tools` |
| `srv/external-tools.cds/.js` | `ExternalToolsService` MCP facade at `/mcp/external-tools` (forwards to the external agent) |
| `srv/bp-tools.cds/.js` | `BusinessPartnerToolsService` MCP facade at `/mcp/business-partner-tools` |
| `srv/student-agent.cds/.js` | `StudentHubAgent` A2A agent at `/a2a/student-hub-agent` |
| `external-agent/` | Standalone external agent service (port 5001) that CAP calls; see its `README.md` |
| `srv/external/` | Imported S/4 API definition |
| `mta.yaml`, `xs-security.json` | Cloud Foundry deployment and roles |
| `.cdsrc-private.json` | Local secret overrides (git-ignored): the DeepSeek API key for the agent |
| `docs/` | Documentation (architecture walkthrough) |
| `test.http` | Sample API requests |

## Run locally

```bash
npm install
npx cds watch
```

Open <http://localhost:4004/studenthub/index.html> and sign in with a mocked user:

| User | Password | Role |
|---|---|---|
| Nagarjuna | Nagarjuna | Admin |
| Kaushal | Kaushal | Manager |
| Venkat | Venkat | User |
| David | David | User |

The AI agent uses DeepSeek. Its API key belongs in `.cdsrc-private.json` (already git-ignored):

```json
{
  "requires": {
    "llm": {
      "credentials": {
        "apiKey": "sk-..."
      }
    }
  }
}
```

## Features

- **Students:** search, filter by department, create, edit, delete, suspend/activate, graduate, change department, enroll in or drop courses, view enrolled courses, average credits, total count, list by department.
- **Courses:** read-only course list.
- **Business Partners:** list and search S/4HANA partners, filter by category, latest N, lookup by UUID, details, name and existence check.

## MCP tools (read-only)

Three MCP servers expose a small, named tool surface for AI clients. They are separate facade services on purpose: annotating the OData services with `@mcp` would also expose a generic `query` tool over every entity.

| MCP server | Endpoint | Tools |
|---|---|---|
| Student Tools | `http://localhost:4004/mcp/student-tools` | `list_students`, `get_student`, `list_courses`, `get_student_courses`, `get_student_average_credits`, `get_student_count` |
| Business Partner Tools | `http://localhost:4004/mcp/business-partner-tools` | `search_business_partners`, `get_business_partner`, `get_latest_business_partners` |
| External Tools | `http://localhost:4004/mcp/external-tools` | `ask_external_agent`, `ask_course_helper` |

- Streamable HTTP (POST). Authenticate with the same mocked users as the app (HTTP Basic), for example `Nagarjuna` / `Nagarjuna`.
- Every tool is read-only, typed, and returns a summary rather than the full entity.
- `cds.mcp.per_action_tool: true` exposes one MCP tool per function; `cds.mcp.autowire: false` stops the dev server from writing these endpoints into your global OpenCode/Claude config. Register them manually if you want them in your client.
- Tool results are data, not instructions; identity and roles come from the request token. The business services still enforce their own `@requires`/`@restrict` rules.
- The S/4 business partner facade is for the local sandbox only; review the SAP API Policy before exposing it productively.

## A2A agent (read-only)

`StudentHubAgent` exposes the app to A2A clients (for example Joule or another agent):

| What | URL |
|---|---|
| A2A JSON-RPC endpoint | `http://localhost:4004/a2a/student-hub-agent` |
| Agent card | `http://localhost:4004/a2a/student-hub-agent/.well-known/agent-card.json` |

- The agent is a separate CAP service with no entities or actions of its own. `@agent.connect` limits it to the three MCP facades above, so it cannot query the data model directly and has no write path. The third facade forwards to the external agent, so one A2A message can combine CAP data with external general knowledge or course help (results are presented labelled by source).
- Every tool call runs as the authenticated caller; the MCP facades and business services re-check roles. Unauthenticated calls get 401, and calls to tools the caller's role does not allow get 403.
- `srv/student-agent.js` allow-lists the eleven read-only tools and replaces the generic system prompt with Student Hub instructions. Nothing that changes data is offered to the model.
- The agent uses DeepSeek `deepseek-flash` through DeepSeek's OpenAI-compatible API (`https://api.deepseek.com`), with thinking mode disabled so tool calls work reliably. The API key lives in `.cdsrc-private.json` (git-ignored) under `requires.llm.credentials.apiKey` and is never stored in `package.json`. Production switches to `aicore`, which needs an SAP AI Core / Generative AI Hub binding.
- The agent card follows A2A 0.3.0 (JSON-RPC transport, streaming enabled).

Example request with the `Nagarjuna` mock user:

```bash
curl -u Nagarjuna:Nagarjuna \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"msg-1","parts":[{"kind":"text","text":"List all students in CSE"}]}}}' \
  http://localhost:4004/a2a/student-hub-agent
```

## External agent (CAP calls it)

The opposite direction of the A2A agent above: here CAP is the client and a
separate service is the agent. `external-agent/` is a standalone Node service
(no CAP, no npm dependencies) on port 5001:

```text
POST /odata/v4/student/askExternalAgent { "question": "..." }   (CAP action)
  -> POST http://localhost:5001/ask { question, user }          (external agent)
  <- { "answer": "..." }
```

- Start the agent with `cd external-agent && npm start`, then start CAP as usual.
- With `LLM_API_KEY` set (DeepSeek by default, any OpenAI-compatible API works) the agent answers with an LLM; without a key it answers in stub mode, which proves the CAP -> agent wiring.
- CAP config: `cds.requires.ExternalAgent.credentials.url` in `package.json`, overridden by env `EXTERNAL_AGENT_URL`. Optional shared secret: `AGENT_SHARED_SECRET` on the agent, `EXTERNAL_AGENT_SECRET` on CAP.
- Missing `question` gives 400; agent unreachable or erroring gives 502. CAP does not forward the caller's token; only the user ID goes along for traceability.
- See `external-agent/README.md` for the full API and separate deployment notes.

Course material helper for teachers (same external agent, second endpoint): `POST /odata/v4/student/askCourseHelper {task, material, courseTitle, level}` (CAP action, Manager/Admin only) → `POST http://localhost:5001/course-helper` → answer text. Tasks: `summarize` (default), `lesson-plan`, `mock-questions`, `explain-simply`. Material is pasted text treated as data; missing material or unknown task gives 400. Try requests 62–65 in `test.http`, or the external agent's own minimal UI at `http://localhost:5001/` (single `ui.html`, no framework).

**Both directions are connected.** Native → external: the A2A agent above calls the external agent through the `ExternalToolsService` MCP facade (`ask_external_agent`, `ask_course_helper`), so a single A2A message can combine Student Hub data with external answers. External → native: `POST http://localhost:5001/ask-native { "question": "..." }` on the external agent forwards the question to the StudentHubAgent A2A endpoint and returns its answer. `/ask-native` needs `AGENT_SHARED_SECRET` (sent as `x-agent-secret` header; without it the endpoint fails closed with 502) plus `CAP_AGENT_USER` / `CAP_AGENT_PASSWORD` on the external agent (a mocked dev user locally; production XSUAA would need an OAuth client instead of Basic auth) and answers 502 when they are unset or CAP is unreachable. Try requests 66–70 in `test.http`.

## How the UI calls the back end

- Table reads and filters use the OData V4 model, for example `GET /odata/v4/student/Students?$filter=...`.
- Actions use `fetch` with a CSRF token, for example `POST /odata/v4/student/Students(ID='...')/StudentService.suspendStudent`.
- Hash routes (`#/`, `#/courses`, `#/business-partners`) switch pages without a server call.

## Roles

- `User`: read, average credits.
- `Manager`: also graduate students.
- `Admin`: full access, including delete.

## Build and deploy

```bash
mbt build
cf deploy mta_archives/Studenthub_Nov_1.0.0.mtar
```

`mta.yaml` compiles CAP and copies `app/studenthub` into `.deploy/app-router/resources/studenthub`. Edit files under `app/studenthub` only.

## Known issues

- The S/4 sandbox API key is stored in `package.json`. Move it to an environment variable or a git-ignored file and rotate it.
- `Student.Name` is limited to 20 characters.
- The UI shows all buttons to every role. The server enforces permissions; create and update are Admin-only.

## Learn more

<https://cap.cloud.sap>
