import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from "@nestjs/common";
import { AuthenticatedRequest } from "../common/request.types";
import { IntegrationsLegacyService } from "./integrations-legacy.service";
import { LegacyService } from "./legacy.service";

@Controller()
export class IntegrationsLegacyController {
  constructor(
    private readonly integrations: IntegrationsLegacyService,
    private readonly legacy: LegacyService
  ) {}

  // ── Workspace-scoped app integrations (Jira, Linear, Notion) ──
  // Connecting/configuring an app is workspace-wide; see the project-scoped mapping/sync/ticket
  // routes further below for picking which remote project/team feeds a given TestPilot project.

  @Get("/api/workspace/integrations/:provider/auth-url")
  integrationAuthUrl(@Req() req: AuthenticatedRequest, @Param("provider") provider: string) {
    return this.integrations.integrationAuthUrl(req.userId, provider);
  }

  @Get("/api/workspace/integrations/:provider/config")
  integrationConfig(@Req() req: AuthenticatedRequest, @Param("provider") provider: string) {
    return this.integrations.integrationConfigStatus(req.userId, provider);
  }

  @Post("/api/workspace/integrations/:provider/callback")
  integrationCallback(@Req() req: AuthenticatedRequest, @Param("provider") provider: string, @Body() body: Record<string, any>) {
    return this.integrations.integrationCallback(req.userId, provider, body);
  }

  @Delete("/api/workspace/integrations/:provider/disconnect")
  integrationDisconnect(@Req() req: AuthenticatedRequest, @Param("provider") provider: string) {
    return this.integrations.integrationDisconnect(req.userId, provider);
  }

  @Get("/api/workspace/integrations/:provider/status")
  integrationStatus(@Req() req: AuthenticatedRequest, @Param("provider") provider: string) {
    return this.integrations.integrationStatus(req.userId, provider);
  }

  // ── Project-scoped Jira mapping/sync/tickets ──

  @Get("/api/projects/:projectId/jira/status")
  jiraStatus(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.jiraStatus(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/jira/projects")
  jiraProjects(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.jiraProjects(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/jira/projects")
  connectJiraProjects(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.connectJiraProjects(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/jira/sync")
  syncJira(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.syncJira(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/jira/tickets")
  jiraTickets(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.jiraTickets(projectId, req.userId, query);
  }

  @Get("/api/projects/:projectId/jira/tickets/:issueKey")
  jiraTicketByKey(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("issueKey") issueKey: string) {
    return this.integrations.jiraTicketByKey(projectId, req.userId, issueKey);
  }

  @Post("/api/projects/:projectId/jira/comment")
  jiraComment(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.jiraComment(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/jira/search-issues")
  jiraSearchIssues(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.jiraSearchIssues(projectId, req.userId, query);
  }

  // ── Project-scoped Linear mapping/sync/tickets ──

  @Get("/api/projects/:projectId/linear/status")
  linearStatus(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.linearStatus(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/linear/teams")
  linearTeams(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.linearTeams(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/linear/teams")
  connectLinearTeams(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.connectLinearTeams(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/linear/sync")
  syncLinear(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.syncLinear(req.userId, projectId);
  }

  // ── Sync run status (polled by the Requirements page while a sync is in flight) ──

  @Get("/api/projects/:projectId/integrations/:provider/sync-status")
  integrationSyncStatus(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("provider") provider: string) {
    return this.integrations.integrationSyncStatus(req.userId, projectId, provider);
  }

  @Get("/api/projects/:projectId/integrations/sync-history")
  integrationSyncHistory(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.integrationSyncHistory(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/linear/tickets")
  linearTickets(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.linearTickets(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/linear/comment")
  linearComment(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.linearComment(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/linear/search-issues")
  linearSearchIssues(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.linearSearchIssues(projectId, req.userId, query);
  }

  // ── Project-scoped Notion mapping/sync/pages ──
  // One Notion database per TestPilot project; its pages are the tickets. Same shape as the Linear routes.

  @Get("/api/projects/:projectId/notion/status")
  notionStatus(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.notionStatus(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/notion/databases")
  notionDatabases(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.notionDatabases(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/notion/databases")
  connectNotionDatabase(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.connectNotionDatabase(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/notion/sync")
  syncNotion(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.syncNotion(req.userId, projectId);
  }

  @Get("/api/projects/:projectId/notion/pages")
  notionPages(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.notionPages(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/notion/comment")
  notionComment(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.notionComment(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/notion/search-pages")
  notionSearchPages(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.notionSearchPages(projectId, req.userId, query);
  }

  // ── Requirements page: cross-source (Jira + Linear + Notion) aggregates ──

  @Get("/api/projects/:projectId/tickets/summary")
  requirementsSummary(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.requirementsSummary(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/tickets")
  allTickets(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.integrations.allTickets(projectId, req.userId, query);
  }

  // ── Manual Requirements (standalone, no Jira/Linear/Notion required) ──

  @Get("/api/projects/:projectId/manual-requirements")
  listManualRequirements(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Query() query: Record<string, any>
  ) {
    return this.integrations.listManualRequirements(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/manual-requirements")
  createManualRequirement(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    return this.integrations.createManualRequirement(projectId, req.userId, body);
  }

  @Put("/api/projects/:projectId/manual-requirements/:requirementId")
  updateManualRequirement(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("requirementId") requirementId: string,
    @Body() body: Record<string, any>
  ) {
    return this.integrations.updateManualRequirement(projectId, requirementId, req.userId, body);
  }

  @Delete("/api/projects/:projectId/manual-requirements/:requirementId")
  deleteManualRequirement(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("requirementId") requirementId: string
  ) {
    return this.integrations.deleteManualRequirement(projectId, requirementId, req.userId);
  }

  @Post("/api/projects/:projectId/manual-requirements/:requirementId/testcases")
  linkManualRequirementTestCases(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("requirementId") requirementId: string,
    @Body() body: Record<string, any>
  ) {
    return this.integrations.linkManualRequirementTestCases(projectId, requirementId, req.userId, body);
  }

  @Delete("/api/projects/:projectId/manual-requirements/:requirementId/testcases/:testcaseId")
  unlinkManualRequirementTestCase(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("requirementId") requirementId: string,
    @Param("testcaseId") testcaseId: string
  ) {
    return this.integrations.unlinkManualRequirementTestCase(projectId, requirementId, testcaseId, req.userId);
  }

  // Real as of the archive sweep's notification work: `notifications` (V6) previously had no writer
  // anywhere in this codebase, so both routes were honest stubs (empty list, always-404 read) rather
  // than faking success — see LegacyService.notifyProjectMembers' own comment for the full history.

  @Get("/api/projects/:projectId/integrations/telegram")
  getTelegramIntegration(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.getProjectTelegramIntegration(projectId, req.userId);
  }

  @Put("/api/projects/:projectId/integrations/telegram")
  upsertTelegramIntegration(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.upsertProjectTelegramIntegration(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/integrations/telegram/test")
  testTelegramIntegration(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.integrations.testProjectTelegramIntegration(projectId, req.userId, body);
  }

  @Delete("/api/projects/:projectId/integrations/telegram")
  deleteTelegramIntegration(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.integrations.deleteProjectTelegramIntegration(projectId, req.userId);
  }
}
