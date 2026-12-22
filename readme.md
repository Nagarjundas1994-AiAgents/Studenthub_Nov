# Student Hub

Student administration app built with SAP CAP (Node.js) and a SAPUI5 front end. It manages students, courses and enrollments, and reads Business Partners live from an S/4HANA sandbox.

> **Full beginner guide with diagrams:** open [docs/student-hub-complete-guide.html](docs/student-hub-complete-guide.html) in a browser. One file covers the whole project anatomy (folders, data, services, screen, request flows, roles, deployment) plus the native and external agent guides and how they connect to each other, in simple English with Mermaid diagrams. The diagrams need internet access to load the renderer.

## Architecture

```
Browser (UI5) --> App Router (xs-app.json) --> CAP server --> SQLite (dev) / SAP HANA (prod)
                                                    |
                                                    +--> S/4HANA sandbox (API_BUSINESS_PARTNER)
                                                    |
                                                    +--> approved external A2A agent (outbound, optional)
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
| `srv/student-agent.cds/.js` | `StudentHubAgent` inbound A2A agent at `/a2a/student-hub-agent` |
| `srv/external-agent-client.js` | Secure outbound A2A client with card verification, auth, timeout, schema validation and audit |
| `test/mock-external-agent.js` | Local mock A2A academic-advisor agent for development and tests |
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
- **External course advice:** the student detail page has an **External Advice** button that asks an approved external A2A agent for read-only course recommendations and stores the answer as untrusted advice.

## MCP tools (read-only)

Three MCP servers expose a small, named tool surface for AI clients. They are separate facade services on purpose: annotating the OData services with `@mcp` would also expose a generic `query` tool over every entity.

| MCP server | Endpoint | Tools |
|---|---|---|
| Student Tools | `http://localhost:4004/mcp/student-tools` | `list_students`, `get_student`, `list_courses`, `get_student_courses`, `get_student_average_credits`, `get_student_count`, `get_external_course_advice` |
| Business Partner Tools | `http://localhost:4004/mcp/business-partner-tools` | `search_business_partners`, `get_business_partner`, `get_latest_business_partners` |
| External Tools | `http://localhost:4004/mcp/external-tools` | `ask_external_agent`, `ask_course_helper` |

- Streamable HTTP (POST). Authenticate with the same mocked users as the app (HTTP Basic), for example `Nagarjuna` / `Nagarjuna`.
- Every tool is read-only with respect to Student Hub data. `get_external_course_advice` forwards to the outbound action described below; it sends only minimized student data and stores the answer as untrusted advice.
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
- `srv/student-agent.js` allow-lists the ten tools above and replaces the generic system prompt with Student Hub instructions. Nothing that changes data is offered to the model. `get_external_course_advice` results are labelled untrusted and the prompt tells the model to report them as advice only.
- The agent uses DeepSeek `deepseek-flash` through DeepSeek's OpenAI-compatible API (`https://api.deepseek.com`), with thinking mode disabled so tool calls work reliably. The API key lives in `.cdsrc-private.json` (git-ignored) under `requires.llm.credentials.apiKey` and is never stored in `package.json`. Production switches to `aicore`, which needs an SAP AI Core / Generative AI Hub binding.
- The agent card follows A2A 0.3.0 (JSON-RPC transport, streaming enabled).

Example request with the `Nagarjuna` mock user:

```bash
curl -u Nagarjuna:Nagarjuna \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"msg-1","parts":[{"kind":"text","text":"List all students in CSE"}]}}}' \
  http://localhost:4004/a2a/student-hub-agent
```

## External A2A agent (outbound)

Student Hub can call an approved external agent from the business layer:

```text
GET /odata/v4/student/getExternalCourseAdvice(ID=<student UUID>)
```

The action sends only the student's department, status and enrolled course details (code, title, credits). It does **not** send the student's name, email, student ID, business-partner number or the user's token.

Before sending anything, the client:

1. fetches `<external-url>/.well-known/agent-card.json`
2. requires the card's `url` to use the same origin and the configured `endpointPath`
3. requires A2A protocol `0.3.x`
4. authenticates as a workload (`none`, `bearer`, or OAuth2 client credentials)
5. sends `message/send` with a timeout and bounded retry
6. validates the answer against a strict schema
7. rejects unknown courses, duplicate recommendations and courses the student is already enrolled in
8. stores the answer as `UNTRUSTED_EXTERNAL` advice plus a success/failure audit record

It never changes student or enrollment state.

### Run the local mock

The repository includes a mock external academic-advisor agent:

```bash
npm run mock:external-agent
npx cds watch
```

The mock listens on `http://localhost:4005`. Use request **57** in `test.http` to call it. The mock has no authentication and is for local development only.

### Connect the real agent

Set the URL and auth in `.cdsrc-private.json` (git-ignored) or through environment variables:

```json
{
  "externalAgent": {
    "url": "https://your-agent.example.com",
    "endpointPath": "/a2a/your-agent",
    "auth": {
      "type": "client-credentials"
    }
  }
}
```

Supported auth types:

- `none` — local mock only
- `bearer` — token from `EXTERNAL_AGENT_TOKEN`
- `client-credentials` — token from `EXTERNAL_AGENT_TOKEN_URL`, `EXTERNAL_AGENT_CLIENT_ID`, `EXTERNAL_AGENT_CLIENT_SECRET`, and optional `EXTERNAL_AGENT_SCOPE`

The production configuration defaults to `client-credentials`. Never forward the calling user's token to the external agent.

The external agent must return a data part shaped like this:

```json
{
  "summary": "Short advice summary",
  "recommendations": [
    {
      "courseCode": "CS104",
      "reason": "Why this course is recommended",
      "priority": 1
    }
  ],
  "confidence": 0.82
}
```

`ExternalAgentAdvices` and `ExternalAgentAudits` are readable by `Admin` only. Other roles receive `403`. Run the client tests with:

```bash
npm run test:external-agent
```

The action is also exposed as the MCP tool `get_external_course_advice` in `StudentToolsService` and allow-listed for `StudentHubAgent`, so AI clients can request the same advice. The tool returns the stored-shaped result (`summary`, `recommendations`, `confidence`, `source`, `trust`, `correlationId`); the agent prompt treats it as untrusted content and never applies it to a student record.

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

- The external A2A agent defaults to the local mock. Configure the real URL and workload credentials before deploying; the production guard refuses `localhost`.
- External advice is stored as untrusted input and is never applied automatically to a student record.
- The S/4 sandbox API key is stored in `package.json`. Move it to an environment variable or a git-ignored file and rotate it.
- `Student.Name` is limited to 20 characters.
- The UI shows all buttons to every role. The server enforces permissions; create and update are Admin-only.

## Learn more

<https://cap.cloud.sap>
