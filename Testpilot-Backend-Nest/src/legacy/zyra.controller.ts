import { Body, Controller, Delete, Get, MessageEvent, Param, Patch, Post, Query, Req, Sse } from "@nestjs/common";
import { filter, interval, map, merge, Observable, of } from "rxjs";
import { AuthenticatedRequest } from "../common/request.types";
import { LegacyService } from "./legacy.service";
import { ZyraProgressService } from "./zyra-progress.service";

@Controller()
export class ZyraController {
  constructor(
    private readonly legacy: LegacyService,
    private readonly zyraProgress: ZyraProgressService
  ) {}

  private zyraProgressStreamingEnabled(): boolean {
    return process.env.ZYRA_PROGRESS_STREAMING_ENABLED !== "false";
  }

  @Post("/api/projects/:projectId/ai/generate-testcases")
  generateAi(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.legacy.aiGenerate(projectId, req.userId, body);
  }

  // REMOVED: POST /api/projects/:projectId/ai/review-script
  //
  // It was a stub that took no caller, resolved no project, called no model, and answered every
  // request — including an unauthenticated one, and one carrying a script that cannot parse — with
  // { status: "passed", categories: [], validatedSteps: [] }. An "AI review" that always reports a
  // pass is worse than none: it is a green tick with nothing behind it.
  //
  // Deleted rather than implemented, for the same reason the import stubs were (§3 bug 15): nothing
  // in Testpilot-Frontend calls it, so there is no feature to keep working — only a route that lied.
  // Reinstate it alongside a real implementation, not before.

