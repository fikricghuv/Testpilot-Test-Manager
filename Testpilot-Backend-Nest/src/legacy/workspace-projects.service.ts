import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import type { PoolClient } from "pg";
import { EmailService } from "../auth/email.service";
import { PasswordService } from "../auth/password.service";
import { AppConfigService } from "../config/app-config.service";
import { DatabaseService } from "../database/database.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { RequestCacheService } from "../request-cache/request-cache.service";
import { ProjectOverviewCacheService } from "../cache/project-overview-cache.service";
import { assertSafeBaseUrl, safeFetch, UnsafeOutboundUrlError } from "../common/safe-fetch";
import { validatePersonName } from "../common/person-name.util";
import { isValidTimezone } from "./due-dates";
import { notificationLinks, notificationMessages } from "./notification-events";
import { insertOrganization, InvitationRow, isChatCapableModelId, isUuid, maskSecret, normalizeCountryCode, normalizeJsonArray, normalizeModelsListUrl, parseSettings, parseProjectSettingsInput, PROJECT_KEY_MAX_LENGTH, ProjectIcon, projectKey, ProjectOverviewFields, PROVIDER_CATALOG, providerDefinition, providerFallbackModels, providerWire, resolveProviderBaseUrl, sanitizeKey, toCamel, validateProjectFields, validateProjectIcon, validateProjectKey, validateWorkspaceName, ZYRA_AGENT_NAMES, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";
import { resolveProjectWorkflowStage, validateWorkflowStageInput } from "./project-workflow-stage";

@Injectable()
export class WorkspaceProjectsService {
  private readonly logger = new Logger(WorkspaceProjectsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly email: EmailService,
    private readonly password: PasswordService,
    private readonly config: AppConfigService,
    private readonly planLimits: PlanLimitsService,
    private readonly requestCache: RequestCacheService,
    private readonly projectOverviewCache: ProjectOverviewCacheService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  async createWorkspace(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const name = validateWorkspaceName(String(body.orgName || body.name || ""), "orgName");
    const res = await this.db.transaction(async (client) => {
      const organizationId = await insertOrganization(client, name, normalizeCountryCode(body.country));
      await client.query(
        "INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING",
        [organizationId, uid]
      );
      await client.query("UPDATE users SET active_organization_id = $1, updated_at = now() WHERE id = $2", [
        organizationId,
        uid
      ]);
      return organizationId;
    });
    return { organizationId: res };
  }

  async createOrgAndProject(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const orgName = String(body.orgName || "").trim();
    const name = String(body.projectName || body.name || "").trim();
    if (!orgName || !name) throw new BadRequestException({ error: "orgName and projectName are required" });
    validateWorkspaceName(orgName, "orgName");
    const key = projectKey(String(body.projectKey || name));
    return this.db.transaction(async (client) => {
      const organizationId = await insertOrganization(client, orgName, normalizeCountryCode(body.country));
      await client.query("INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')", [
        organizationId,
        uid
      ]);
      const project = await client.query<{ id: string }>(
        `INSERT INTO projects (organization_id, key, name, description)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [organizationId, key, name, body.projectDescription || body.description || ""]
      );
      await client.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')", [
        project.rows[0].id,
        uid
      ]);
      // The same seeding createProject does. Without it the workspace's FIRST project — the one
      // every new signup lands in — has no knowledge_folders root, and the whole Knowledge Base is
      // unusable there: the folder tree 404s ("root folder not found") and createKnowledgeFolder
      // falls back to parent_folder_id = NULL, quietly making a second orphan root.
      await this.seedKnowledgeBaseDefaults(client, organizationId, project.rows[0].id);
      await client.query("UPDATE users SET default_project_id = $1, updated_at = now() WHERE id = $2", [project.rows[0].id, uid]);
      return { organizationId, projectId: project.rows[0].id, projectKey: key };
    });
  }

  async workspace(userId: string | null | undefined) {
    const uid = this.requireUser(userId);

    const active = await this.db.query(
      `SELECT o.id, o.name, o.slug, o.plan, o.country, o.timezone, o.settings, om.role, o.created_at
       FROM users u
       JOIN organizations o ON o.id = u.active_organization_id
       JOIN organization_members om ON om.organization_id = o.id AND om.user_id = u.id
       WHERE u.id = $1`,
      [uid]
    );
    if (active.rows[0]) return toCamel(active.rows[0]);

    // active_organization_id is unset or stale (e.g. user was removed from
    // that org) — fall back to the earliest membership and self-heal.
    const res = await this.db.query(
      `SELECT o.id, o.name, o.slug, o.plan, o.country, o.timezone, o.settings, om.role, o.created_at
       FROM organizations o
       JOIN organization_members om ON om.organization_id = o.id
       WHERE om.user_id = $1
       ORDER BY o.created_at ASC LIMIT 1`,
      [uid]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Workspace not found" });
    try {
      await this.db.query("UPDATE users SET active_organization_id = $1, updated_at = now() WHERE id = $2", [
        res.rows[0].id,
        uid
      ]);
    } catch {
      // Non-fatal: still return the resolved workspace even if the self-heal write fails.
    }
    return toCamel(res.rows[0]);
  }

  async listWorkspaces(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const res = await this.db.query(
      `SELECT o.id, o.name, o.slug, o.plan, om.role, (o.id = u.active_organization_id) AS is_active
       FROM organizations o
       JOIN organization_members om ON om.organization_id = o.id
       JOIN users u ON u.id = om.user_id
       WHERE om.user_id = $1
       ORDER BY o.created_at ASC`,
      [uid]
    );
    return res.rows.map(toCamel);
  }

  async switchWorkspace(userId: string | null | undefined, organizationId: string) {
    const uid = this.requireUser(userId);
    const member = await this.db.query(
      "SELECT organization_id FROM organization_members WHERE organization_id = $1 AND user_id = $2",
      [organizationId, uid]
    );
    if (!member.rows[0]) throw new ForbiddenException({ error: "You are not a member of this workspace" });
    await this.db.query("UPDATE users SET active_organization_id = $1, updated_at = now() WHERE id = $2", [
      organizationId,
      uid
    ]);
    return this.workspace(uid);
  }

  async updateWorkspace(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const callerRole = this.normalizeRole(workspace.role);
    if (callerRole === "qa_engineer")
      throw new ForbiddenException({ error: "Only workspace owners and managers can rename the workspace" });

    const name =
      body.name !== undefined
        ? validateWorkspaceName(String(body.name || ""), "name")
        : String(workspace.name || "Workspace");

    // `country` is optional here so a plain rename doesn't clear it; passing "" clears it explicitly.
    const country = body.country === undefined ? undefined : normalizeCountryCode(body.country);
    // Optional too: the zone "due today" and "overdue" are judged in. A name that is not an IANA zone is refused.
    if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
      throw new BadRequestException({ error: "timezone must be a valid IANA timezone, e.g. Asia/Kolkata", field: "timezone" });
    }
    const timezone = body.timezone === undefined ? null : String(body.timezone).trim();
    const settingsJson =
      body.settings !== undefined
        ? typeof body.settings === "string"
          ? body.settings
          : JSON.stringify(body.settings ?? {})
        : null;
    await this.db.query(
      `UPDATE organizations
       SET name = $1,
           country = CASE WHEN $3 THEN $2 ELSE country END,
           timezone = COALESCE($5, timezone),
           settings = COALESCE($6::jsonb, settings),
           updated_at = now()
       WHERE id = $4`,
      [name, country, country !== undefined, workspace.id, timezone, settingsJson]
    );
    return this.workspace(uid);
  }

  async workspaceMembers(userId: string | null | undefined) {
    const workspace = await this.workspace(userId);
    const res = await this.db.query(
      `SELECT u.id AS user_id, u.email, COALESCE(u.name, '') AS name, om.role, om.created_at AS joined_at,
              (u.signature_data_url IS NOT NULL AND u.signature_data_url <> '') AS has_signature
       FROM organization_members om JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1 ORDER BY u.email`,
      [workspace.id]
    );
    return res.rows.map(toCamel);
  }

  /**
   * The settings screen's project-access matrix: the projects the caller administers, every
   * workspace member, and the project role each member actually holds.
   *
   * Owner-and-manager only. It is the same roster the membership screens are gated on, and it also
   * discloses which projects exist to someone who may be a member of none of them.
   */
  async workspaceProjectAccess(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    if (this.normalizeRole(workspace.role) === "qa_engineer")
      throw new ForbiddenException({ error: "Only workspace owners and managers can view project access" });

    const projects = await this.listProjects(uid);
    const members = await this.workspaceMembers(uid);
    const projectIds = projects.map((p) => String(p.id));

    // Scoped to the projects the caller can already see, so the matrix never reveals a role on a
    // project they have no access to themselves.
    const assignments = projectIds.length
      ? await this.db.query<{ user_id: string; project_id: string; role: string }>(
        "SELECT user_id, project_id, role FROM project_members WHERE project_id = ANY($1::uuid[])",
        [projectIds]
      )
      : { rows: [] as { user_id: string; project_id: string; role: string }[] };

    const rolesByUser = new Map<string, Record<string, string>>();
    for (const row of assignments.rows) {
      const roles = rolesByUser.get(row.user_id) ?? {};
      roles[row.project_id] = this.normalizeRole(row.role);
      rolesByUser.set(row.user_id, roles);
    }

    // A member with no project access gets an empty map rather than a missing key, so "no access"
    // is distinguishable from "roles weren't loaded" — which is exactly what the hard-coded `{}`
    // this replaced made impossible.
    return {
      projects,
      members: members.map((m) => ({ ...m, projectRoles: rolesByUser.get(String(m.userId)) ?? {} }))
    };
  }

  async addWorkspaceMember(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    // Adding a member outright is strictly more powerful than inviting one, so this endpoint cannot
    // be looser than createInvitation: QA engineers are refused, a manager can only add QA
    // engineers, and nobody grants owner. changeWorkspaceMemberRole already refuses promotion to
    // owner — a gate only one of the two endpoints enforces is decoration.
    const callerRole = this.normalizeRole(workspace.role);
    if (callerRole === "qa_engineer")
      throw new ForbiddenException({ error: "QA Engineers cannot add team members" });

    const email = String(body.email || "").trim().toLowerCase();
    const target = String(body.userId || "").trim();
    if (!email && !target) throw new BadRequestException({ error: "email or userId is required" });
    if (target && !isUuid(target)) throw new BadRequestException({ error: "userId is not a valid user id" });

    const roleRaw = body.role === undefined || body.role === null || body.role === "" ? "qa_engineer" : body.role;
    const role = this.parseRole(roleRaw);
    if (!role) throw new BadRequestException({ error: `"${String(roleRaw)}" is not a role in this workspace` });
    if (role === "owner") throw new ForbiddenException({ error: "The owner role cannot be granted" });
    if (callerRole === "manager" && role !== "qa_engineer")
      throw new ForbiddenException({ error: "Managers can only add QA Engineers" });

    const targetUserId = target || (await this.legacy.upsertUser(email));
    if (target) {
      // Adding by id skips upsertUser, so an id for an account that doesn't exist would only fail
      // at the foreign key — a 500 where the caller should be told the user isn't there.
      const exists = await this.db.query("SELECT 1 FROM users WHERE id = $1", [target]);
      if (!exists.rows[0]) throw new NotFoundException({ error: "User not found" });
    }
    await this.db.query(
      "INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role",
      [workspace.id, targetUserId, role]
    );
    await this.legacy.logWorkspaceActivity(workspace.id, uid, "workspace_member_added", "workspace_member", targetUserId, email || targetUserId, { role });
  }

  async removeWorkspaceMember(userId: string | null | undefined, targetUserId: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    if (uid === targetUserId) throw new BadRequestException({ error: "You cannot remove yourself" });
    if (!isUuid(targetUserId)) throw new BadRequestException({ error: "userId is not a valid user id" });
    // Protect the last owner
    const targetMember = await this.db.query<{ role: string; email: string }>(
      `SELECT om.role, u.email FROM organization_members om JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1 AND om.user_id = $2`,
      [workspace.id, targetUserId]
    );
    if (!targetMember.rows[0]) throw new NotFoundException({ error: "Member not found" });
    if (targetMember.rows[0].role === "owner") {
      const ownerCount = await this.db.query<{ count: string }>(
        "SELECT COUNT(*) AS count FROM organization_members WHERE organization_id = $1 AND role = 'owner'",
        [workspace.id]
      );
      if (Number(ownerCount.rows[0].count) <= 1)
        throw new BadRequestException({ error: "Cannot remove the last owner" });
    }
    // Only owner can remove members; manager cannot remove members (per spec)
    const callerRole = this.normalizeRole(workspace.role);
    if (callerRole !== "owner") throw new ForbiddenException({ error: "Only the owner can remove team members" });
    await this.db.transaction(async (client) => {
      await client.query("DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2", [workspace.id, targetUserId]);
      // A workspace-level removal must also drop the user from every project in this
      // workspace — otherwise they keep showing up as a project member (and keep project
      // access) despite no longer being part of the workspace at all.
      await client.query(
        "DELETE FROM project_members WHERE user_id = $2 AND project_id IN (SELECT id FROM projects WHERE organization_id = $1)",
        [workspace.id, targetUserId]
      );
      // This spans every project in the workspace for one user rather than one known project id, so
      // there's no single project-id prefix to invalidate against — match on the user instead.
      this.requestCache.invalidateWhere((key) => key.startsWith("access:") && key.endsWith(`:${targetUserId}`));
    });
    await this.legacy.logWorkspaceActivity(workspace.id, uid, "workspace_member_removed", "workspace_member", targetUserId, targetMember.rows[0].email, { role: targetMember.rows[0].role });
    // No `memberOf`: they are, by definition, no longer in the workspace. The link only exists so
    // the bell can mark it read (see notificationLinks).
    await this.legacy.notifyUsers([targetUserId], {
      type: "workspace_removed",
      title: notificationMessages.workspaceRemoved(workspace.name),
      link: notificationLinks.projectsList(workspace.id),
      actorId: uid
    });
  }

  // ─── Role helpers ────────────────────────────────────────────────────────────

  hashToken(raw: string): string {
    return createHash("sha256").update(raw).digest("hex");
  }

  async getInvitationRowOrThrow(rawToken: string): Promise<InvitationRow> {
    const tokenHash = this.hashToken(rawToken);
    const invite = await this.db.query<InvitationRow>(
      "SELECT id, organization_id, email, role, status, expires_at, project_ids FROM invitations WHERE token = $1",
      [tokenHash]
    );
    if (!invite.rows[0]) throw new NotFoundException({ error: "Invitation not found or token is invalid" });
    const inv = invite.rows[0];

    if (inv.status !== "pending") throw new BadRequestException({ error: `Invitation is ${inv.status} and can no longer be used` });
    if (new Date(inv.expires_at) < new Date()) {
      await this.db.query("UPDATE invitations SET status = 'expired', updated_at = now() WHERE id = $1", [inv.id]);
      throw new BadRequestException({ error: "This invitation has expired. Ask the sender to resend it." });
    }
    return inv;
  }

  normalizeRole(role: string): "owner" | "manager" | "qa_engineer" {
    const n = (role ?? "").trim().toLowerCase().replace(/-/g, "_").replace(/ /g, "_");
    if (n === "owner") return "owner";
    if (n === "manager" || n === "admin" || n === "test_manager") return "manager";
    return "qa_engineer";
  }

  /**
   * The canonical role for a string supplied by a *caller*, or null when it isn't a role we have.
   *
   * normalizeRole() collapses anything unrecognised to qa_engineer. That is the right reading for a
   * role already stored in the database, but the wrong one for input: a typo'd role in a promotion
   * request would silently DEMOTE the member instead of failing, and an unknown role written
   * verbatim to organization_members reads back as qa_engineer on every later check. Anything that
   * takes a role from a request body parses it here and refuses null.
   */
  parseRole(role: unknown): "owner" | "manager" | "qa_engineer" | null {
    const n = String(role ?? "").trim().toLowerCase().replace(/[-\s]+/g, "_");
    if (n === "owner") return "owner";
    if (n === "manager" || n === "admin" || n === "test_manager") return "manager";
    if (n === "qa_engineer" || n === "qa" || n === "tester" || n === "member") return "qa_engineer";
    return null;
  }

  // ─── Invitations ─────────────────────────────────────────────────────────────

  async createInvitation(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const callerRole = this.normalizeRole(workspace.role);

    const email = String(body.email || "").trim().toLowerCase();
    const roleRaw = String(body.role || "qa_engineer");
    const role = this.normalizeRole(roleRaw);
    const projectIds: string[] = Array.isArray(body.projectIds) ? body.projectIds.filter(Boolean) : [];

    if (!email) throw new BadRequestException({ error: "email is required" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new BadRequestException({ error: "invalid email address" });

    // Permission checks
    if (callerRole === "qa_engineer") throw new ForbiddenException({ error: "QA Engineers cannot invite members" });
    if (role === "owner") throw new ForbiddenException({ error: "Cannot invite owners directly" });
    if (callerRole === "manager" && role !== "qa_engineer")
      throw new ForbiddenException({ error: "Managers can only invite QA Engineers" });

    // Already a member?
    const existing = await this.db.query(
      `SELECT om.user_id FROM organization_members om
       JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1 AND lower(u.email) = $2`,
      [workspace.id, email]
    );
    if (existing.rows[0]) throw new BadRequestException({ error: "This user is already a team member" });

    // Pending invite already exists?
    const pending = await this.db.query<{ id: string }>(
      "SELECT id FROM invitations WHERE organization_id = $1 AND email = $2 AND status = 'pending'",
      [workspace.id, email]
    );
    if (pending.rows[0])
      throw new BadRequestException({
        error: "This email already has a pending invite. You can resend the invite.",
        inviteId: pending.rows[0].id
      });

    // Validate project IDs belong to this workspace
    if (projectIds.length > 0) {
      const valid = await this.db.query<{ id: string }>(
        "SELECT id FROM projects WHERE id = ANY($1::uuid[]) AND organization_id = $2 AND archived_at IS NULL",
        [projectIds, workspace.id]
      );
      if (valid.rows.length !== projectIds.length)
        throw new BadRequestException({ error: "One or more project IDs are invalid" });
    }

    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const result = await this.db.query(
      `INSERT INTO invitations (organization_id, email, role, token, invited_by, status, expires_at, project_ids)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)
       RETURNING id, email, role, status, expires_at, created_at, project_ids`,
      [workspace.id, email, role, tokenHash, uid, expiresAt, projectIds]
    );

    const inviter = await this.db.query<{ name: string | null; email: string }>(
      "SELECT name, email FROM users WHERE id = $1",
      [uid]
    );
    const inviterName = inviter.rows[0]?.name || inviter.rows[0]?.email || "A team member";

    let projectNames: string[] = [];
    if (projectIds.length > 0) {
      const projs = await this.db.query<{ name: string }>(
        "SELECT name FROM projects WHERE id = ANY($1::uuid[])",
        [projectIds]
      );
      projectNames = projs.rows.map((r) => r.name);
    }

    await this.email.sendInvite(email, inviterName, role, workspace.name, rawToken, projectNames, this.config.frontendUrl);

    await this.legacy.logWorkspaceActivity(workspace.id, uid, "invitation_sent", "invitation", result.rows[0].id, email, { role, projectIds });
    await this.legacy.notifyInvitationCreated({ id: result.rows[0].id, organizationId: workspace.id, email, workspaceName: workspace.name, projectIds, actorId: uid, rawToken });

    return toCamel(result.rows[0]);
  }

  async listInvitations(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    // Auto-expire overdue pending invites before returning
    await this.db.query(
      "UPDATE invitations SET status = 'expired', updated_at = now() WHERE organization_id = $1 AND status = 'pending' AND expires_at < now()",
      [workspace.id]
    );
    const res = await this.db.query(
      `SELECT i.id, i.email, i.role, i.status, i.expires_at, i.created_at, i.project_ids,
              u.name AS invited_by_name, u.email AS invited_by_email,
              COALESCE(
                (SELECT json_agg(json_build_object('id', p.id, 'name', p.name))
                 FROM projects p WHERE p.id = ANY(i.project_ids::uuid[])),
                '[]'::json
              ) AS projects
       FROM invitations i
       LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.organization_id = $1 AND i.status IN ('pending', 'expired')
       ORDER BY i.created_at DESC`,
      [workspace.id]
    );
    return res.rows.map((row) => ({
      ...toCamel(row),
      invitedByName: row.invited_by_name,
      invitedByEmail: row.invited_by_email,
      projects: row.projects ?? []
    }));
  }

  async cancelInvitation(userId: string | null | undefined, inviteId: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const callerRole = this.normalizeRole(workspace.role);
    const invite = await this.db.query<{ id: string; status: string; invited_by: string | null; email: string }>(
      "SELECT id, status, invited_by, email FROM invitations WHERE id = $1 AND organization_id = $2",
      [inviteId, workspace.id]
    );
    if (!invite.rows[0]) throw new NotFoundException({ error: "Invitation not found" });
    if (invite.rows[0].status !== "pending") throw new BadRequestException({ error: "Only pending invitations can be cancelled" });
    if (callerRole !== "owner" && invite.rows[0].invited_by !== uid)
      throw new ForbiddenException({ error: "You can only cancel invitations you sent" });
    await this.db.query(
      "UPDATE invitations SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1",
      [inviteId]
    );
    await this.legacy.logWorkspaceActivity(workspace.id, uid, "invitation_cancelled", "invitation", inviteId, invite.rows[0].email, {});
  }

  async resendInvitation(userId: string | null | undefined, inviteId: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const callerRole = this.normalizeRole(workspace.role);
    const invite = await this.db.query<{ id: string; email: string; role: string; status: string; invited_by: string | null; project_ids: string[] }>(
      "SELECT id, email, role, status, invited_by, project_ids FROM invitations WHERE id = $1 AND organization_id = $2",
      [inviteId, workspace.id]
    );
    if (!invite.rows[0]) throw new NotFoundException({ error: "Invitation not found" });
    if (invite.rows[0].status !== "pending") throw new BadRequestException({ error: "Only pending invitations can be resent" });
    if (callerRole !== "owner" && invite.rows[0].invited_by !== uid)
      throw new ForbiddenException({ error: "You can only resend invitations you sent" });

    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.db.query(
      "UPDATE invitations SET token = $1, expires_at = $2, updated_at = now() WHERE id = $3",
      [tokenHash, expiresAt, inviteId]
    );

    const inviter = await this.db.query<{ name: string | null; email: string }>(
      "SELECT name, email FROM users WHERE id = $1",
      [uid]
    );
    const inviterName = inviter.rows[0]?.name || inviter.rows[0]?.email || "A team member";

    const projectIds: string[] = invite.rows[0]["project_ids"] ?? [];
    let projectNames: string[] = [];
    if (projectIds.length > 0) {
      const projs = await this.db.query<{ name: string }>(
        "SELECT name FROM projects WHERE id = ANY($1::uuid[])",
        [projectIds]
      );
      projectNames = projs.rows.map((r) => r.name);
    }

    await this.email.sendInvite(
      invite.rows[0].email,
      inviterName,
      invite.rows[0].role,
      workspace.name,
      rawToken,
      projectNames,
      this.config.frontendUrl
    );
    await this.legacy.logWorkspaceActivity(workspace.id, uid, "invitation_resent", "invitation", inviteId, invite.rows[0].email, {});
    // The token just rotated, so the invitee's notification(s) must point at the new one — the
    // dedupe key stops a second notification, which is why the old row has to be repointed instead.
    await this.db
      .query(
        `UPDATE notifications SET link_entity_type = 'invitation', link_entity_id = $1
         WHERE dedupe_key = $2 OR dedupe_key LIKE $3`,
        [rawToken, `ws_invite:${inviteId}`, `proj_invite:${inviteId}:%`]
      )
      .catch((err) => this.logger.error(`Could not refresh invitation notification link — ${err instanceof Error ? err.message : String(err)}`));
    // And if the invitee has no notification for this invitation at all (the original send never
    // wrote one), resending is the repair: same dedupe keys, so an existing one is left alone.
    await this.legacy.notifyInvitationCreated({
      id: inviteId,
      organizationId: workspace.id,
      email: invite.rows[0].email,
      workspaceName: workspace.name,
      projectIds,
      actorId: uid,
      rawToken
    });
    return { resent: true };
  }

  async getInvitationByToken(rawToken: string) {
    const tokenHash = this.hashToken(rawToken);
    const res = await this.db.query(
      `SELECT i.id, i.organization_id, i.email, i.role, i.status, i.expires_at, i.accepted_at, i.created_at, i.project_ids,
              o.name AS organization_name,
              COALESCE(
                (SELECT json_agg(json_build_object('id', p.id, 'name', p.name))
                 FROM projects p WHERE p.id = ANY(i.project_ids::uuid[])),
                '[]'::json
              ) AS projects
       FROM invitations i
       LEFT JOIN organizations o ON o.id = i.organization_id
       WHERE i.token = $1`,
      [tokenHash]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Invitation not found or token is invalid" });
    const row = res.rows[0];

    // Auto-expire if past expiry
    if (row.status === "pending" && new Date(row.expires_at) < new Date()) {
      await this.db.query("UPDATE invitations SET status = 'expired', updated_at = now() WHERE id = $1", [row.id]);
      row.status = "expired";
    }

    // Check if email already has an account (so frontend knows which flow to show)
    const hasAccount = await this.db.query<{ id: string }>(
      "SELECT id FROM users WHERE email = $1 AND password_hash IS NOT NULL",
      [row.email]
    );

    return {
      id: row.id,
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      email: row.email,
      role: row.role,
      status: row.status,
      expiresAt: row.expires_at,
      acceptedAt: row.accepted_at,
      createdAt: row.created_at,
      projects: row.projects ?? [],
      hasAccount: !!hasAccount.rows[0]
    };
  }

  async acceptInvitation(userId: string | null | undefined, rawToken: string) {
    const uid = this.requireUser(userId);
    const tokenHash = this.hashToken(rawToken);
    const invite = await this.db.query<{ id: string; organization_id: string; email: string; role: string; status: string; expires_at: string; project_ids: string[] }>(
      "SELECT id, organization_id, email, role, status, expires_at, project_ids FROM invitations WHERE token = $1",
      [tokenHash]
    );
    if (!invite.rows[0]) throw new NotFoundException({ error: "Invitation not found or token is invalid" });
    const inv = invite.rows[0];

    if (inv.status === "cancelled") throw new BadRequestException({ error: "This invitation has been cancelled" });
    if (inv.status === "declined") throw new BadRequestException({ error: "This invitation was declined. Ask the sender to send a new one." });
    if (inv.status === "accepted") throw new BadRequestException({ error: "This invitation has already been accepted" });
    if (inv.status === "expired" || new Date(inv.expires_at) < new Date())
      throw new BadRequestException({ error: "This invitation has expired. Ask the sender to resend it." });

    // Verify the logged-in user's email matches the invited email
    const user = await this.db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [uid]);
    if (!user.rows[0]) throw new NotFoundException({ error: "User not found" });
    if (user.rows[0].email.toLowerCase() !== inv.email.toLowerCase())
      throw new ForbiddenException({ error: "You must sign in with the invited email address to accept this invite" });

    await this.db.transaction(async (client) => {
      await client.query(
        "INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role",
        [inv.organization_id, uid, inv.role]
      );
      if (inv.project_ids?.length > 0) {
        for (const projectId of inv.project_ids) {
          await client.query(
            "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role",
            [projectId, uid, inv.role]
          );
          this.invalidateProjectAccessCache(projectId);
        }
      }
      await client.query(
        "UPDATE invitations SET status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = $1",
        [inv.id]
      );
      await client.query("UPDATE users SET active_organization_id = $1, updated_at = now() WHERE id = $2", [
        inv.organization_id,
        uid
      ]);
    });

    await this.legacy.logWorkspaceActivity(inv.organization_id, uid, "invitation_accepted", "invitation", inv.id, inv.email, { role: inv.role });
    for (const projectId of inv.project_ids ?? []) {
      await this.legacy.logProjectActivity(projectId, uid, "project_member_added", "project_member", uid, inv.email, { role: inv.role, via: "invitation_accepted" });
    }
    await this.legacy.notifyInvitationAccepted(inv.id, uid);

    return { accepted: true, organizationId: inv.organization_id };
  }

  /**
   * The invitee turns an invitation down. Only the signed-in owner of the invited email can: the
   * token alone must not be enough to burn someone else's invitation (same rule as accepting).
   * `status` is a plain VARCHAR(20), so 'declined' needs no migration; it ends the invitation for
   * good (accept/register refuse it, resend refuses a non-pending one) and the sender can simply
   * invite again, since only a *pending* invite blocks a new one. It drops off the Members list
   * (which shows pending and expired) and is recorded in the workspace activity feed.
   */
  async declineInvitation(userId: string | null | undefined, rawToken: string) {
    const uid = this.requireUser(userId);
    const invite = await this.db.query<{ id: string; organization_id: string; email: string; status: string; expires_at: string }>(
      "SELECT id, organization_id, email, status, expires_at FROM invitations WHERE token = $1",
      [this.hashToken(rawToken)]
    );
    if (!invite.rows[0]) throw new NotFoundException({ error: "Invitation not found or token is invalid" });
    const inv = invite.rows[0];
    if (inv.status === "declined") throw new BadRequestException({ error: "This invitation was already declined" });
    if (inv.status === "cancelled") throw new BadRequestException({ error: "This invitation has been cancelled" });
    if (inv.status === "accepted") throw new BadRequestException({ error: "This invitation has already been accepted" });
    if (inv.status === "expired" || new Date(inv.expires_at) < new Date())
      throw new BadRequestException({ error: "This invitation has expired. Ask the sender to resend it." });

    const user = await this.db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [uid]);
    if (!user.rows[0]) throw new NotFoundException({ error: "User not found" });
    if (user.rows[0].email.toLowerCase() !== inv.email.toLowerCase())
      throw new ForbiddenException({ error: "You must sign in with the invited email address to decline this invite" });

    // `AND status = 'pending'` so two tabs (or an accept racing a decline) can't both win.
    const res = await this.db.query(
      "UPDATE invitations SET status = 'declined', updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING id",
      [inv.id]
    );
    if (!res.rows[0]) throw new BadRequestException({ error: "This invitation can no longer be declined" });
    await this.legacy.logWorkspaceActivity(inv.organization_id, uid, "invitation_declined", "invitation", inv.id, inv.email, {});
    return { declined: true };
  }

  async registerFromInvitation(rawToken: string, body: Body) {
    const inv = await this.getInvitationRowOrThrow(rawToken);

    const name = validatePersonName(body.name, "Name");
    const pw = String(body.password || "").trim();
    this.password.assertValidPassword(pw);

    // Ensure the email is not already taken
    const existingUser = await this.db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [inv.email]);
    if (existingUser.rows[0]) throw new BadRequestException({ error: "An account with this email already exists. Please sign in and accept the invite." });

    const passwordHash = await this.password.hashPassword(pw);

    const newUser = await this.db.transaction(async (client) => {
      const uRes = await client.query<{ id: string }>(
        "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id",
        [inv.email, name, passwordHash]
      );
      const uid = uRes.rows[0].id;
      await client.query(
        "INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3)",
        [inv.organization_id, uid, inv.role]
      );
      await client.query("UPDATE users SET active_organization_id = $1, updated_at = now() WHERE id = $2", [
        inv.organization_id,
        uid
      ]);
      if (inv.project_ids?.length > 0) {
        for (const projectId of inv.project_ids) {
          await client.query(
            "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
            [projectId, uid, inv.role]
          );
        }
      }
      await client.query(
        "UPDATE invitations SET status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = $1",
        [inv.id]
      );
      return uid;
    });

    await this.legacy.logWorkspaceActivity(inv.organization_id, newUser, "invitation_accepted", "invitation", inv.id, inv.email, { role: inv.role, viaRegistration: true });
    for (const projectId of inv.project_ids ?? []) {
      await this.legacy.logProjectActivity(projectId, newUser, "project_member_added", "project_member", newUser, inv.email, { role: inv.role, via: "invitation_registered" });
    }
    await this.legacy.notifyInvitationAccepted(inv.id, newUser);

    return { userId: newUser, organizationId: inv.organization_id };
  }

  async changeWorkspaceMemberRole(userId: string | null | undefined, targetUserId: string, newRole: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const callerRole = this.normalizeRole(workspace.role);
    if (callerRole !== "owner") throw new ForbiddenException({ error: "Only the owner can change roles" });
    if (uid === targetUserId) throw new BadRequestException({ error: "You cannot change your own role" });
    if (!isUuid(targetUserId)) throw new BadRequestException({ error: "userId is not a valid user id" });

    const target = await this.db.query<{ role: string; email: string }>(
      `SELECT om.role, u.email FROM organization_members om JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1 AND om.user_id = $2`,
      [workspace.id, targetUserId]
    );
    if (!target.rows[0]) throw new NotFoundException({ error: "Member not found" });
    const targetRole = this.normalizeRole(target.rows[0].role);
    if (targetRole === "owner") throw new ForbiddenException({ error: "Owner role cannot be changed" });

    // Parsed, not normalized: normalizeRole turns an unrecognised role into qa_engineer, so a typo
    // in a promotion request used to demote the member it was meant to promote.
    const normalized = this.parseRole(newRole);
    if (!normalized) throw new BadRequestException({ error: `"${String(newRole)}" is not a role in this workspace` });
    if (normalized === "owner") throw new ForbiddenException({ error: "Cannot promote to owner" });

    await this.db.query(
      "UPDATE organization_members SET role = $1 WHERE organization_id = $2 AND user_id = $3",
      [normalized, workspace.id, targetUserId]
    );
    await this.legacy.logWorkspaceActivity(workspace.id, uid, "workspace_member_role_changed", "workspace_member", targetUserId, target.rows[0].email, { from: targetRole, to: normalized });
    // Only a real change: re-submitting the role they already have tells them nothing.
    if (normalized !== targetRole) {
      await this.legacy.notifyUsers([targetUserId], {
        type: "workspace_role_changed",
        title: notificationMessages.workspaceRoleChanged(workspace.name, normalized),
        link: notificationLinks.projectsList(workspace.id),
        actorId: uid,
        memberOf: { organizationId: workspace.id }
      });
    }
  }

  async aiKeys(userId: string | null | undefined) {
    const workspace = await this.workspace(userId);
    const keys = await this.db.query(
      `SELECT id, name, provider, default_model, base_url, auth_header_name, auth_scheme,
              is_active AS active, api_key, created_at, updated_at
       FROM workspace_ai_keys WHERE organization_id = $1 ORDER BY created_at DESC`,
      [workspace.id]
    );
    const projects = await this.db.query(
      `SELECT p.id AS project_id, p.key AS project_key, p.name AS project_name, a.workspace_ai_key_id
       FROM projects p
       LEFT JOIN project_ai_key_allocations a ON a.project_id = p.id
       WHERE p.organization_id = $1 AND p.archived_at IS NULL
       ORDER BY p.name`,
      [workspace.id]
    );
    const mappedKeys = await Promise.all(
      keys.rows.map(async (row) => {
        const item = toCamel(row);
        const rawApiKey = String(row.api_key || "");
        item.maskedKey = maskSecret(rawApiKey);
        delete item.apiKey;
        if (String(row.provider || "").toLowerCase() === "deepseek" && row.active && rawApiKey) {
          item.creditBalance = await this.fetchDeepSeekBalance(rawApiKey, row.base_url);
        }
        return item;
      })
    );
    return {
      keys: mappedKeys,
      projects: projects.rows.map(toCamel)
    };
  }

  private async fetchDeepSeekBalance(
    apiKey: string,
    baseUrl?: string | null
  ): Promise<{
    available: boolean;
    balances: Array<{
      currency: string;
      totalBalance: string;
      grantedBalance: string;
      toppedUpBalance: string;
    }>;
    error?: string;
  }> {
    const rawBase = String(baseUrl || "https://api.deepseek.com/v1").trim().replace(/\/+$/, "");
    const rootBase = rawBase.replace(/\/chat\/completions$/i, "").replace(/\/v1(?:\/.*)?$/i, "");
    const balanceUrl = `${rootBase}/user/balance`;

    try {
      const res = await safeFetch(balanceUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(4000)
      });
      const data = (await res.json().catch(() => ({}))) as {
        is_available?: boolean;
        balance_infos?: Array<{
          currency?: string;
          total_balance?: string;
          granted_balance?: string;
          topped_up_balance?: string;
        }>;
        error?: { message?: string } | string;
      };
      if (!res.ok) {
        const msg =
          typeof data.error === "string"
            ? data.error
            : data.error?.message || `DeepSeek returned HTTP ${res.status}`;
        return { available: false, balances: [], error: msg };
      }
      const balances = Array.isArray(data.balance_infos)
        ? data.balance_infos.map((b) => ({
            currency: String(b.currency || "USD"),
            totalBalance: String(b.total_balance ?? "0.00"),
            grantedBalance: String(b.granted_balance ?? "0.00"),
            toppedUpBalance: String(b.topped_up_balance ?? "0.00")
          }))
        : [];
      return { available: Boolean(data.is_available), balances };
    } catch (err) {
      return {
        available: false,
        balances: [],
        error: err instanceof Error ? err.message : "Failed to fetch DeepSeek balance"
      };
    }
  }

  async getWorkspaceAiKeyBalance(userId: string | null | undefined, keyId: string) {
    const workspace = await this.workspace(userId);
    const { rows } = await this.db.query<{
      id: string;
      provider: string;
      api_key: string;
      base_url: string | null;
    }>(
      `SELECT id, provider, api_key, base_url
       FROM workspace_ai_keys
       WHERE id = $1 AND organization_id = $2
       LIMIT 1`,
      [keyId, workspace.id]
    );
    const row = rows[0];
    if (!row) {
      throw new NotFoundException({ error: "AI key not found" });
    }
    const provider = String(row.provider || "").toLowerCase();
    if (provider !== "deepseek") {
      return { supported: false, provider, available: false, balances: [] };
    }
    const balance = await this.fetchDeepSeekBalance(String(row.api_key || ""), row.base_url);
    return { supported: true, provider, ...balance };
  }

  /** Throws a 400 naming what is wrong with a provider base URL; does nothing for "no URL", which means the provider's own. */
  private async assertAiBaseUrl(baseUrl: string | null): Promise<void> {
    if (!baseUrl) return;
    try {
      await assertSafeBaseUrl(baseUrl);
    } catch (err) {
      if (err instanceof UnsafeOutboundUrlError) {
        throw new BadRequestException({ error: `Base URL not allowed: ${err.message}`, code: "ai_base_url_blocked" });
      }
      throw err;
    }
  }

  /**
   * The shape of the AI key fields, checked before any of them is used. They end up in a database
   * column (name and provider have fixed widths and used to answer a Postgres 500 when over), in an
   * HTTP header (the key, the header name and the scheme), and in a URL, so each is refused if it is
   * not text, is longer than it can be, or could break a header. The header name is held to RFC 7230
   * token characters and may not be one that changes how the request is framed or routed.
   */
  private static assertAiKeyFields(body: Body): void {
    const text = (field: string, max: number, opts: { control?: boolean } = {}) => {
      const value = body[field];
      if (value === undefined || value === null || value === "") return;
      if (typeof value !== "string") throw new BadRequestException({ error: `${field} must be text` });
      if (value.length > max) throw new BadRequestException({ error: `${field} must be at most ${max} characters` });
      if (opts.control && /[\u0000-\u001f\u007f]/.test(value)) {
        throw new BadRequestException({ error: `${field} must not contain control characters or line breaks` });
      }
    };
    text("name", 128, { control: true });
    text("provider", 32, { control: true });
    text("apiKey", 4096, { control: true });
    text("defaultModel", 128, { control: true });
    text("baseUrl", 2048, { control: true });
    text("authScheme", 64, { control: true });
    text("authHeaderName", 128, { control: true });
    const provider = String(body.provider || "").trim();
    if (provider && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(provider)) {
      throw new BadRequestException({ error: "provider may only contain letters, digits, dots, dashes and underscores" });
    }
    const header = String(body.authHeaderName || "").trim();
    if (header) {
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(header)) {
        throw new BadRequestException({ error: "authHeaderName is not a valid HTTP header name" });
      }
      if (/^(host|content-length|content-type|transfer-encoding|connection|upgrade|te|trailer|expect|keep-alive|proxy-.*|cookie|set-cookie|accept-encoding)$/i.test(header)) {
        throw new BadRequestException({ error: `authHeaderName "${header}" cannot be used: it controls how the request is sent` });
      }
    }
  }

  async createAiKey(userId: string | null | undefined, body: Body) {
    const workspace = await this.workspace(userId);
    if (this.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage AI keys" });
    WorkspaceProjectsService.assertAiKeyFields(body);
    const name = String(body.name || "").trim();
    const apiKey = String(body.apiKey || "").trim();
    const provider = String(body.provider || "openai").trim().toLowerCase();
    const baseUrl = String(body.baseUrl || "").trim() || null;
    // A catalog provider's auth method is defined by its wire, so store null and let
    // providerAuthHeaders apply the convention. Only user-defined gateways need
    // explicit auth_header_name / auth_scheme overrides.
    const definition = providerDefinition(provider);
    const authHeaderName = definition ? null : (String(body.authHeaderName || "").trim() || null);
    const authScheme = definition ? null : (String(body.authScheme || "").trim() || null);
    if (!name) throw new BadRequestException({ error: "name is required" });
    if (!provider) throw new BadRequestException({ error: "provider is required" });
    // Self-hosted runtimes (Ollama, LM Studio, vLLM) commonly run unauthenticated.
    if (!apiKey && !definition?.optionalApiKey) throw new BadRequestException({ error: "apiKey is required" });
    // A base URL is needed whenever it can't be derived: user-defined gateways, and
    // catalog entries that are per-resource rather than a shared host (Azure).
    const needsBaseUrl = definition ? Boolean(definition.requiresBaseUrl) : true;
    if (needsBaseUrl && !baseUrl && !definition?.defaultBaseUrl) {
      throw new BadRequestException({
        error: definition
          ? `baseUrl is required for ${definition.label}`
          : "baseUrl is required for custom providers"
      });
    }
    // Refused when typed rather than when first used. This is the address the server will call with the
    // stored key, so it must not be one on the server's own network (see common/safe-fetch.ts). The
    // catalog default counts too: choosing Ollama on a hosted deployment has nowhere to go.
    await this.assertAiBaseUrl(baseUrl || definition?.defaultBaseUrl || null);
    // Plain insert, not an upsert: the form that posts here has no "edit" mode and always
    // defaults its Provider field to openai, so a conflicting name used to silently overwrite
    // an existing key's provider/model/etc. back to those defaults instead of failing loudly.
    const res = await this.db.query(
      `INSERT INTO workspace_ai_keys (organization_id, name, provider, api_key, default_model, base_url, auth_header_name, auth_scheme, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (organization_id, name) DO NOTHING
       RETURNING id, name, provider, default_model, base_url, auth_header_name, auth_scheme, is_active AS active, api_key, created_at, updated_at`,
      [workspace.id, name, provider, apiKey, body.defaultModel || null, baseUrl, authHeaderName, authScheme, userId || null]
    );
    if (res.rows.length === 0) {
      throw new BadRequestException({ error: `A workspace AI key named "${name}" already exists. Remove it first, then add it again to change its provider or API key.` });
    }
    const item = toCamel(res.rows[0]);
    item.maskedKey = maskSecret(apiKey);
    delete item.apiKey;
    return item;
  }

  async deleteAiKey(userId: string | null | undefined, keyId: string) {
    const workspace = await this.workspace(userId);
    if (this.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage AI keys" });
    await this.db.query("DELETE FROM workspace_ai_keys WHERE id = $1 AND organization_id = $2", [keyId, workspace.id]);
    return { ok: true };
  }

  // The provider catalog, for the settings form: base URLs to prefill, which fields are
  // required, and the seed model. Read-only and secret-free, so any member may fetch it.
  listAiProviders() {
    return {
      providers: Object.entries(PROVIDER_CATALOG).map(([id, definition]) => ({
        id,
        label: definition.label,
        wire: definition.wire,
        defaultBaseUrl: definition.defaultBaseUrl,
        requiresBaseUrl: Boolean(definition.requiresBaseUrl),
        optionalApiKey: Boolean(definition.optionalApiKey),
        defaultModel: definition.defaultModel
      }))
    };
  }

  // Live model discovery. Both Anthropic and OpenAI serve GET /v1/models, it costs no
  // tokens, and it returns only what this key can actually reach — so the picker can
  // never offer a retired or unauthorised model the way a hardcoded list could.
  // Always resolves: on any failure it degrades to the curated list rather than
  // blocking the settings form.
  async listProviderModels(userId: string | null | undefined, body: Body) {
    const workspace = await this.workspace(userId);
    if (this.normalizeRole(workspace.role) !== "owner") {
      throw new ForbiddenException({ error: "Only the workspace owner can manage AI keys" });
    }
    WorkspaceProjectsService.assertAiKeyFields(body);
    const provider = String(body.provider || "").trim().toLowerCase();
    if (!provider) throw new BadRequestException({ error: "provider is required" });

    let apiKey = String(body.apiKey || "").trim();
    let baseUrl = String(body.baseUrl || "").trim() || null;
    let authHeaderName = String(body.authHeaderName || "").trim() || null;
    let authScheme = String(body.authScheme || "").trim() || null;

    // Editing a saved key: the browser only ever holds the masked value, so resolve the
    // real secret from the row instead of making the user retype it to see the list.
    const keyId = String(body.keyId || "").trim();
    if (!apiKey && keyId) {
      const stored = await this.db.query(
        `SELECT api_key, base_url, auth_header_name, auth_scheme FROM workspace_ai_keys
         WHERE id = $1 AND organization_id = $2`,
        [keyId, workspace.id]
      );
      const row = stored.rows[0];
      if (!row) throw new NotFoundException({ error: "AI key not found" });
      // The stored secret is only ever sent where it was saved for. Without this, naming a saved key
      // and supplying a different base URL made the server call that URL WITH the real key: the one way
      // to read a key the browser only ever sees masked.
      const sameDestination =
        !baseUrl || resolveProviderBaseUrl(provider, baseUrl) === resolveProviderBaseUrl(provider, String(row.base_url || "") || null);
      if (!sameDestination) {
        throw new BadRequestException({
          error: "To use this key with a different base URL, enter the API key again.",
          code: "ai_key_reentry_required"
        });
      }
      apiKey = String(row.api_key || "");
      baseUrl = baseUrl || row.base_url || null;
      authHeaderName = authHeaderName || row.auth_header_name || null;
      authScheme = authScheme || row.auth_scheme || null;
    }

    const fallback = providerFallbackModels(provider).map((id) => ({ id, displayName: id }));
    // Self-hosted runtimes serve /v1/models unauthenticated, so an absent key is not a
    // reason to skip discovery for them — it is for everyone else.
    if (!apiKey && !providerDefinition(provider)?.optionalApiKey) {
      return { models: fallback, source: "fallback", reason: "Add an API key to load the models it can access." };
    }

    try {
      const served = await this.fetchProviderModels(provider, apiKey, baseUrl, authHeaderName, authScheme);
      const models = served.filter((item) => isChatCapableModelId(provider, item.id));
      if (models.length) return { models, source: "live", reason: "" };
      return { models: fallback, source: "fallback", reason: "The provider returned no chat-capable models." };
    } catch (err) {
      // A custom gateway or a platform like Bedrock/Vertex won't serve /v1/models at all.
      // That's expected, not an error worth failing the form over.
      return { models: fallback, source: "fallback", reason: this.legacy.extractAiErrorMessage(err) };
    }
  }

  buildBearerAuthHeaders(apiKey: string, authHeaderName: string | null, authScheme: string | null): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const name = authHeaderName || "Authorization";
    const scheme = authScheme == null ? "Bearer" : String(authScheme).trim();
    headers[name] = scheme ? `${scheme} ${apiKey}` : apiKey;
    return headers;
  }

  async fetchProviderModels(
    provider: string,
    apiKey: string,
    baseUrl: string | null,
    authHeaderName: string | null,
    authScheme: string | null
  ): Promise<Array<{ id: string; displayName: string }>> {
    const url = normalizeModelsListUrl(provider, baseUrl);
    const headers = this.legacy.providerAuthHeaders(provider, apiKey, authHeaderName, authScheme);

    const rows: Body[] = [];
    let cursor = "";
    // Anthropic pages this endpoint with after_id/has_more — not the page/next_page
    // cursor its other endpoints use. Cap the walk so a gateway that always reports
    // has_more can't spin here; other providers return the whole list in one response.
    for (let page = 0; page < 5; page += 1) {
      // Merge into any query the URL already carries — Azure pins ?api-version= there,
      // and blindly appending "?..." would produce a second, malformed query string.
      const [root, existingQuery = ""] = url.split("?");
      const query = new URLSearchParams(existingQuery);
      query.set("limit", "100");
      if (cursor) query.set("after_id", cursor);
      const res = await safeFetch(`${root}?${query.toString()}`, { method: "GET", headers });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({} as Body)) as Body;
        const raw = String(errBody.error?.message || errBody.error || res.status);
        throw new Error(this.legacy.describeProviderError(provider, res.status, raw) || raw);
      }
      const data = await res.json() as Body;
      const batch = normalizeJsonArray(data.data);
      rows.push(...batch);
      if (providerWire(provider) !== "anthropic" || !data.has_more || !batch.length) break;
      cursor = String(batch[batch.length - 1]?.id || "");
      if (!cursor) break;
    }

    // Anthropic dates are ISO strings, OpenAI's are unix seconds — normalise both so the
    // newest generation sorts to the top and users land on it by default.
    const releasedAt = (row: Body): number => {
      const raw = row?.created_at ?? row?.created;
      if (typeof raw === "number") return raw * 1000;
      const parsed = Date.parse(String(raw || ""));
      return Number.isFinite(parsed) ? parsed : 0;
    };

    // Returns everything the key is served, unfiltered — callers narrow it themselves.
    // Membership checks need the complete list: a deliberately configured model that the
    // picker's chat-only filter hides is still perfectly reachable.
    return rows
      .filter((row) => String(row?.id || "").trim())
      .sort((a, b) => releasedAt(b) - releasedAt(a))
      .map((row) => ({
        id: String(row.id).trim(),
        displayName: String(row.display_name || row.id).trim()
      }));
  }

  async allocateAiKey(userId: string | null | undefined, body: Body) {
    const projectId = String(body.projectId || "");
    if (!projectId) throw new BadRequestException({ error: "projectId is required" });
    // A malformed id must read as "no such project in this workspace", not as a failed uuid cast.
    if (!isUuid(projectId)) throw new NotFoundException({ error: "Project not found" });
    const workspace = await this.workspace(userId);
    if (this.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage AI keys" });
    const project = await this.db.query("SELECT id FROM projects WHERE id = $1 AND organization_id = $2", [projectId, workspace.id]);
    if (!project.rows[0]) throw new NotFoundException({ error: "Project not found" });
    const keyId = body.workspaceAiKeyId || null;
    if (keyId) {
      const key = await this.db.query("SELECT id FROM workspace_ai_keys WHERE id = $1 AND organization_id = $2", [keyId, workspace.id]);
      if (!key.rows[0]) throw new NotFoundException({ error: "AI key not found" });
    }
    await this.db.query(
      `INSERT INTO project_ai_key_allocations (project_id, workspace_ai_key_id, allocated_by)
       VALUES ($1,$2,$3)
       ON CONFLICT (project_id)
       DO UPDATE SET workspace_ai_key_id = EXCLUDED.workspace_ai_key_id, allocated_by = EXCLUDED.allocated_by, updated_at = now()`,
      [projectId, keyId, userId || null]
    );
    return { ok: true };
  }

  async listProjects(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspace(uid);
    const res = await this.db.query(
      `SELECT p.id, p.key, p.name, COALESCE(p.description, '') AS description,
              COALESCE(p.project_type, 'testpilot') AS project_type,
              COALESCE(pm.role, 'member') AS role, p.created_at, p.settings,
              p.workflow_stage, COALESCE(p.workflow_stage_note, '') AS workflow_stage_note,
              p.workflow_stage_updated_at
       FROM projects p
       JOIN project_members pm ON pm.project_id = p.id
       WHERE pm.user_id = $1 AND p.organization_id = $2 AND p.archived_at IS NULL
       ORDER BY p.created_at DESC`,
      [uid, workspace.id]
    );
    return res.rows.map((row) => {
      const camelRow = toCamel(row);
      // Raw settings is an internal implementation detail (also carries testcaseIdPrefix,
      // testRunEnvironments, zyraAgent, …) — only the icon override is a card-list concern, so pull
      // just that out and drop the rest rather than leaking the whole blob to this list endpoint.
      const parsedSettings = parseSettings(row.settings);
      const icon = parsedSettings.icon as ProjectIcon | undefined;
      camelRow.icon = icon && (icon.color || icon.glyph) ? { color: icon.color ?? null, glyph: icon.glyph ?? null } : null;
      camelRow.enablePerformance =
        typeof parsedSettings.enablePerformance === "boolean" ? parsedSettings.enablePerformance : true;
      camelRow.enableAiEval =
        typeof parsedSettings.enableAiEval === "boolean" ? parsedSettings.enableAiEval : true;
      camelRow.enableDataValidation =
        typeof parsedSettings.enableDataValidation === "boolean" ? parsedSettings.enableDataValidation : true;
      delete camelRow.settings;
      return camelRow;
    });
  }

  /**
   * Every projects-list card's stats, for all the caller's projects, in one response.
   *
   * The screen used to assemble this client-side: `listProjects()` and then, per project, five
   * concurrent calls (test cases, suites, activity, members, runs). At fifteen projects that is
   * seventy-five requests, and the page held its spinner until the slowest of them returned —
   * `setLoading(false)` sat in the `finally` of the outer chain, so one slow call blocked first
   * paint entirely. Against a managed Postgres where a round trip costs far more than the scan,
   * that was also the single largest source of connection demand in the product.
   *
   * Five statements here, each grouped over the whole project set, replace those seventy-five
   * requests — the cost stops scaling with the number of projects. Each one reproduces the
   * semantics of the endpoint it displaces exactly, because the card's numbers have to keep
   * agreeing with the screens those endpoints back:
   *
   *  - test case count excludes deleted AND Archived, matching listTestCases' default filters
   *  - suite count is every suite, nested ones included, matching listSuites' flat list
   *  - the execution breakdown and pass rate cover every live run, counted the way analytics()
   *    counts them for the project and workspace dashboards
   *  - last activity is the newest row of the same union listActivity reads
   */
  async projectsOverview(userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    // Never cached — always this user's own current membership set, fresh every call.
    const projects = await this.listProjects(uid);
    if (!projects.length) return [];
    const ids = projects.map((p: Record<string, any>) => String(p.id));

    // Per-project aggregate fields are identical for every member of a project (every query below
    // filters only on project_id, never on uid — confirmed directly against this same SQL), so they
    // can be shared across users via a plain per-project cache. listProjects/ids above are never part
    // of what's cached; only the aggregate half below is.
    const cached = await this.projectOverviewCache.getMany<ProjectOverviewFields>(ids);
    const missingIds = ids.filter((id) => !cached.has(id));
    const computed = missingIds.length
      ? await this.computeProjectOverviewFields(missingIds)
      : new Map<string, ProjectOverviewFields>();
    if (computed.size) await this.projectOverviewCache.setMany(computed);

    return projects.map((project: Record<string, any>) => {
      const id = String(project.id);
      const fields = cached.get(id) ?? computed.get(id);
      const stage = resolveProjectWorkflowStage({
        manualStage: project.workflowStage as string | null | undefined,
        manualNote: project.workflowStageNote as string | null | undefined,
        testCaseCount: fields?.testCaseCount ?? 0,
        inProgressCyclesCount: fields?.inProgressCyclesCount ?? 0,
        hasReleaseReadiness: fields?.hasReleaseReadiness ?? false,
        releaseReadinessDecision: fields?.releaseReadinessDecision ?? null,
        releaseReadinessSigned: fields?.releaseReadinessSigned ?? false
      });
      return { ...project, ...fields, ...stage };
    });
  }

  /**
   * The five aggregate queries `projectsOverview` needs, scoped to exactly the given ids — callers
   * pass only the ids that missed the cache, so a 100% cache hit skips this (and every query in it)
   * entirely, and a 100% miss runs it exactly as it always has, for the full id list.
   */
  private async computeProjectOverviewFields(ids: string[]): Promise<Map<string, ProjectOverviewFields>> {
    const [cases, suites, members, executionTotals, activity, activeCycles, releaseReadinessRows] = await Promise.all([
      // Mirrors listTestCases' default filters: live rows only, and Archived is not part of the
      // working repository (see the comment on listTestCases).
      this.db.query<{ project_id: string; count: number }>(
        `SELECT project_id, COUNT(*)::int AS count
           FROM testcases
          WHERE project_id = ANY($1::uuid[]) AND ${LegacyService.countedTestcase()}
          GROUP BY project_id`,
        [ids]
      ),
      this.db.query<{ project_id: string; count: number }>(
        `SELECT project_id, COUNT(*)::int AS count FROM suites WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL GROUP BY project_id`,
        [ids]
      ),
      this.db.query<{ project_id: string; user_id: string; name: string }>(
        `SELECT pm.project_id, pm.user_id, COALESCE(NULLIF(u.name, ''), u.email, 'Unknown User') AS name
           FROM project_members pm JOIN users u ON u.id = pm.user_id
          WHERE pm.project_id = ANY($1::uuid[])
          ORDER BY pm.project_id, name`,
        [ids]
      ),
      // "[Projects Dashboard] Aggregate Execution Status Counts Across All Test Runs". The card used
      // to show one run — DISTINCT ON the newest run with an executed case — so a project with many
      // runs read "0 passed, 1 failed" beside a workspace dashboard counting all of them. It now
      // totals every live execution in every live run, with exactly the joins analytics() uses for
      // the project and workspace dashboards, so the card, both dashboards and the sum of the cards
      // all agree. Grouped by project only, so no execution can be counted twice.
      this.db.heavyQuery<{
        project_id: string;
        total_cases: number;
        passed: number;
        failed: number;
        blocked: number;
        skipped: number;
        untested: number;
      }>(
        `SELECT c.project_id, ${LegacyService.EXECUTION_BUCKET_COUNTS}
           FROM executions_active e
           JOIN cycle_items ci ON ci.id = e.cycle_item_id AND ci.deleted_at IS NULL
           JOIN cycles c ON c.id = ci.cycle_id AND c.deleted_at IS NULL
          WHERE c.project_id = ANY($1::uuid[])
          GROUP BY c.project_id`,
        [ids]
      ),
      // The same union listActivity reads, reduced to its newest timestamp per project. The outer
      // query there additionally drops a testcase_* row when a zyra_* sibling exists within five
      // seconds; that sibling is itself in this union, so the presence of activity is identical and
      // only the timestamp can differ, by less than the five seconds that rule spans.
      // cycles rows are filtered to deleted_at IS NULL here (unlike listActivity's own union, which
      // deliberately keeps a deleted cycle's history visible) because this is a "what's currently
      // going on" rollup, not an audit trail — a soft-deleted run's stale created_at/updated_at
      // should not keep a project reading as "active" forever (hard-delete remediation Phase 2).
      this.db.query<{ project_id: string; last_activity_at: string }>(
        `SELECT project_id, MAX(created_at) AS last_activity_at FROM (
           SELECT project_id, created_at FROM suites WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           UNION ALL SELECT project_id, updated_at FROM suites
             WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL AND updated_at > created_at + interval '1 second'
           UNION ALL SELECT project_id, created_at FROM plans WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           UNION ALL SELECT project_id, updated_at FROM plans
             WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL AND updated_at > created_at + interval '1 second'
           UNION ALL SELECT project_id, created_at FROM cycles WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           UNION ALL SELECT project_id, updated_at FROM cycles
             WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL AND updated_at > created_at + interval '1 second'
           UNION ALL SELECT project_id, created_at FROM bugs WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           UNION ALL SELECT project_id, updated_at FROM bugs
             WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL AND updated_at > created_at + interval '1 second'
           UNION ALL SELECT project_id, created_at FROM audit_logs WHERE project_id = ANY($1::uuid[])
         ) events GROUP BY project_id`,
        [ids]
      ),
      this.db.query<{ project_id: string; count: number }>(
        `SELECT project_id, COUNT(*)::int AS count
           FROM cycles
          WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL AND status = 'In Progress'
          GROUP BY project_id`,
        [ids]
      ),
      this.db.query<{ project_id: string; decision: string | null; signed: boolean }>(
        `SELECT rr.project_id,
                rr.data->>'releaseDecision' AS decision,
                EXISTS (
                  SELECT 1 FROM document_signature_workflows dsw
                  WHERE dsw.project_id = rr.project_id
                    AND dsw.doc_type = 'release_readiness'
                    AND dsw.status = 'completed'
                ) AS signed
           FROM project_release_readiness rr
          WHERE rr.project_id = ANY($1::uuid[])`,
        [ids]
      )
    ]);

    const caseCounts = new Map(cases.rows.map((r) => [r.project_id, r.count]));
    const suiteCounts = new Map(suites.rows.map((r) => [r.project_id, r.count]));
    const lastActivity = new Map(activity.rows.map((r) => [r.project_id, r.last_activity_at]));
    const activeCycleCounts = new Map(activeCycles.rows.map((r) => [r.project_id, r.count]));
    const releaseReadinessByProject = new Map(releaseReadinessRows.rows.map((r) => [r.project_id, r]));
    const totalsByProject = new Map(executionTotals.rows.map((r) => [r.project_id, r]));
    const membersByProject = new Map<string, { userId: string; name: string }[]>();
    for (const row of members.rows) {
      const list = membersByProject.get(row.project_id) ?? [];
      list.push({ userId: row.user_id, name: row.name });
      membersByProject.set(row.project_id, list);
    }

    const result = new Map<string, ProjectOverviewFields>();
    for (const id of ids) {
      const testCaseCount = caseCounts.get(id) ?? 0;
      const lastActivityAt = lastActivity.get(id) ?? null;
      const totals = totalsByProject.get(id);
      const metrics = totals
        ? LegacyService.computeExecutionMetrics({
          passed: totals.passed,
          failed: totals.failed,
          blocked: totals.blocked,
          skipped: totals.skipped,
          totalCases: totals.total_cases
        })
        : null;
      result.set(id, {
        testCaseCount,
        suiteCount: suiteCounts.get(id) ?? 0,
        teamMembers: membersByProject.get(id) ?? [],
        lastActivityAt,
        // An empty project needs setting up; one with cases but no activity is configured but idle.
        status: testCaseCount === 0 ? "setup_required" : lastActivityAt ? "active" : "configured",
        runCounts:
          totals && metrics && metrics.executed > 0
            ? { passed: totals.passed, failed: totals.failed, blocked: totals.blocked, skipped: totals.skipped, total: totals.total_cases }
            : null,
        // Passed / (Passed + Failed + Blocked) — see computeExecutionMetrics. A project whose results are nothing
        // but Skipped cases has no settled verdict, so this is null (rendered as "—"), not 0%.
        currentPassRate: metrics ? metrics.passRate : null,
        inProgressCyclesCount: activeCycleCounts.get(id) ?? 0,
        hasReleaseReadiness: releaseReadinessByProject.has(id),
        releaseReadinessDecision: releaseReadinessByProject.get(id)?.decision ?? null,
        releaseReadinessSigned: Boolean(releaseReadinessByProject.get(id)?.signed)
      });
    }
    return result;
  }

  async createProject(userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const name = String(body.name || "").trim();
    validateProjectFields(name, body.description != null ? String(body.description) : undefined);
    validateProjectKey(body.key != null ? String(body.key) : undefined);
    const icon = validateProjectIcon(body.icon);
    const workspace = await this.workspace(uid);
    // Creating a project is an administrative act, not part of authoring or executing tests. The
    // projects list hides the button from a QA Engineer, but that is presentation — the rule has to
    // hold for anyone posting to this route directly.
    if (this.normalizeRole(workspace.role) === "qa_engineer")
      throw new ForbiddenException({ error: "Only the workspace owner, admin, or manager can create projects" });
    await this.planLimits.assertCanCreateProject(workspace.id);
    const res = await this.insertProjectWithUniqueKey(workspace.id, uid, name, body, icon);
    await this.legacy.logProjectActivity(res.id, uid, "project_created", "project", res.id, res.name, {});
    return toCamel(res);
  }

  /**
   * Inserts a project under a key that is unique within the workspace.
   *
   * projectKey() strips a name down to at most 16 alphanumerics, and (organization_id, key) is
   * UNIQUE — so any two names agreeing on that prefix derive the same key. "Mobile App Regression
   * Payments" and "Mobile App Regression Search" are enough, and the second create used to surface
   * the constraint violation as an unhandled 500. The next free numeric suffix is used instead,
   * which keeps the key readable and inside the column's 32 characters.
   *
   * Archived projects keep their keys, so they count as taken here exactly as the unique index sees
   * them. The retry exists because two concurrent creates can both read the same free key: rather
   * than fail the second caller, re-derive and try again.
   */
  private async insertProjectWithUniqueKey(organizationId: string, uid: string, name: string, body: Body, icon?: ProjectIcon) {
    // An explicit key was already validated (validateProjectKey) against the real 32-character
    // column width — sanitize it the same way but do NOT also run it through projectKey()'s
    // 16-character UX slice, or a caller-chosen key gets silently shortened just like the bug
    // this validation exists to catch. Only the name-derived fallback keeps that shorter budget.
    const explicitKey = body.key != null ? sanitizeKey(String(body.key)) : "";
    const requestedBase = explicitKey || projectKey(name);
    const initialSettings: Record<string, unknown> = {};
    if (icon && (icon.color || icon.glyph)) initialSettings.icon = icon;
    if (typeof body.enablePerformance === "boolean") initialSettings.enablePerformance = body.enablePerformance;
    if (typeof body.enableAiEval === "boolean") initialSettings.enableAiEval = body.enableAiEval;
    if (typeof body.enableDataValidation === "boolean") initialSettings.enableDataValidation = body.enableDataValidation;
    const settingsJson = JSON.stringify(initialSettings);
    for (let attempt = 1; ; attempt++) {
      const key = await this.nextFreeProjectKey(organizationId, requestedBase);
      try {
        return await this.db.transaction(async (client) => {
          const project = await client.query(
            `INSERT INTO projects (organization_id, key, name, description, project_type, settings)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id, key, name, project_type, created_at`,
            [organizationId, key, name, body.description || "", body.projectType || "testpilot", settingsJson]
          );
          await client.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')", [
            project.rows[0].id,
            uid
          ]);
          await this.seedKnowledgeBaseDefaults(client, organizationId, project.rows[0].id);
          return project.rows[0];
        });
      } catch (error) {
        const isKeyCollision =
          (error as { code?: string })?.code === "23505" &&
          String((error as { constraint?: string })?.constraint || "").includes("key");
        if (!isKeyCollision || attempt >= 3) throw error;
      }
    }
  }

  private async nextFreeProjectKey(organizationId: string, base: string): Promise<string> {
    const res = await this.db.query<{ key: string }>("SELECT key FROM projects WHERE organization_id = $1", [
      organizationId
    ]);
    const taken = new Set(res.rows.map((row) => row.key));
    if (!taken.has(base)) return base;
    for (let n = 2; n <= 999; n++) {
      const suffix = String(n);
      const candidate = `${base.slice(0, PROJECT_KEY_MAX_LENGTH - suffix.length)}${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }
    // A thousand projects sharing one 16-character prefix is not a case worth refusing a create
    // over — fall back to a random tail rather than raising.
    return `${base.slice(0, PROJECT_KEY_MAX_LENGTH - 6)}${randomBytes(3).toString("hex").toUpperCase()}`;
  }

  private async seedKnowledgeBaseDefaults(client: PoolClient, organizationId: string, projectId: string) {
    await client.query(
      `INSERT INTO knowledge_folders (organization_id, project_id, parent_folder_id, name, is_root)
       VALUES ($1, $2, NULL, 'Knowledge base', true)`,
      [organizationId, projectId]
    );
  }

  async getProject(id: string) {
    const res = await this.db.query("SELECT * FROM projects WHERE id = $1 AND archived_at IS NULL", [id]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Project not found" });
    return toCamel(res.rows[0]);
  }

  // Confirms the caller is a member of this project AND that the project belongs to
  // their currently active workspace, so switching workspaces fully isolates data —
  // a project from another org is invisible/inaccessible until you switch into it.
  // Also surfaces the caller's own project role (caller_role) since the join is
  // already scoped to pm.user_id = the caller — callers that need to permission-check
  // an action (e.g. addProjectMember) can reuse this instead of a second query.
  async requireProjectAccess(userId: string | null | undefined, projectId: string) {
    const uid = this.requireUser(userId);
    // A malformed id gets the same answer as a well-formed one that doesn't exist: it isn't a
    // project this caller can reach, and saying so costs nothing. Without this the uuid cast fails
    // in Postgres and every project-scoped endpoint answers a typo with a 500.
    if (!isUuid(projectId)) throw new NotFoundException({ error: "Project not found" });
    const workspace = await this.workspace(uid);
    // Memoized for the rest of THIS request only (see B1 of the platform performance remediation
    // plan — this was independently re-run by projectDashboardSummary and requirementsSummary in
    // one dashboard load). Invalidated within the request the instant this same request writes to
    // `projects` or `project_members` for this id (updateProject/deleteProject/membership changes),
    // so a read-then-write-then-reread inside one request never sees a stale row.
    const row = await this.requestCache.remember(`access:${projectId}:${uid}`, async () => {
      const res = await this.db.query(
        `SELECT p.*, pm.role AS caller_role FROM projects p
         JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $2
         WHERE p.id = $1 AND p.archived_at IS NULL AND p.organization_id = $3`,
        [projectId, uid, workspace.id]
      );
      return res.rows[0] ?? null;
    });
    if (!row) throw new NotFoundException({ error: "Project not found" });
    return row;
  }

  /** Drops every memoized requireProjectAccess result for this project within the current request. */
  invalidateProjectAccessCache(projectId: string): void {
    this.requestCache.invalidatePrefix(`access:${projectId}:`);
  }

  /**
   * Maps the readable segments of an app URL (/projects/LOH/bugs/LOH-BUG-1) to the uuids the rest of
   * the API is addressed by. Every segment also accepts a uuid, so links minted before readable URLs
   * existed keep working, and the response carries the canonical readable form for the page to
   * rewrite the address bar to.
   *
   * Access is the same as everywhere else: the project is looked up inside the caller's active
   * workspace and membership, and every entity inside that project — so another tenant's `LOH`, or
   * another project's `LOH-BUG-1`, is a 404 rather than a lookup oracle.
   */
  async resolveRoute(userId: string | null | undefined, q: Body) {
    const uid = this.requireUser(userId);
    const projectRef = String(q.project ?? "").trim();
    if (!projectRef) throw new BadRequestException({ error: "project is required" });
    let project: Body;
    if (isUuid(projectRef)) {
      project = await this.requireProjectAccess(uid, projectRef);
    } else {
      const workspace = await this.workspace(uid);
      const res = await this.db.query(
        `SELECT p.*, pm.role AS caller_role FROM projects p
         JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
         WHERE lower(p.key) = lower($2) AND p.archived_at IS NULL AND p.organization_id = $3`,
        [uid, projectRef, workspace.id]
      );
      if (!res.rows[0]) throw new NotFoundException({ error: "Project not found" });
      project = res.rows[0];
    }
    const projectId = String(project.id);
    const prefix = await this.legacy.externalIdPrefix(projectId);
    const out: Body = { projectId, projectKey: project.key };

    const seqOf = (ref: string, infix: string): number | null => {
      const m = new RegExp(`-${infix}-(\\d+)$`, "i").exec(ref);
      return m ? Number(m[1]) : null;
    };
    const wanted = (name: string) => {
      const v = q[name];
      return v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim();
    };

    const bug = wanted("bug");
    if (bug) {
      const res = isUuid(bug)
        ? await this.db.query("SELECT id, external_id FROM bugs WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [bug, projectId])
        : await this.db.query("SELECT id, external_id FROM bugs WHERE lower(external_id) = lower($1) AND project_id = $2 AND deleted_at IS NULL", [bug, projectId]);
      if (!res.rows[0]) throw new NotFoundException({ error: "Bug not found" });
      out.bugId = res.rows[0].id;
      out.bugRef = res.rows[0].external_id;
    }

    const testcase = wanted("testcase");
    if (testcase) {
      const res = isUuid(testcase)
        ? await this.db.query("SELECT id, external_id FROM testcases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [testcase, projectId])
        : await this.db.query("SELECT id, external_id FROM testcases WHERE lower(external_id) = lower($1) AND project_id = $2 AND deleted_at IS NULL", [testcase, projectId]);
      if (!res.rows[0]) throw new NotFoundException({ error: "Test case not found" });
      out.testcaseId = res.rows[0].id;
      out.testcaseRef = res.rows[0].external_id;
    }

    const cycle = wanted("cycle");
    if (cycle) {
      const seq = isUuid(cycle) ? null : seqOf(cycle, "RUN");
      if (!isUuid(cycle) && seq === null) throw new NotFoundException({ error: "Test run not found" });
      const res = isUuid(cycle)
        ? await this.db.query("SELECT id, seq FROM cycles WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL", [cycle, projectId])
        : await this.db.query("SELECT id, seq FROM cycles WHERE seq = $1 AND project_id = $2 AND deleted_at IS NULL", [seq, projectId]);
      if (!res.rows[0]) throw new NotFoundException({ error: "Test run not found" });
      out.cycleId = res.rows[0].id;
      out.cycleRef = `${prefix}-RUN-${res.rows[0].seq}`;
    }

    const task = wanted("task");
    if (task) {
      const seq = isUuid(task) ? null : seqOf(task, "TASK");
      if (!isUuid(task) && seq === null) throw new NotFoundException({ error: "Asisten QA task not found" });
      const res = isUuid(task)
        ? await this.db.query("SELECT id, seq FROM ai_generation_requests WHERE id = $1 AND project_id = $2 AND agent_name = ANY($3::text[])", [task, projectId, ZYRA_AGENT_NAMES])
        : await this.db.query("SELECT id, seq FROM ai_generation_requests WHERE seq = $1 AND project_id = $2 AND agent_name = ANY($3::text[])", [seq, projectId, ZYRA_AGENT_NAMES]);
      if (!res.rows[0]) throw new NotFoundException({ error: "Asisten QA task not found" });
      out.taskId = res.rows[0].id;
      out.taskRef = `${prefix}-TASK-${res.rows[0].seq}`;
    }
    return out;
  }

  async getProjectForUser(userId: string | null | undefined, id: string) {
    const row = await this.requireProjectAccess(userId, id);
    const camel = toCamel(row);
    const pid = String(row.id);
    const cached = await this.projectOverviewCache.getMany<ProjectOverviewFields>([pid]);
    const fields = cached.get(pid) ?? (await this.computeProjectOverviewFields([pid])).get(pid);
    if (fields && !cached.has(pid)) {
      await this.projectOverviewCache.setMany(new Map([[pid, fields]]));
    }
    const stage = resolveProjectWorkflowStage({
      manualStage: row.workflow_stage as string | null | undefined,
      manualNote: row.workflow_stage_note as string | null | undefined,
      testCaseCount: fields?.testCaseCount ?? 0,
      inProgressCyclesCount: fields?.inProgressCyclesCount ?? 0,
      hasReleaseReadiness: fields?.hasReleaseReadiness ?? false,
      releaseReadinessDecision: fields?.releaseReadinessDecision ?? null,
      releaseReadinessSigned: fields?.releaseReadinessSigned ?? false
    });
    return { ...camel, ...stage };
  }

  async updateProject(id: string, body: Body, updatedByUserId?: string) {
    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    const description = body.description !== undefined ? String(body.description) : undefined;
    validateProjectFields(name, description);
    const icon = validateProjectIcon(body.icon);
    const settings = parseProjectSettingsInput(body.settings);
    const { stage, note } = validateWorkflowStageInput(body.workflowStage, body.workflowStageNote);
    const hasStageUpdate = body.workflowStage !== undefined;
    const hasNoteUpdate = body.workflowStageNote !== undefined;
    // One statement, so a failing icon write can no longer leave name/settings half-saved while the
    // caller is told the save failed. The icon is a targeted jsonb_set rather than a read-modify-write
    // of the whole blob, so it can't race a concurrent save of testcaseIdPrefix/testRunEnvironments
    // and silently drop whichever one lost the race. `base` unwraps a settings value that an earlier
    // build stored as a JSON *string* (the UI sent settings pre-stringified and this method
    // stringified it again) — jsonb_set raises "cannot set path in scalar" on those rows.
    await this.db.query(
      `UPDATE projects SET
       name = COALESCE($2, name),
       description = COALESCE($3, description),
       settings = CASE WHEN $5::jsonb IS NULL THEN COALESCE($4::jsonb, settings)
         ELSE jsonb_set(
           COALESCE($4::jsonb, CASE jsonb_typeof(settings)
             WHEN 'object' THEN settings
             WHEN 'string' THEN (settings #>> '{}')::jsonb
             ELSE '{}'::jsonb END),
           '{icon}', $5::jsonb, true) END,
       workflow_stage = CASE WHEN $6::boolean THEN $7::text ELSE workflow_stage END,
       workflow_stage_note = CASE WHEN $8::boolean THEN $9::text ELSE workflow_stage_note END,
       workflow_stage_updated_at = CASE WHEN ($6::boolean OR $8::boolean) THEN now() ELSE workflow_stage_updated_at END,
       workflow_stage_updated_by = CASE WHEN ($6::boolean OR $8::boolean) THEN COALESCE($10::uuid, workflow_stage_updated_by) ELSE workflow_stage_updated_by END,
       updated_at = now()
       WHERE id = $1`,
      [
        id,
        name ?? null,
        description ?? null,
        settings ? JSON.stringify(settings) : null,
        icon !== undefined ? JSON.stringify(icon) : null,
        hasStageUpdate,
        stage ?? null,
        hasNoteUpdate,
        note ?? "",
        updatedByUserId ?? null
      ]
    );
    // This request's own memoized project row (key/settings/organization_id) is now stale — drop it
    // so anything reading it later in this same request (externalIdPrefix after a testcaseIdPrefix
    // change, requireProjectAccess after a rename) sees the write that just happened.
    this.requestCache.invalidate(`projectBasics:${id}`);
    this.invalidateProjectAccessCache(id);
  }

  // Membership alone is not enough to reconfigure a project. Every neighbouring administrative
  // action — project members, knowledge-base writes, renaming the workspace — is owner-or-manager,
  // and renaming a project is not part of authoring or executing tests.
  async updateProjectForUser(userId: string | null | undefined, id: string, body: Body) {
    const project = await this.requireProjectAccess(userId, id);
    if (this.normalizeRole(project.caller_role) === "qa_engineer")
      throw new ForbiddenException({ error: "QA Engineers cannot change project settings" });
    await this.updateProject(id, body, this.requireUser(userId));
  }

  async deleteProject(id: string) {
    await this.db.query("UPDATE projects SET archived_at = now(), updated_at = now() WHERE id = $1", [id]);
    this.requestCache.invalidate(`projectBasics:${id}`);
    this.invalidateProjectAccessCache(id);
  }

  async deleteProjectForUser(userId: string | null | undefined, id: string) {
    const uid = this.requireUser(userId);
    const project = await this.requireProjectAccess(uid, id);
    // The more damaging half of the same gate: archiving takes every child record with it.
    if (this.normalizeRole(project.caller_role) === "qa_engineer")
      throw new ForbiddenException({ error: "QA Engineers cannot archive a project" });
    await this.deleteProject(id);
    await this.legacy.logProjectActivity(id, uid, "project_deleted", "project", id, project.name, {});
  }

  // Read-only: any project member (any role) may list the roster.
  async projectMembers(userId: string | null | undefined, projectId: string) {
    await this.requireProjectAccess(userId, projectId);
    const res = await this.db.query(
      `SELECT u.id AS user_id, u.email, COALESCE(u.name, '') AS name, pm.role, pm.created_at AS joined_at
       FROM project_members pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1 ORDER BY u.email`,
      [projectId]
    );
    return res.rows.map(toCamel);
  }

  async addProjectMember(userId: string | null | undefined, projectId: string, body: Body) {
    const uid = this.requireUser(userId);
    const project = await this.requireProjectAccess(uid, projectId);
    const callerRole = this.normalizeRole(project.caller_role);
    if (callerRole === "qa_engineer") throw new ForbiddenException({ error: "QA Engineers cannot manage project members" });

    const targetUserId = String(body.userId || "");
    if (!targetUserId) throw new BadRequestException({ error: "userId is required" });
    if (!isUuid(targetUserId)) throw new BadRequestException({ error: "userId is not a valid user id" });
    const requestedRole = this.parseRole(body.role === undefined || body.role === null || body.role === "" ? "qa_engineer" : body.role);
    if (!requestedRole) throw new BadRequestException({ error: `"${String(body.role)}" is not a project role` });
    if (requestedRole === "owner") throw new ForbiddenException({ error: "Cannot assign the owner role" });
    if (callerRole === "manager" && requestedRole !== "qa_engineer")
      throw new ForbiddenException({ error: "Managers can only assign the QA Engineer role" });

    // Scoped to the project's workspace on purpose. Resolving the target from `users` alone let any
    // account in the system be dropped into a project by id, which made workspace membership — and
    // with it the whole invitation flow — optional.
    const target = await this.db.query<{ email: string; role: string | null }>(
      `SELECT u.email, pm.role
       FROM users u
       JOIN organization_members om ON om.user_id = u.id AND om.organization_id = $3
       LEFT JOIN project_members pm ON pm.project_id = $1 AND pm.user_id = u.id
       WHERE u.id = $2`,
      [projectId, targetUserId, project.organization_id]
    );
    if (!target.rows[0]) throw new NotFoundException({ error: "That user is not a member of this workspace" });
    const existingRole = target.rows[0].role ? this.normalizeRole(target.rows[0].role) : null;
    if (existingRole === "owner") throw new ForbiddenException({ error: "The project owner's role cannot be changed" });
    if (existingRole && targetUserId === uid) throw new BadRequestException({ error: "You cannot change your own role" });
    if (existingRole && callerRole === "manager" && existingRole === "manager")
      throw new ForbiddenException({ error: "Managers cannot change another manager's role" });

    await this.db.query(
      "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role",
      [projectId, targetUserId, requestedRole]
    );
    this.invalidateProjectAccessCache(projectId);
    await this.legacy.logProjectActivity(
      projectId,
      uid,
      existingRole ? "project_member_role_changed" : "project_member_added",
      "project_member",
      targetUserId,
      target.rows[0].email,
      existingRole ? { from: existingRole, to: requestedRole } : { role: requestedRole }
    );
    const projectName = String(project.name ?? "");
    if (!existingRole) {
      await this.legacy.notifyUsers([targetUserId], {
        type: "project_invitation",
        title: notificationMessages.projectInvitation(projectName),
        link: notificationLinks.project(projectId),
        actorId: uid,
        memberOf: { projectId }
      });
    } else if (existingRole !== requestedRole) {
      await this.legacy.notifyUsers([targetUserId], {
        type: "project_role_changed",
        title: notificationMessages.projectRoleChanged(projectName, requestedRole),
        link: notificationLinks.project(projectId),
        actorId: uid,
        memberOf: { projectId }
      });
    }
  }

  async removeProjectMember(userId: string | null | undefined, projectId: string, targetUserId: string) {
    const uid = this.requireUser(userId);
    const project = await this.requireProjectAccess(uid, projectId);
    const callerRole = this.normalizeRole(project.caller_role);
    if (callerRole === "qa_engineer") throw new ForbiddenException({ error: "QA Engineers cannot manage project members" });
    if (targetUserId === uid) throw new BadRequestException({ error: "You cannot remove yourself from the project" });
    if (!isUuid(targetUserId)) throw new BadRequestException({ error: "userId is not a valid user id" });

    const target = await this.db.query<{ email: string; role: string }>(
      `SELECT u.email, pm.role FROM project_members pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1 AND pm.user_id = $2`,
      [projectId, targetUserId]
    );
    if (!target.rows[0]) throw new NotFoundException({ error: "Member not found" });
    const targetRole = this.normalizeRole(target.rows[0].role);
    if (targetRole === "owner") {
      const ownerCount = await this.db.query<{ count: string }>(
        "SELECT COUNT(*) AS count FROM project_members WHERE project_id = $1 AND role = 'owner'",
        [projectId]
      );
      if (Number(ownerCount.rows[0].count) <= 1) throw new BadRequestException({ error: "Cannot remove the last project owner" });
    }

    /*
     * "[Test Runs] Unable to assign test cases for execution" edge case: a member removed from the
     * project must not leave executions/bugs still pointing at them as assignee — that assignment
     * would be dangling (visible, but to no one who can act on it). Cleared in the same transaction
     * as the membership delete so a failure partway through never leaves one without the other.
     * Scoped by project_id so removing someone from this project doesn't touch their assignments in
     * a different one.
     */
    await this.db.transaction(async (client) => {
      await client.query("DELETE FROM project_members WHERE project_id = $1 AND user_id = $2", [projectId, targetUserId]);
      this.invalidateProjectAccessCache(projectId);
      await client.query(
        `UPDATE executions e SET assignee_id = NULL, updated_at = now()
           FROM cycle_items ci JOIN cycles c ON c.id = ci.cycle_id
          WHERE e.cycle_item_id = ci.id AND c.project_id = $1 AND e.assignee_id = $2 AND e.deleted_at IS NULL`,
        [projectId, targetUserId]
      );
      await client.query(`UPDATE bugs SET assignee_id = NULL, updated_at = now() WHERE project_id = $1 AND assignee_id = $2`, [
        projectId,
        targetUserId
      ]);
    });
    await this.legacy.logProjectActivity(projectId, uid, "project_member_removed", "project_member", targetUserId, target.rows[0].email, { role: targetRole });
    await this.legacy.notifyUsers([targetUserId], {
      type: "project_removed",
      title: notificationMessages.projectRemoved(String(project.name ?? "")),
      link: notificationLinks.projectsList(projectId),
      actorId: uid
    });
  }

  /**
   * Resolves a suite and confirms the caller may reach the project it belongs to.
   *
   * /api/suites/:suiteId is addressed by suite id with no project in the URL, so PATCH and DELETE
   * have to resolve the project themselves. They did not, which meant anyone who could guess a suite
   * id could rename it — or delete it, taking its test cases with it when mode=deleteTestcases.
   */
}
