import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res
} from "@nestjs/common";
import type { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { renderPdfLocally, type PdfRenderOptions } from "../common/playwright-rpc.util";
import { PerformanceTestsService } from "../performance-tests/performance-tests.service";

function assertInternalRunnerToken(req: Request): void {
  const expected = (process.env.INTERNAL_RUNNER_TOKEN ?? "").trim();
  if (!expected) return;
  const rawHeader = req.headers["x-internal-runner-token"];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] ?? "" : rawHeader ?? "";
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    throw new ForbiddenException({ error: "Invalid internal runner token." });
  }
}

@Controller("/internal")
export class InternalPlaywrightController {
  constructor(private readonly performanceTests: PerformanceTestsService) {}

  @Get("/health")
  health() {
    return { status: "ok", role: "playwright" };
  }

  @Post("/render-pdf")
  async renderPdf(@Req() req: Request, @Res() res: Response, @Body() body: PdfRenderOptions) {
    assertInternalRunnerToken(req);
    if (!body || typeof body.html !== "string" || typeof body.footerTemplate !== "string") {
      throw new BadRequestException({ error: "html and footerTemplate are required." });
    }
    const pdf = await renderPdfLocally({
      html: body.html,
      footerTemplate: body.footerTemplate,
      margin: body.margin,
      landscape: Boolean(body.landscape),
      preferCSSPageSize: Boolean(body.preferCSSPageSize)
    });
    res.setHeader("Content-Type", "application/pdf");
    return res.send(pdf);
  }

  @Post("/k6-recorder/start")
  startRecorder(
    @Req() req: Request,
    @Body() body: { projectId?: string; startUrl?: string }
  ) {
    assertInternalRunnerToken(req);
    if (!body?.projectId || !body?.startUrl) {
      throw new BadRequestException({ error: "projectId and startUrl are required." });
    }
    return this.performanceTests.startRecorderSessionInternal(body.projectId, body.startUrl);
  }

  @Get("/k6-recorder/:sessionId")
  getRecorder(
    @Req() req: Request,
    @Param("sessionId") sessionId: string,
    @Query("projectId") projectId: string
  ) {
    assertInternalRunnerToken(req);
    return this.performanceTests.getRecorderSessionInternal(projectId, sessionId);
  }

  @Get("/k6-recorder/:sessionId/frame")
  async getRecorderFrame(
    @Req() req: Request,
    @Res() res: Response,
    @Param("sessionId") sessionId: string,
    @Query("projectId") projectId: string
  ) {
    assertInternalRunnerToken(req);
    const frame = await this.performanceTests.getRecorderFrameInternal(projectId, sessionId);
    res.setHeader("Content-Type", "image/jpeg");
    return res.send(frame);
  }

  @Post("/k6-recorder/:sessionId/action")
  performRecorderAction(
    @Req() req: Request,
    @Param("sessionId") sessionId: string,
    @Body() body: { projectId: string; action: Record<string, unknown> }
  ) {
    assertInternalRunnerToken(req);
    return this.performanceTests.performRecorderActionInternal(body.projectId, sessionId, body.action as any);
  }

  @Post("/k6-recorder/:sessionId/stop")
  stopRecorder(
    @Req() req: Request,
    @Param("sessionId") sessionId: string,
    @Body() body: { projectId: string }
  ) {
    assertInternalRunnerToken(req);
    return this.performanceTests.stopRecorderSessionInternal(body.projectId, sessionId);
  }
}
