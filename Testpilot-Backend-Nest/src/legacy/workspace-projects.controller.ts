import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { AuthenticatedRequest } from "../common/request.types";
import { WelcomeEmailService } from "../welcome-email/welcome-email.service";
import { ReportsService } from "./reports.service";
import { LegacyService } from "./legacy.service";
import { WorkspaceProjectsService } from "./workspace-projects.service";

@Controller()
export class WorkspaceProjectsController {
  constructor(
    private readonly workspaceProjects: WorkspaceProjectsService,
    private readonly reports: ReportsService,
    private readonly welcomeEmail: WelcomeEmailService,
    private readonly legacy: LegacyService
  ) {}

  @Post("/api/onboarding/workspace")
  createWorkspace(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createWorkspace(req.userId, body);
  }

  @Post("/api/onboarding/org-and-project")
  createOrgAndProject(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createOrgAndProject(req.userId, body);
  }

  @Get("/api/workspace")
  workspace(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.workspace(req.userId);
  }

  @Get("/api/workspaces")
  listWorkspaces(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.listWorkspaces(req.userId);
  }

  @Post("/api/workspaces")
  createAdditionalWorkspace(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createWorkspace(req.userId, body);
  }

  @Post("/api/workspaces/:id/switch")
  switchWorkspace(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.switchWorkspace(req.userId, id);
  }

  @Patch("/api/workspace")
  updateWorkspace(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.updateWorkspace(req.userId, body);
  }

  @Get("/api/workspace/analytics")
  async workspaceAnalytics(@Req() req: AuthenticatedRequest) {
    const workspace = await this.workspaceProjects.workspace(req.userId);
    // The caller is passed through so the workspace dashboard can be narrowed to the projects they can
    // actually reach — see analytics(). Basecamp 10199551447.
    return this.reports.analytics(undefined, workspace.id, req.userId);
  }

  @Get("/api/workspace/members")
  workspaceMembers(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.workspaceMembers(req.userId);
  }

  @Post("/api/workspace/members")
  addWorkspaceMember(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.addWorkspaceMember(req.userId, body);
  }

  @Delete("/api/workspace/members/:userId")
  removeWorkspaceMember(@Req() req: AuthenticatedRequest, @Param("userId") userId: string) {
    return this.workspaceProjects.removeWorkspaceMember(req.userId, userId);
  }

  @Get("/api/workspace/project-access")
  projectAccess(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.workspaceProjectAccess(req.userId);
  }

  @Put("/api/workspace/project-access")
  setProjectAccess(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.addProjectMember(req.userId, body.projectId, { userId: body.userId, role: body.role });
  }

  @Delete("/api/workspace/project-access")
  removeProjectAccess(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.removeProjectMember(req.userId, body.projectId, body.userId);
  }

  @Get("/api/workspace/ai-keys")
  aiKeys(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.aiKeys(req.userId);
  }

  @Get("/api/workspace/ai-keys/:keyId/balance")
  aiKeyBalance(@Req() req: AuthenticatedRequest, @Param("keyId") keyId: string) {
    return this.workspaceProjects.getWorkspaceAiKeyBalance(req.userId, keyId);
  }

  @Post("/api/workspace/ai-keys")
  createAiKey(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createAiKey(req.userId, body);
  }

  @Get("/api/workspace/ai-providers")
  aiProviders() {
    return this.workspaceProjects.listAiProviders();
  }

  // POST, not GET: the settings form calls this with an unsaved API key in the body,
  // which must not end up in a URL, a proxy log, or the browser history.
  @Post("/api/workspace/ai-keys/models")
  listProviderModels(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.listProviderModels(req.userId, body);
  }

  @Delete("/api/workspace/ai-keys/:keyId")
  deleteAiKey(@Req() req: AuthenticatedRequest, @Param("keyId") keyId: string) {
    return this.workspaceProjects.deleteAiKey(req.userId, keyId);
  }

