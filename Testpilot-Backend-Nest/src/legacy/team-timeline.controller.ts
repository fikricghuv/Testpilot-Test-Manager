import { Controller, Get, Query, Req } from "@nestjs/common";
import { AuthenticatedRequest } from "../common/request.types";
import { TeamTimelineService } from "./team-timeline.service";

@Controller()
export class TeamTimelineController {
  constructor(private readonly teamTimeline: TeamTimelineService) {}

  @Get("/api/team-timeline")
  getTimeline(
    @Req() req: AuthenticatedRequest,
    @Query("days") days?: string,
    @Query("period") period?: string
  ) {
    return this.teamTimeline.getTeamTimeline(req.userId, {
      days: days ? Number(days) : undefined,
      period
    });
  }
}
