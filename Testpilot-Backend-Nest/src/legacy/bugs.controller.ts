import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { sendStoredFile } from "../common/file-delivery";
import { AuthenticatedRequest } from "../common/request.types";
import { BugsService } from "./bugs.service";
import { LegacyService } from "./legacy.service";

@Controller()
export class BugsController {
  constructor(private readonly bugs: BugsService) {}

  @Get("/api/projects/:projectId/bugs")
  listBugs(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.bugs.listBugsForUser(req.userId, projectId, query);
  }

  @Post("/api/projects/:projectId/bugs")
  createBug(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.bugs.createBug(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/bugs/export/pdf")
  async exportBugsPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Body() body: { bugIds?: string[]; includeDetails?: boolean; includeEvidence?: boolean; filterSummary?: string }
  ) {
    const file = await this.bugs.exportBugsPdf(req.userId, projectId, body || {});
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/bugs/:bugId")
  getBug(@Req() req: AuthenticatedRequest, @Param("bugId") bugId: string) {
    return this.bugs.getBugForUser(req.userId, bugId);
  }

  @Get("/api/projects/:projectId/bugs/:bugId")
  getProjectBug(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("bugId") bugId: string) {
    return this.bugs.getBugForUserByIdentifier(req.userId, projectId, bugId);
  }

  @Patch("/api/bugs/:bugId")
  updateBug(@Req() req: AuthenticatedRequest, @Param("bugId") bugId: string, @Body() body: Record<string, any>) {
    return this.bugs.updateBug(req.userId, bugId, body);
  }

  @Delete("/api/bugs/:bugId")
  deleteBug(@Req() req: AuthenticatedRequest, @Param("bugId") bugId: string) {
    return this.bugs.deleteBug(req.userId, bugId);
  }

  @Post("/api/bugs/:bugId/links")
  addBugLink(@Req() req: AuthenticatedRequest, @Param("bugId") bugId: string, @Body() body: Record<string, any>) {
    return this.bugs.addBugLink(req.userId, bugId, body);
  }

  @Delete("/api/bugs/:bugId/links/:linkId")
  removeBugLink(@Req() req: AuthenticatedRequest, @Param("bugId") bugId: string, @Param("linkId") linkId: string) {
    return this.bugs.removeBugLink(req.userId, bugId, linkId);
  }

  @Get("/api/projects/:projectId/bugs/:bugId/comments")
  listBugComments(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("bugId") bugId: string) {
    return this.bugs.listBugComments(projectId, req.userId, bugId);
  }

  @Post("/api/projects/:projectId/bugs/:bugId/comments")
  @UseInterceptors(FilesInterceptor("files", 10, { limits: { fileSize: LegacyService.KB_MAX_UPLOAD_SIZE } }))
  createBugComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("bugId") bugId: string,
    @Body() body: Record<string, any>,
    @UploadedFiles() files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.bugs.createBugComment(projectId, req.userId, bugId, body, files);
  }

  @Patch("/api/projects/:projectId/bugs/:bugId/comments/:commentId")
  @UseInterceptors(FilesInterceptor("files", 10, { limits: { fileSize: LegacyService.KB_MAX_UPLOAD_SIZE } }))
  updateBugComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("bugId") bugId: string,
    @Param("commentId") commentId: string,
    @Body() body: Record<string, any>,
    @UploadedFiles() files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.bugs.updateBugComment(projectId, req.userId, bugId, commentId, body, files);
  }

  @Delete("/api/projects/:projectId/bugs/:bugId/comments/:commentId")
  deleteBugComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("bugId") bugId: string,
    @Param("commentId") commentId: string
  ) {
    return this.bugs.deleteBugComment(projectId, req.userId, bugId, commentId);
  }

  @Post("/api/projects/:projectId/bugs/:bugId/attachments")
  @UseInterceptors(FilesInterceptor("files", 10, { limits: { fileSize: LegacyService.KB_MAX_UPLOAD_SIZE } }))
  uploadBugAttachments(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("bugId") bugId: string,
    @UploadedFiles() files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.bugs.uploadBugAttachments(projectId, req.userId, bugId, files);
  }

  @Get("/api/projects/:projectId/bugs/attachments/:attachmentId/download")
  async downloadBugAttachment(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("attachmentId") attachmentId: string
  ) {
    const access = await this.bugs.getBugAttachmentAccess(projectId, req.userId, attachmentId, false);
    return sendStoredFile(res, access);
  }

  @Delete("/api/bugs/attachments/:attachmentId")
  deleteBugAttachment(@Req() req: AuthenticatedRequest, @Param("attachmentId") attachmentId: string) {
    return this.bugs.deleteBugAttachment(attachmentId, req.userId);
  }
}