  @Get("/api/projects/:projectId/ai/generation-history")
  aiHistory(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.legacy.aiHistory(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/ai/generation-history/:requestId/save")
  aiSave(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("requestId") requestId: string,
    @Body() body: Record<string, any>
  ) {
    return this.legacy.aiSave(projectId, req.userId, requestId, body);
  }

  @Get("/api/projects/:projectId/agents/asistenqa")
  zyraAgent(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.legacy.zyraAgent(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/agents/asistenqa/test")
  testZyraConnection(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.legacy.testZyraAiConnection(projectId, req.userId);
  }

  @Patch("/api/projects/:projectId/agents/asistenqa/settings")
  updateZyraSettings(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.legacy.updateZyraSettings(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/agents/asistenqa/chat/sessions")
  zyraChatSessions(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.legacy.zyraChatSessions(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/chat/sessions")
  createZyraChatSession(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.legacy.createZyraChatSession(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId")
  zyraChatSession(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("sessionId") sessionId: string) {
    return this.legacy.zyraChatSession(projectId, req.userId, sessionId);
  }

  @Patch("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId")
  renameZyraChatSession(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string,
    @Body() body: Record<string, any>
  ) {
    return this.legacy.renameZyraChatSession(projectId, req.userId, sessionId, body);
  }

  @Delete("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId")
  deleteZyraChatSession(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("sessionId") sessionId: string) {
    return this.legacy.deleteZyraChatSession(projectId, req.userId, sessionId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/messages")
  async sendZyraChatMessage(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string,
    @Body() body: Record<string, any>
  ) {
    // turnId is a caller-supplied, purely optional, opaque correlation id — it exists only to let
    // an ALREADY-open GET .../turns/:turnId/events stream narrate this same request while it runs.
    // It changes nothing about what this route does or returns: a caller that omits it (every
    // existing caller, every API-token/MCP integration) gets exactly today's behavior, byte for
    // byte, because `onStage` below is then simply undefined and sendZyraChatMessage never calls it.
    const rawTurnId = body?.turnId;
    const turnId = this.zyraProgressStreamingEnabled() && typeof rawTurnId === "string" && rawTurnId.length > 0 && rawTurnId.length <= 100
      ? rawTurnId
      : undefined;
    // `background: true` (sent by the Zyra chat page) returns as soon as the user's message is
    // recorded and runs the turn detached — see LegacyService.startZyraChatMessage for why a request
    // held open for minutes fails behind Cloudflare. Opt-in, so every other caller is unchanged.
    // Wired exactly like the continue route below: completion reaches SSE through onSettled.
    if (body?.background === true) {
      const onStage = turnId ? this.zyraProgress.stageEmitter(turnId, { projectId, sessionId, userId: req.userId || "" }) : undefined;
      const onSettled = turnId
        ? (result: { ok: true; payload: unknown } | { ok: false; message: string }) =>
            result.ok ? this.zyraProgress.complete(turnId, result.payload) : this.zyraProgress.completeWithError(turnId, result.message)
        : undefined;
      try {
        return await this.legacy.startZyraChatMessage(projectId, req.userId, sessionId, body, onStage, onSettled);
      } catch (err) {
        // A synchronous rejection (validation, 409, 404) never reaches onSettled — close the stream here.
        if (turnId) this.zyraProgress.completeWithError(turnId, "This turn did not complete.");
        throw err;
      }
    }
    if (!turnId) {
      return this.legacy.sendZyraChatMessage(projectId, req.userId, sessionId, body);
    }
    const owner = { projectId, sessionId, userId: req.userId || "" };
    const onStage = this.zyraProgress.stageEmitter(turnId, owner);
    try {
      const result = await this.legacy.sendZyraChatMessage(projectId, req.userId, sessionId, body, onStage);
      this.zyraProgress.complete(turnId, result);
      return result;
    } catch (err) {
      // Deliberately generic — the real error detail still reaches the client via this same
      // request's own (unmodified) HTTP error response; the progress channel only needs to tell an
      // open SSE stream to stop waiting, never to explain why.
      this.zyraProgress.completeWithError(turnId, "This turn did not complete.");
      throw err;
    }
  }

  // Read-only, best-effort progress narration for one turn of the route above — see
  // zyra-progress.service.ts's file header for the full design and the guarantees this route
  // cannot violate (it can only ever narrate the POST above, never affect it). Same
  // project/session ownership check as every other Zyra route (zyraChatSession already does both
  // requireProjectAccess and "this session belongs to this project" in one call) — a turnId is an
  // unguessable v4 UUID, but that is not the same as authorized, so this still runs before ever
  // touching the in-memory turn registry.
  @Sse("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/turns/:turnId/events")
  async zyraTurnEvents(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string,
    @Param("turnId") turnId: string
  ): Promise<Observable<MessageEvent>> {
    await this.legacy.zyraChatSession(projectId, req.userId, sessionId);
    if (!this.zyraProgressStreamingEnabled()) {
      return of<MessageEvent>({ data: { kind: "unknown" } });
    }
    const owner = { projectId, sessionId, userId: req.userId || "" };
    const subject = this.zyraProgress.subscribe(turnId, owner);
    if (!subject) {
      return of<MessageEvent>({ data: { kind: "unknown" } });
    }
    return subject.pipe(map((event) => ({ data: event })));
  }

  /*
   * Live events of this session's background plan batches: each test case as the model finishes it
   * ({kind: "draft", piece, row}), each part as it is posted for review ({kind: "posted", piece}), and
   * the end of each batch ({kind: "batch"}). Best-effort and in-process, like the turn stream above —
   * the page keeps polling the session, which stays the source of truth (an instance that is not the
   * one running the plan simply has nothing to say). Same access check and kill switch as above.
   */
  @Sse("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/plan/events")
  async zyraPlanEvents(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string
  ): Promise<Observable<MessageEvent>> {
    await this.legacy.zyraChatSession(projectId, req.userId, sessionId);
    if (!this.zyraProgressStreamingEnabled()) {
      return of<MessageEvent>({ data: { kind: "unknown" } });
    }
    const events = this.legacy.zyraPlanEvents.pipe(
      filter((entry) => entry.projectId === projectId && entry.sessionId === sessionId),
      map((entry) => ({ data: entry.event }) as MessageEvent)
    );
    // A batch can go a minute or two between events; a heartbeat keeps proxies (Cloudflare drops an
    // idle connection after 100 s) from closing the stream in between.
    const heartbeat = interval(25_000).pipe(map(() => ({ data: { kind: "ping" } }) as MessageEvent));
    return merge(events, heartbeat);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/messages/:messageId/continue")
  async continueZyraChatMessage(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string,
    @Param("messageId") messageId: string,
    @Body() body: Record<string, any>
  ) {
    // Same optional, purely-additive turnId contract as sendZyraChatMessage above — a caller that
    // omits it gets exactly today's fire-and-forget behavior with no progress narration. The one
    // difference from sendZyraChatMessage: this route no longer awaits the underlying work before
    // responding (see continueZyraChatMessage's own doc comment for why), so complete()/
    // completeWithError() can't be called here after an await — they're wired in as onSettled and
    // fired from inside the background resume itself once it actually finishes.
    const rawTurnId = body?.turnId;
    const turnId = this.zyraProgressStreamingEnabled() && typeof rawTurnId === "string" && rawTurnId.length > 0 && rawTurnId.length <= 100
      ? rawTurnId
      : undefined;
    const onStage = turnId ? this.zyraProgress.stageEmitter(turnId, { projectId, sessionId, userId: req.userId || "" }) : undefined;
    const onSettled = turnId
      ? (result: { ok: true; payload: unknown } | { ok: false; message: string }) =>
          result.ok ? this.zyraProgress.complete(turnId, result.payload) : this.zyraProgress.completeWithError(turnId, result.message)
      : undefined;
    return this.legacy.continueZyraChatMessage(projectId, req.userId, sessionId, messageId, onStage, onSettled, Boolean(body?.narrow));
  }

  @Post("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/stop-plan")
  stopZyraChatPlan(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string
  ) {
    return this.legacy.stopZyraChatPlan(projectId, req.userId, sessionId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/chat/sessions/:sessionId/resume-plan")
  resumeZyraChatPlan(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("sessionId") sessionId: string
  ) {
    return this.legacy.resumeZyraChatPlan(projectId, req.userId, sessionId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/tasks")
  createZyraTask(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.legacy.aiGenerate(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/agents/asistenqa/tasks/:taskId")
  getZyraTask(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("taskId") taskId: string) {
    return this.legacy.zyraTask(projectId, req.userId, taskId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/feedback")
  feedbackZyraTask(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("taskId") taskId: string,
    @Body() body: Record<string, any>
  ) {
    return this.legacy.zyraFeedback(projectId, req.userId, taskId, body);
  }

  @Delete("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/drafts/:draftIndex")
  deleteZyraDraft(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("taskId") taskId: string,
    @Param("draftIndex") draftIndex: string
  ) {
    return this.legacy.zyraDeleteDraft(projectId, req.userId, taskId, Number(draftIndex));
  }

  @Patch("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/drafts/:draftIndex")
  editZyraDraft(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("taskId") taskId: string,
    @Param("draftIndex") draftIndex: string,
    @Body() body: Record<string, any>
  ) {
    return this.legacy.zyraEditDraft(projectId, req.userId, taskId, Number(draftIndex), body);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/close")
  closeZyraTask(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("taskId") taskId: string) {
    return this.legacy.zyraCloseTask(projectId, req.userId, taskId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/save")
  saveZyraTask(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("taskId") taskId: string, @Body() body: Record<string, any>) {
    return this.legacy.zyraSave(projectId, req.userId, taskId, body);
  }

  @Get("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/ticket-comments")
  zyraTaskTicketComments(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("taskId") taskId: string) {
    return this.legacy.zyraTaskTicketComments(projectId, req.userId, taskId);
  }

  @Post("/api/projects/:projectId/agents/asistenqa/tasks/:taskId/ticket-comments/:commentId/retry")
  retryZyraTicketComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("taskId") taskId: string,
    @Param("commentId") commentId: string
  ) {
    return this.legacy.zyraRetryTicketComment(projectId, req.userId, taskId, commentId);
  }


}
