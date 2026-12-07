/**
 * Student Hub assistant. Answers read-only questions about students, courses,
 * enrollments and S/4HANA business partners.
 */
// The service has no entities or actions of its own: the model can only use the
// tools of the two read-only MCP facades listed in @agent.connect. Every tool
// call runs in the caller's request context, so the caller's identity and the
// business services' @requires/@restrict rules apply unchanged.
@agent
@path: 'student-hub-agent'
@requires: 'authenticated-user'
@agent.connect: ['StudentToolsService', 'BusinessPartnerToolsService']
service StudentHubAgent {}