  @Post("/api/workspace/ai-keys/allocations")
  allocateAiKey(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.allocateAiKey(req.userId, body);
  }

  @Post("/api/workspace/members/role")
  changeWorkspaceMemberRole(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.changeWorkspaceMemberRole(req.userId, body.userId, body.role);
  }

  @Get("/api/workspace/invitations")
  listInvitations(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.listInvitations(req.userId);
  }

  @Post("/api/workspace/invitations")
  createInvitation(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createInvitation(req.userId, body);
  }

  @Delete("/api/workspace/invitations/:id")
  cancelInvitation(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.cancelInvitation(req.userId, id);
  }

  @Post("/api/workspace/invitations/:id/resend")
  resendInvitation(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.resendInvitation(req.userId, id);
  }

  @Get("/api/invitations/:token")
  getInvitation(@Param("token") token: string) {
    return this.workspaceProjects.getInvitationByToken(token);
  }

  @Post("/api/invitations/:token/accept")
  acceptInvitation(@Req() req: AuthenticatedRequest, @Param("token") token: string) {
    return this.workspaceProjects.acceptInvitation(req.userId, token);
  }

  @Post("/api/invitations/:token/decline")
  declineInvitation(@Req() req: AuthenticatedRequest, @Param("token") token: string) {
    return this.workspaceProjects.declineInvitation(req.userId, token);
  }

  @Post("/api/invitations/:token/register")
  async registerFromInvitation(@Param("token") token: string, @Body() body: Record<string, any>) {
    const result = await this.workspaceProjects.registerFromInvitation(token, body);
    // Scheduled here rather than inside LegacyService, whose ~25 unit specs construct it positionally.
    await this.welcomeEmail.schedule(result.userId);
    return result;
  }

  @Get("/api/projects")
  listProjects(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.listProjects(req.userId);
  }

  @Post("/api/projects")
  createProject(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.workspaceProjects.createProject(req.userId, body);
  }

  // Declared above `/api/projects/:id` on purpose — Nest matches in declaration order, so the
  // parameterised route would otherwise capture "overview" as a project id and 404.
  @Get("/api/projects/overview")
  projectsOverview(@Req() req: AuthenticatedRequest) {
    return this.workspaceProjects.projectsOverview(req.userId);
  }

  // Readable app URL segments -> uuids (see LegacyService.resolveRoute).
  @Get("/api/route-resolve")
  resolveRoute(@Req() req: AuthenticatedRequest, @Query() query: Record<string, any>) {
    return this.workspaceProjects.resolveRoute(req.userId, query);
  }

  @Get("/api/projects/:id")
  getProject(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.getProjectForUser(req.userId, id);
  }

  @Patch("/api/projects/:id")
  updateProject(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: Record<string, any>) {
    return this.workspaceProjects.updateProjectForUser(req.userId, id, body);
  }

  @Delete("/api/projects/:id")
  deleteProject(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.deleteProjectForUser(req.userId, id);
  }

  @Get("/api/projects/:id/members")
  projectMembers(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workspaceProjects.projectMembers(req.userId, id);
  }

  @Post("/api/projects/:id/members")
  addProjectMember(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: Record<string, any>) {
    return this.workspaceProjects.addProjectMember(req.userId, id, body);
  }

  @Delete("/api/projects/:id/members/:userId")
  removeProjectMember(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Param("userId") userId: string) {
    return this.workspaceProjects.removeProjectMember(req.userId, id, userId);
  }


  @Get("/api/projects/:id/apikeys")
  apiKeys(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.legacy.listApiKeys(req.userId, id);
  }

  @Post("/api/projects/:id/apikeys")
  createApiKey(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: Record<string, any>) {
    return this.legacy.createApiKey(req.userId, id, body);
  }

  @Delete("/api/projects/:id/apikeys/:keyId")
  revokeApiKey(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Param("keyId") keyId: string) {
    return this.legacy.revokeApiKey(req.userId, id, keyId);
  }


}
