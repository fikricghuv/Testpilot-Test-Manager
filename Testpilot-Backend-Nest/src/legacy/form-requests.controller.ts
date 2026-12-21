import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { AuthenticatedRequest } from "../common/request.types";
import { FormRequestsService, type MulterPdfFile } from "./form-requests.service";

@Controller()
export class FormRequestsController {
  constructor(private readonly formRequests: FormRequestsService) {}

  @Get("/api/form-requests")
  listGlobal(
    @Req() req: AuthenticatedRequest,
    @Query("period") period?: string,
    @Query("type") type?: string,
    @Query("picQa") picQa?: string,
    @Query("search") search?: string
  ) {
    return this.formRequests.listGlobalFormRequests(req.userId, { period, type, picQa, search });
  }

  @Get("/api/form-requests/export")
  async exportCsv(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Query("period") period?: string,
    @Query("type") type?: string,
    @Query("picQa") picQa?: string,
    @Query("search") search?: string
  ) {
    const file = await this.formRequests.exportGlobalCsv(req.userId, { period, type, picQa, search });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.content);
  }

  @Post("/api/form-requests")
  createGlobal(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.formRequests.createGlobalFormRequest(req.userId, body);
  }

  @Patch("/api/form-requests/:id")
  updateGlobal(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, any>
  ) {
    return this.formRequests.updateGlobalFormRequest(id, req.userId, body);
  }

  @Delete("/api/form-requests/:id")
  deleteGlobal(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Query("reason") reason?: string
  ) {
    return this.formRequests.deleteGlobalFormRequest(id, req.userId, reason);
  }

  @Get("/api/projects/:projectId/form-request")
  getProject(@Req() req: AuthenticatedRequest, @Param("projectId") projectId: string) {
    return this.formRequests.getProjectFormRequest(projectId, req.userId);
  }

  @Post("/api/projects/:projectId/form-request/parse-pdf")
  @UseInterceptors(FileInterceptor("file"))
  parsePdf(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @UploadedFile() file: MulterPdfFile
  ) {
    return this.formRequests.parsePdfMetadata(projectId, req.userId, file);
  }

  @Post("/api/projects/:projectId/form-request")
  @UseInterceptors(FileInterceptor("file"))
  saveProject(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>,
    @UploadedFile() file?: MulterPdfFile
  ) {
    return this.formRequests.saveProjectFormRequest(projectId, req.userId, body, file);
  }

  @Patch("/api/projects/:projectId/form-request/stamp")
  updateStamp(
    @Req() req: AuthenticatedRequest,
    @Param("projectId") projectId: string,
    @Body() body: Record<string, any>
  ) {
    return this.formRequests.updateStampCoordinates(projectId, req.userId, body);
  }

  @Get("/api/projects/:projectId/form-request/pdf")
  async getPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string,
    @Query("variant") variant?: string,
    @Query("download") download?: string
  ) {
    const chosen: "stamped" | "original" = variant === "original" ? "original" : "stamped";
    const file = await this.formRequests.getProjectFormRequestPdf(projectId, req.userId, chosen);
    const disposition = download === "1" ? "attachment" : "inline";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${disposition}; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }

  @Get("/api/projects/:projectId/qa-assessment/export/merged-pdf")
  async exportMergedPdf(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param("projectId") projectId: string
  ) {
    const file = await this.formRequests.exportMergedQaAssessmentPdf(projectId, req.userId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  }
}
