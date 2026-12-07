import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { sendStoredFile } from "../common/file-delivery";
import { AuthenticatedRequest } from "../common/request.types";
import { KnowledgeService } from "./knowledge.service";
import { LegacyService } from "./legacy.service";

@Controller()
export class KnowledgeController {
  constructor(
    private readonly knowledgeSvc: KnowledgeService,
    private readonly legacy: LegacyService
  ) {}

  // ─── Knowledge Base v2 (folders / documents / files) ────────────────────────
  // NOTE: these routes must stay ABOVE the legacy /knowledge-base/:itemId routes
  // below, since literal segments like "folders"/"search" would otherwise be
  // captured by that older single-param route.

  @Post("/api/projects/:projectId/knowledge-base/folders")
  createKnowledgeFolder(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.knowledgeSvc.createKnowledgeFolder(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/knowledge-base/folders/tree")
  getKnowledgeFolderTree(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.knowledgeSvc.getKnowledgeFolderTree(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/knowledge-base/summary")
  getKnowledgeBaseSummary(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.knowledgeSvc.knowledgeBaseSummary(projectId, req.userId);
  }

  @Get("/api/projects/:projectId/knowledge-base/folders/:folderId/export")
  async exportKnowledgeFolder(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("folderId") folderId: string
  ) {
    const { buffer, filename } = await this.knowledgeSvc.exportKnowledgeFolder(projectId, req.userId, folderId);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);
    res.send(buffer);
  }

  @Get("/api/projects/:projectId/knowledge-base/folders/:folderId")
  getKnowledgeFolder(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("folderId") folderId: string) {
    return this.knowledgeSvc.getKnowledgeFolder(projectId, req.userId, folderId);
  }

  @Get("/api/projects/:projectId/knowledge-base/folders/:folderId/items")
  listKnowledgeFolderItems(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("folderId") folderId: string,
    @Query() query: Record<string, any>
  ) {
    return this.knowledgeSvc.listKnowledgeFolderItems(projectId, req.userId, folderId, query);
  }

  @Patch("/api/projects/:projectId/knowledge-base/folders/:folderId/move")
  moveKnowledgeFolder(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("folderId") folderId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.moveKnowledgeFolder(projectId, req.userId, folderId, body);
  }

  @Patch("/api/projects/:projectId/knowledge-base/folders/:folderId/restore")
  restoreKnowledgeFolder(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("folderId") folderId: string) {
    return this.knowledgeSvc.restoreKnowledgeFolder(projectId, req.userId, folderId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/folders/:folderId")
  updateKnowledgeFolder(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("folderId") folderId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateKnowledgeFolder(projectId, req.userId, folderId, body);
  }

  @Delete("/api/projects/:projectId/knowledge-base/folders/:folderId")
  deleteKnowledgeFolder(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("folderId") folderId: string) {
    return this.knowledgeSvc.deleteKnowledgeFolder(projectId, req.userId, folderId);
  }

  @Get("/api/projects/:projectId/knowledge-base/search")
  searchKnowledgeBase(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.knowledgeSvc.searchKnowledgeBase(projectId, req.userId, query);
  }

  @Get("/api/projects/:projectId/knowledge-base/trash")
  listKnowledgeTrash(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.knowledgeSvc.listKnowledgeTrash(projectId, req.userId);
  }

  @Delete("/api/projects/:projectId/knowledge-base/folders/:folderId/permanent")
  permanentDeleteKnowledgeFolder(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("folderId") folderId: string) {
    return this.knowledgeSvc.permanentDeleteKnowledgeFolder(projectId, req.userId, folderId);
  }

  @Delete("/api/projects/:projectId/knowledge-base/documents/:documentId/permanent")
  permanentDeleteKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.permanentDeleteKnowledgeDocument(projectId, req.userId, documentId);
  }

  @Delete("/api/projects/:projectId/knowledge-base/files/:fileId/permanent")
  permanentDeleteKnowledgeFile(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("fileId") fileId: string) {
    return this.knowledgeSvc.permanentDeleteKnowledgeFile(projectId, req.userId, fileId);
  }

  @Get("/api/projects/:projectId/knowledge-base/documents")
  listKnowledgeDocuments(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.knowledgeSvc.listKnowledgeDocuments(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/knowledge-base/documents")
  createKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.knowledgeSvc.createKnowledgeDocument(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/knowledge-base/documents/:documentId/versions")
  listKnowledgeDocumentVersions(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.listKnowledgeDocumentVersions(projectId, req.userId, documentId);
  }

  @Post("/api/projects/:projectId/knowledge-base/documents/:documentId/restore-version")
  restoreKnowledgeDocumentVersion(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.restoreKnowledgeDocumentVersion(projectId, req.userId, documentId, body);
  }

  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId/approve-ai-memory")
  approveAiMemory(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.approveAiMemory(projectId, req.userId, documentId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId/reject-ai-memory")
  rejectAiMemory(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.rejectAiMemory(projectId, req.userId, documentId);
  }

  // ── Document comments ──
  // Must stay above the bare /documents/:documentId route below, same ordering constraint noted
  // at the top of this Knowledge Base block.

  @Get("/api/projects/:projectId/knowledge-base/documents/:documentId/comments")
  listKnowledgeDocumentComments(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.listKnowledgeDocumentComments(projectId, req.userId, documentId);
  }

  @Post("/api/projects/:projectId/knowledge-base/documents/:documentId/comments")
  createKnowledgeDocumentComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.createKnowledgeDocumentComment(projectId, req.userId, documentId, body);
  }

  @Patch("/api/projects/:projectId/knowledge-base/comments/:commentId")
  updateKnowledgeDocumentComment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("commentId") commentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateKnowledgeDocumentComment(projectId, req.userId, commentId, body);
  }

  @Delete("/api/projects/:projectId/knowledge-base/comments/:commentId")
  deleteKnowledgeDocumentComment(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("commentId") commentId: string) {
    return this.knowledgeSvc.deleteKnowledgeDocumentComment(projectId, req.userId, commentId);
  }

  @Get("/api/projects/:projectId/knowledge-base/documents/:documentId")
  getKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.getKnowledgeDocument(projectId, req.userId, documentId);
  }

  @Get("/api/projects/:projectId/knowledge-base/documents/:documentId/history")
  getKnowledgeDocumentHistory(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Query() query: Record<string, any>
  ) {
    return this.knowledgeSvc.getKnowledgeDocumentHistory(projectId, req.userId, documentId, query);
  }

  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId/move")
  moveKnowledgeDocument(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.moveKnowledgeDocument(projectId, req.userId, documentId, body);
  }

  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId/restore")
  restoreKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.restoreKnowledgeDocument(projectId, req.userId, documentId);
  }

  @Post("/api/projects/:projectId/knowledge-base/documents/:documentId/duplicate")
  duplicateKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.duplicateKnowledgeDocument(projectId, req.userId, documentId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId")
  updateKnowledgeDocument(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateKnowledgeDocument(projectId, req.userId, documentId, body);
  }

  // Zyra AI Memory's only write path for people: correct or remove one entry (owner/manager only).
  @Patch("/api/projects/:projectId/knowledge-base/documents/:documentId/memory-entries/:entryId")
  updateZyraMemoryEntry(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Param("entryId") entryId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateZyraMemoryEntry(projectId, req.userId, documentId, entryId, body);
  }

  @Delete("/api/projects/:projectId/knowledge-base/documents/:documentId/memory-entries/:entryId")
  deleteZyraMemoryEntry(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("documentId") documentId: string,
    @Param("entryId") entryId: string
  ) {
    return this.knowledgeSvc.deleteZyraMemoryEntry(projectId, req.userId, documentId, entryId);
  }

  @Delete("/api/projects/:projectId/knowledge-base/documents/:documentId")
  deleteKnowledgeDocument(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.knowledgeSvc.deleteKnowledgeDocument(projectId, req.userId, documentId);
  }

  @Post("/api/projects/:projectId/knowledge-base/files/upload")
  @UseInterceptors(FilesInterceptor("files", 10, { limits: { fileSize: LegacyService.KB_MAX_UPLOAD_SIZE } }))
  uploadKnowledgeFiles(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>,
    @UploadedFiles() files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    return this.knowledgeSvc.uploadKnowledgeFiles(projectId, req.userId, body.folderId, files);
  }

  @Get("/api/projects/:projectId/knowledge-base/files/:fileId/download")
  async downloadKnowledgeFile(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("fileId") fileId: string
  ) {
    const access = await this.knowledgeSvc.getKnowledgeFileAccess(projectId, req.userId, fileId, false);
    return sendStoredFile(res, access);
  }

  @Get("/api/projects/:projectId/knowledge-base/files/:fileId/preview")
  async previewKnowledgeFile(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("fileId") fileId: string
  ) {
    const access = await this.knowledgeSvc.getKnowledgeFileAccess(projectId, req.userId, fileId, true);
    return sendStoredFile(res, access);
  }

  @Get("/api/projects/:projectId/knowledge-base/files/:fileId")
  getKnowledgeFile(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("fileId") fileId: string) {
    return this.knowledgeSvc.getKnowledgeFile(projectId, req.userId, fileId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/files/:fileId/move")
  moveKnowledgeFile(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("fileId") fileId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.moveKnowledgeFile(projectId, req.userId, fileId, body);
  }

  @Patch("/api/projects/:projectId/knowledge-base/files/:fileId/restore")
  restoreKnowledgeFile(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("fileId") fileId: string) {
    return this.knowledgeSvc.restoreKnowledgeFile(projectId, req.userId, fileId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/files/:fileId")
  updateKnowledgeFile(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("fileId") fileId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateKnowledgeFile(projectId, req.userId, fileId, body);
  }

  @Delete("/api/projects/:projectId/knowledge-base/files/:fileId")
  deleteKnowledgeFile(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("fileId") fileId: string) {
    return this.knowledgeSvc.deleteKnowledgeFile(projectId, req.userId, fileId);
  }

  // ─── Knowledge Base v1 (legacy flat notes/files — superseded by v2 above) ────

  @Get("/api/projects/:projectId/knowledge-base")
  knowledge(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Query() query: Record<string, any>) {
    return this.knowledgeSvc.listKnowledge(projectId, req.userId, query);
  }

  @Post("/api/projects/:projectId/knowledge-base")
  createKnowledge(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Body() body: Record<string, any>) {
    return this.knowledgeSvc.createKnowledge(projectId, req.userId, body);
  }

  @Post("/api/projects/:projectId/knowledge-base/upload")
  async uploadKnowledge(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    await this.legacy.requireProjectAccess(req.userId, projectId);
    return { error: "File uploads are not enabled in this endpoint yet" };
  }

  @Get("/api/projects/:projectId/knowledge-base/:itemId")
  getKnowledge(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("itemId") itemId: string) {
    return this.knowledgeSvc.getKnowledge(projectId, req.userId, itemId);
  }

  @Patch("/api/projects/:projectId/knowledge-base/:itemId")
  updateKnowledge(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("itemId") itemId: string,
    @Body() body: Record<string, any>
  ) {
    return this.knowledgeSvc.updateKnowledge(projectId, req.userId, itemId, body);
  }

  @Delete("/api/projects/:projectId/knowledge-base/:itemId")
  deleteKnowledge(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("itemId") itemId: string) {
    return this.knowledgeSvc.deleteKnowledge(projectId, req.userId, itemId);
  }

  @Get("/api/projects/:projectId/knowledge-base/:itemId/file")
  knowledgeFile(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string, @Param("itemId") itemId: string) {
    return this.knowledgeSvc.knowledgeItemFile(projectId, req.userId, itemId);
  }
}
