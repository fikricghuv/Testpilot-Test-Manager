import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from "@nestjs/common";
import { AuthenticatedRequest } from "../common/request.types";
import { LegacyService } from "./legacy.service";

@Controller()
export class AdminNotificationsController {
  constructor(private readonly legacy: LegacyService) {}

  @Get("/api/notifications")
  async notifications(@Req() req: AuthenticatedRequest) {
    return this.legacy.notificationsForUser(req.userId);
  }

  // Declared before the `:id/read` route below; the two never overlap (this one is a single fixed
  // segment, that one needs an id in the middle) but keeping the literal first reads unambiguously.
  @Post("/api/notifications/read-all")
  async readAllNotifications(@Req() req: AuthenticatedRequest) {
    return this.legacy.markAllNotificationsRead(req.userId);
  }

  @Post("/api/notifications/:id/read")
  async readNotification(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await this.legacy.markNotificationRead(req.userId, id);
    return { ok: true };
  }

  @Get("/api/admin/customers")
  customers(@Req() req: AuthenticatedRequest) {
    return this.legacy.adminCustomers(req.userId);
  }

  @Get("/api/admin/admins")
  admins(@Req() req: AuthenticatedRequest) {
    return this.legacy.adminList(req.userId);
  }

  @Get("/api/branding")
  branding() {
    return this.legacy.publicBranding();
  }

  @Get("/api/admin/branding")
  adminBranding(@Req() req: AuthenticatedRequest) {
    return this.legacy.adminBranding(req.userId);
  }

  @Patch("/api/admin/branding")
  updateAdminBranding(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.legacy.updateAdminBranding(req.userId, body);
  }

  @Post("/api/admin/admins")
  addAdmin(@Req() req: AuthenticatedRequest, @Body() body: Record<string, any>) {
    return this.legacy.addAdmin(req.userId, body);
  }

  @Delete("/api/admin/admins/:adminId")
  removeAdmin(@Req() req: AuthenticatedRequest, @Param("adminId") adminId: string) {
    return this.legacy.deleteAdmin(req.userId, adminId);
  }

}
