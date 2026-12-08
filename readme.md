# Student Hub

Student administration app built with SAP CAP (Node.js) and a SAPUI5 front end. It manages students, courses and enrollments, and reads Business Partners live from an S/4HANA sandbox.

> **Full walkthrough with diagrams:** open [docs/student-hub-anatomy.html](docs/student-hub-anatomy.html) in a browser. It explains how the front end reaches the back end, the request flow, data model, roles and deployment. The diagrams use Mermaid and need internet access to load the fonts and renderer.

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
| `srv/weather-service.cds/.js` | `WeatherService` at `/odata/v4/weather/` (proxies OpenWeatherMap) |
| `srv/student-tools.cds/.js` | `StudentToolsService` MCP facade at `/mcp/student-tools` |
| `srv/bp-tools.cds/.js` | `BusinessPartnerToolsService` MCP facade at `/mcp/business-partner-tools` |
| `srv/student-agent.cds/.js` | `StudentHubAgent` A2A agent at `/a2a/student-hub-agent` |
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
- **Weather:** current conditions for any city through the `WeatherService` (OpenWeatherMap).

## Weather service

`WeatherService` exposes the external `Weather.WeatherEntry` entity and the unbound action `getWeather(City)` at `/odata/v4/weather/`. It calls OpenWeatherMap directly with `fetch`; no proxy server or extra dependency is involved.

- The OpenWeatherMap API key belongs in `.cdsrc-private.json` (already git-ignored) under `requires.Weather.credentials.APIKey`.
- The UI weather page is reachable at `#/weather` and through the Weather button in the top navigation.
- The `srv/external/Weather.cds` model is local to this app; it is not an imported SAP API.

## MCP tools (read-only)

Two MCP servers expose a small, named tool surface for AI clients. They are separate facade services on purpose: annotating the OData services with `@mcp` would also expose a generic `query` tool over every entity.

| MCP server | Endpoint | Tools |
|---|---|---|
| Student Tools | `http://localhost:4004/mcp/student-tools` | `list_students`, `get_student`, `list_courses`, `get_student_courses`, `get_student_average_credits`, `get_student_count` |
| Business Partner Tools | `http://localhost:4004/mcp/business-partner-tools` | `search_business_partners`, `get_business_partner`, `get_latest_business_partners` |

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

- The agent is a separate CAP service with no entities or actions of its own. `@agent.connect` limits it to the two MCP facades above, so it cannot query the data model directly and has no write path.
- Every tool call runs as the authenticated caller; the MCP facades and business services re-check roles. Unauthenticated calls get 401, and calls to tools the caller's role does not allow get 403.
- `srv/student-agent.js` allow-lists the nine read-only tools and replaces the generic system prompt with Student Hub instructions. Nothing that changes data is offered to the model.
- The agent uses DeepSeek `deepseek-flash` through DeepSeek's OpenAI-compatible API (`https://api.deepseek.com`), with thinking mode disabled so tool calls work reliably. The API key lives in `.cdsrc-private.json` (git-ignored) under `requires.llm.credentials.apiKey` and is never stored in `package.json`. Production switches to `aicore`, which needs an SAP AI Core / Generative AI Hub binding.
- The agent card follows A2A 0.3.0 (JSON-RPC transport, streaming enabled).

Example request with the `Nagarjuna` mock user:

```bash
curl -u Nagarjuna:Nagarjuna \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"msg-1","parts":[{"kind":"text","text":"List all students in CSE"}]}}}' \
  http://localhost:4004/a2a/student-hub-agent
```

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
- `Manager` has no grant on the `Students` entity in `@restrict`, so graduating as a Manager should be tested.
- The UI shows all buttons to every role. The server enforces permissions.

## Learn more

<https://cap.cloud.sap>
