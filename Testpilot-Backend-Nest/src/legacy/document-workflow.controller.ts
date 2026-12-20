import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { AuthenticatedRequest } from "../common/request.types";
import { DocumentWorkflowService } from "./document-workflow.service";

@Controller()
export class DocumentWorkflowController {
  constructor(private readonly documentWorkflow: DocumentWorkflowService) {}

  @Get("/api/projects/:projectId/document-checklist")
  listDocumentChecklist(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.documentWorkflow.listDocumentChecklist(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/document-checklist")
  createDocumentChecklistItem(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.createDocumentChecklistItem(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/document-checklist/templates")
  getDocumentChecklistTemplates(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.documentWorkflow.getDocumentChecklistTemplates(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/document-checklist/seed-defaults")
  seedDefaultDocumentChecklist(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any> = {}
  ) {
    return this.documentWorkflow.seedDefaultDocumentChecklist(
      projectId,
      req.userId,
      body?.scope,
      Array.isArray(body?.selectedDocNames) ? body.selectedDocNames : undefined
    );
  }

  @Post("/api/projects/:projectId/document-checklist/bulk-delete")
  bulkDeleteDocumentChecklistItems(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any> = {}
  ) {
    return this.documentWorkflow.bulkDeleteDocumentChecklistItems(projectId, req.userId, body?.itemIds);
  }

  @Patch("/api/projects/:projectId/document-checklist/:itemId")
  updateDocumentChecklistItem(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("itemId") itemId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.updateDocumentChecklistItem(projectId, itemId, req.userId, body);
  }

  @Delete("/api/projects/:projectId/document-checklist/:itemId")
  deleteDocumentChecklistItem(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("itemId") itemId: string
  ) {
    return this.documentWorkflow.deleteDocumentChecklistItem(projectId, itemId, req.userId);
  }

  @Get("/api/projects/:projectId/release-readiness")
  getReleaseReadiness(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.documentWorkflow.getReleaseReadiness(projectId, req.userId);
  }

  @Put("/api/projects/:projectId/release-readiness")
  saveReleaseReadiness(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.saveReleaseReadiness(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/qa-assessment")
  getQaAssessment(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.documentWorkflow.getQaAssessment(projectId, req.userId);
  }

  @Put("/api/projects/:projectId/qa-assessment")
  saveQaAssessment(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.saveQaAssessment(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/qa-assessment/export/pdf")
  async exportQaAssessmentPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string
  ) {
    const file = await this.documentWorkflow.exportQaAssessmentPdf(projectId, req.userId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/projects/:projectId/release-readiness/export/pdf")
  async exportReleaseReadinessPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string
  ) {
    const file = await this.documentWorkflow.exportReleaseReadinessPdf(projectId, req.userId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/projects/:projectId/document-checklist/export/pdf")
  async exportDocumentChecklistPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string
  ) {
    const file = await this.documentWorkflow.exportDocumentChecklistPdf(projectId, req.userId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/projects/:projectId/plans/:planId/export/pdf")
  async exportQaTestPlanPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Param("planId") planId: string
  ) {
    const file = await this.documentWorkflow.exportQaTestPlanPdf(projectId, planId, req.userId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/workspace/signatures/pending")
  listMyPendingSignatures(@Req() req: AuthenticatedRequest) {
    return this.documentWorkflow.listMyPendingSignatures(req.userId);
  }

  @Get("/api/projects/:projectId/signatures/:docType/:docId")
  getDocumentSignatureWorkflow(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("docType") docType: string,
    @Param("docId") docId: string
  ) {
    return this.documentWorkflow.getDocumentSignatureWorkflow(req.userId, projectId, docType, docId);
  }

  @Post("/api/projects/:projectId/signatures/:docType/:docId/request")
  requestDocumentSignature(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("docType") docType: string,
    @Param("docId") docId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.requestDocumentSignature(req.userId, projectId, docType, docId, body);
  }

  @Post("/api/projects/:projectId/signatures/:docType/:docId/sign")
  signDocumentStep(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("docType") docType: string,
    @Param("docId") docId: string
  ) {
    return this.documentWorkflow.signDocumentStep(req.userId, projectId, docType, docId);
  }

  @Post("/api/projects/:projectId/signatures/:docType/:docId/reject")
  rejectDocumentStep(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Param("docType") docType: string,
    @Param("docId") docId: string,
    @Body() body: Record<string, any>
  ) {
    return this.documentWorkflow.rejectDocumentStep(req.userId, projectId, docType, docId, body);
  }
}
