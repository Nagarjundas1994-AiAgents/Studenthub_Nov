/**
 * Student Hub assistant. Answers read-only questions about students, courses,
 * enrollments and S/4HANA business partners.
 */
// The service has no entities or actions of its own: the model can only use the
// tools of the MCP facades listed in @agent.connect. Every tool call runs in
// the caller's request context, so the caller's identity and the business
// services' @requires/@restrict rules apply unchanged. ExternalToolsService
// forwards to the standalone external agent, so one conversation can combine
// CAP data with external general knowledge / course help. The external agent
// calls back in the other direction via its POST /ask-native endpoint, which
// forwards a question to this A2A endpoint (see external-agent/README.md).
@agent
@path: 'student-hub-agent'
@requires: 'authenticated-user'
@agent.connect: ['StudentToolsService', 'BusinessPartnerToolsService', 'ExternalToolsService']
service StudentHubAgent {}
