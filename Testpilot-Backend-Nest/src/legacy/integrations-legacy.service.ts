import { BadRequestException, ConflictException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { createHash } from "crypto";
import { DatabaseService } from "../database/database.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { IntegrationSyncService } from "../integration-sync/integration-sync.service";
import { encryptSecret, decryptSecret } from "../common/crypto.util";
import { DEFAULT_TELEGRAM_EVENTS, maskTelegramToken, normalizeTelegramEvents, sendTelegramMessage } from "./telegram-notifier";
import { INTEGRATION_SYNC_FETCH_TIMEOUT_MS, NOTION_API_BASE, NOTION_API_VERSION, NOTION_PAGE_SIZE, NOTION_RICH_TEXT_LIMIT, PROVIDER_FOLDER_NAMES } from "../integration-sync/integration-sync.constants";
import { notificationLinks, notificationMessages } from "./notification-events";
import { NotionApiError, describeNotionError, notionPageKey, notionRequest } from "../integration-sync/notion-api";
import { markdownToNotionCommentBodies, notionPageTitle, notionPropertiesMarkdown, notionTicketFields } from "../integration-sync/notion-render";
import { DocumentWorkflowService } from "./document-workflow.service";
import { assertIntegrationProvider, escapeJql, INTEGRATION_MAPPING_TABLES, isUuid, JIRA_OAUTH_SCOPE, LINEAR_OAUTH_SCOPE, NOT_CONNECTED_RESULT, NOT_FOUND_RESULT, NOTION_TOKEN_EXPIRES_AT, normalizeJsonArray, pageNumber, signOAuthState, TICKET_PROVIDER_LABELS, TicketCategoryLookup, toCamel, verifyOAuthState, type Body, type IntegrationConnectionLoadOptions, type IntegrationProvider } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class IntegrationsLegacyService {
  private readonly logger = new Logger(IntegrationsLegacyService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly planLimits: PlanLimitsService,
    private readonly integrationSync: IntegrationSyncService,
    @Inject(forwardRef(() => DocumentWorkflowService)) private readonly documentWorkflow: DocumentWorkflowService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  private envIntegrationConfig(provider: IntegrationProvider) {
    const prefix = provider.toUpperCase();
    const clientId = (process.env[`${prefix}_CLIENT_ID`] || "").trim();
    const clientSecret = (process.env[`${prefix}_CLIENT_SECRET`] || "").trim();
    if (!clientId || !clientSecret) return null;
    const redirectUri = (process.env[`${prefix}_REDIRECT_URI`] || "").trim() || this.defaultIntegrationRedirectUri();
    return { clientId, clientSecret, redirectUri };
  }

  private defaultIntegrationRedirectUri() {
    const frontend = process.env.FRONTEND_URL || process.env.APP_URL || "http://localhost:1010";
    return `${frontend.replace(/\/$/, "")}/integrations/callback`;
  }

  // Deployment-level configuration only. There is deliberately no per-workspace override: the
  // operator registers one OAuth app and sets *_CLIENT_ID/*_CLIENT_SECRET, and every workspace in
  // the deployment connects through it with a single click. TestPilot Cloud and a self-hosted install
  // differ only in whose app the credentials belong to.
  private integrationOAuthConfig(provider: IntegrationProvider) {
    const env = this.envIntegrationConfig(provider);
    if (env) return env;
    const prefix = provider.toUpperCase();
    throw new BadRequestException({
      error: `${provider} is not configured on this deployment. Set ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET in the backend environment and restart.`
    });
  }

  async projectOrganizationId(projectId: string): Promise<string> {
    const res = await this.db.query<{ organization_id: string }>("SELECT organization_id FROM projects WHERE id = $1", [projectId]);
    const organizationId = res.rows[0]?.organization_id;
    if (!organizationId) throw new NotFoundException({ error: "Project not found." });
    return organizationId;
  }

  // Tells the UI whether this deployment can connect the provider at all. Read-only: there is
  // nothing for a workspace to configure, so the shape is just "is it set up, and where does the
  // callback land" — the latter being what an operator needs to register in the provider console.
  async integrationConfigStatus(userId: string | null | undefined, provider: string) {
    const p = assertIntegrationProvider(provider);
    await this.legacy.workspace(userId);
    const env = this.envIntegrationConfig(p);
    return {
      configured: !!env,
      clientId: env?.clientId ?? "",
      redirectUri: env?.redirectUri ?? this.defaultIntegrationRedirectUri()
    };
  }

  async integrationAuthUrl(userId: string | null | undefined, provider: string) {
    const p = assertIntegrationProvider(provider);
    const workspace = await this.legacy.workspace(userId);
    if (this.legacy.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage integrations" });
    const { clientId, redirectUri } = this.integrationOAuthConfig(p);
    const state = signOAuthState(p, workspace.id);
    if (p === "jira") {
      const params = new URLSearchParams({
        audience: "api.atlassian.com",
        client_id: clientId,
        scope: JIRA_OAUTH_SCOPE,
        redirect_uri: redirectUri,
        state,
        response_type: "code",
        prompt: "consent"
      });
      return { url: `https://auth.atlassian.com/authorize?${params.toString()}` };
    }
    if (p === "notion") {
      // No scope parameter: a Notion integration's capabilities (read content, read/insert comments)
      // are configured on the integration itself, and owner=user asks for a user-level authorization.
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        owner: "user",
        state
      });
      return { url: `https://api.notion.com/v1/oauth/authorize?${params.toString()}` };
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: LINEAR_OAUTH_SCOPE,
      state,
      response_type: "code",
      prompt: "consent"
    });
    return { url: `https://linear.app/oauth/authorize?${params.toString()}` };
  }

  async integrationCallback(userId: string | null | undefined, provider: string, body: Body) {
    const result = await this.connectIntegration(userId, provider, body);
    await this.notifyIntegrationConnection(userId, provider, "connected");
    return result;
  }

  /**
   * "[Jira / Linear / Notion] has been connected successfully." / "…has been disconnected." Connections
   * belong to the workspace and only its owner can make or remove one, so the people told are the
   * owners — minus the one who did it. The three providers share the one set of types.
   */
  private async notifyIntegrationConnection(userId: string | null | undefined, provider: string, kind: "connected" | "disconnected"): Promise<void> {
    try {
      const p = assertIntegrationProvider(provider);
      const workspace = await this.legacy.workspace(userId);
      await this.legacy.notifyUsers(await this.legacy.workspaceOwnerIds(workspace.id), {
        type: kind === "connected" ? "integration_connected" : "integration_disconnected",
        title: kind === "connected" ? notificationMessages.integrationConnected(p) : notificationMessages.integrationDisconnected(p),
        link: notificationLinks.integrations(workspace.id),
        actorId: userId ?? null,
        memberOf: { organizationId: workspace.id }
      });
    } catch (err) {
      this.logger.error(`Integration notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** "Your [Integration] connection needs to be reconnected." — the connecting user and the owners. */
  private async notifyIntegrationAuthExpired(connection: Body): Promise<void> {
    try {
      const organizationId = String(connection.organization_id ?? "");
      if (!organizationId) return;
      await this.legacy.notifyUsers([connection.connected_by ? String(connection.connected_by) : null, ...(await this.legacy.workspaceOwnerIds(organizationId))], {
        type: "integration_auth_expired",
        title: notificationMessages.integrationAuthExpired(String(connection.provider) as IntegrationProvider),
        link: notificationLinks.integrations(organizationId),
        // Once a day per connection: every request that finds the token refused would otherwise re-announce it.
        // (Same key the sync worker uses, so the two paths that can discover the same expiry agree.)
        dedupeKey: `integration_auth:${organizationId}:${String(connection.provider)}:${new Date().toISOString().slice(0, 10)}`,
        memberOf: { organizationId }
      });
    } catch (err) {
      this.logger.error(`Integration notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async connectIntegration(userId: string | null | undefined, provider: string, body: Body) {
    const p = assertIntegrationProvider(provider);
    const workspace = await this.legacy.workspace(userId);
    if (this.legacy.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage integrations" });
    await this.planLimits.assertIntegrationAllowed(workspace.id, p);
    // The provider redirects back with ?error=access_denied (and no code) when the user cancels the
    // consent screen; say so instead of reporting a missing code.
    if (body.error && !body.code) {
      throw new BadRequestException({ error: `${PROVIDER_FOLDER_NAMES[p]} authorization was cancelled or denied (${String(body.error).slice(0, 80)}). Start the connection again.` });
    }
    const code = String(body.code || "");
    if (!code) throw new BadRequestException({ error: "Authorization code is required." });
    verifyOAuthState(String(body.state || ""), p, workspace.id);
    const { clientId, clientSecret, redirectUri } = this.integrationOAuthConfig(p);

    if (p === "jira") {
      const token = await this.jiraFetch<Body>("https://auth.atlassian.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri
        })
      });
      const accessToken = String(token.access_token || "");
      const refreshToken = String(token.refresh_token || "");
      if (!accessToken || !refreshToken) throw new BadRequestException({ error: "Jira did not return OAuth tokens." });

      const resources = await this.jiraFetch<Body[]>("https://api.atlassian.com/oauth/token/accessible-resources", {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      const resource = resources[0];
      if (!resource?.id || !resource?.url) throw new BadRequestException({ error: "No accessible Jira site was found." });

      const expiresAt = new Date(Date.now() + Number(token.expires_in || 3600) * 1000).toISOString();
      const res = await this.db.query(
        `INSERT INTO integration_connections (organization_id, provider, external_id, site_url, access_token, refresh_token, token_expires_at, connected_by, auth_method, personal_token_identifier)
         VALUES ($1, 'jira', $2, $3, $4, $5, $6, $7, 'oauth', NULL)
         ON CONFLICT (organization_id, provider) DO UPDATE SET
           external_id = EXCLUDED.external_id,
           site_url = EXCLUDED.site_url,
           access_token = EXCLUDED.access_token,
           refresh_token = EXCLUDED.refresh_token,
           token_expires_at = EXCLUDED.token_expires_at,
           connected_by = EXCLUDED.connected_by,
           auth_method = 'oauth',
           personal_token_identifier = NULL,
           disconnected_at = NULL,
           auth_error = NULL,
           auth_error_at = NULL,
           auth_error_refresh_fingerprint = NULL,
           updated_at = now()
         RETURNING id, external_id, site_url`,
        [workspace.id, String(resource.id), String(resource.url), encryptSecret(accessToken), encryptSecret(refreshToken), expiresAt, userId || null]
      );
      return { connectionId: res.rows[0].id, cloudId: res.rows[0].external_id, siteUrl: res.rows[0].site_url };
    }

    if (p === "notion") {
      // Notion authenticates the token exchange with HTTP Basic (client_id:client_secret) and a JSON
      // body, and requires the Notion-Version header. The access token it returns never expires and
      // has no refresh token, so the row stores an empty refresh_token and a far-future expiry.
      let res: Response;
      try {
        res = await fetch(`${NOTION_API_BASE}/oauth/token`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            "Content-Type": "application/json",
            "Notion-Version": NOTION_API_VERSION
          },
          body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
          signal: AbortSignal.timeout(INTEGRATION_SYNC_FETCH_TIMEOUT_MS)
        });
      } catch {
        throw new BadRequestException({ error: "Could not reach Notion to finish connecting. Try again in a moment." });
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new BadRequestException({ error: "Notion did not accept the authorization code. Start the connection again.", detail: text.slice(0, 500) });
      }
      const token = (await res.json()) as Body;
      const accessToken = String(token.access_token || "");
      const workspaceId = String(token.workspace_id || "");
      if (!accessToken || !workspaceId) throw new BadRequestException({ error: "Notion did not return an OAuth token." });
      const connected = await this.db.query(
        `INSERT INTO integration_connections (organization_id, provider, external_id, site_url, access_token, refresh_token, token_expires_at, connected_by, auth_method, personal_token_identifier)
         VALUES ($1, 'notion', $2, $3, $4, '', $5, $6, 'oauth', NULL)
         ON CONFLICT (organization_id, provider) DO UPDATE SET
           external_id = EXCLUDED.external_id,
           site_url = EXCLUDED.site_url,
           access_token = EXCLUDED.access_token,
           refresh_token = '',
           token_expires_at = EXCLUDED.token_expires_at,
           connected_by = EXCLUDED.connected_by,
           auth_method = 'oauth',
           personal_token_identifier = NULL,
           disconnected_at = NULL,
           auth_error = NULL,
           auth_error_at = NULL,
           auth_error_refresh_fingerprint = NULL,
           updated_at = now()
         RETURNING id, site_url`,
        [workspace.id, workspaceId, "https://www.notion.so", encryptSecret(accessToken), NOTION_TOKEN_EXPIRES_AT, userId || null]
      );
      return { connectionId: connected.rows[0].id, siteUrl: connected.rows[0].site_url, workspaceName: String(token.workspace_name || "") };
    }

    // Linear
    const token = await this.jiraFetch<Body>("https://api.linear.app/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri
      }).toString()
    });
    const accessToken = String(token.access_token || "");
    if (!accessToken) throw new BadRequestException({ error: "Linear did not return an OAuth token." });
    const viewer = await this.linearGraphQL<Body>(`Bearer ${accessToken}`, "query { organization { id urlKey } }");
    const org = viewer?.organization;
    if (!org?.urlKey) throw new BadRequestException({ error: "Could not read the connected Linear workspace." });
    const expiresAt = new Date(Date.now() + Number(token.expires_in || 315360000) * 1000).toISOString();
    const res = await this.db.query(
      `INSERT INTO integration_connections (organization_id, provider, external_id, site_url, access_token, refresh_token, token_expires_at, connected_by, auth_method, personal_token_identifier)
       VALUES ($1, 'linear', $2, $3, $4, $5, $6, $7, 'oauth', NULL)
       ON CONFLICT (organization_id, provider) DO UPDATE SET
         external_id = EXCLUDED.external_id,
         site_url = EXCLUDED.site_url,
         access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token,
         token_expires_at = EXCLUDED.token_expires_at,
         connected_by = EXCLUDED.connected_by,
         auth_method = 'oauth',
         personal_token_identifier = NULL,
         disconnected_at = NULL,
         auth_error = NULL,
         auth_error_at = NULL,
         auth_error_refresh_fingerprint = NULL,
         updated_at = now()
       RETURNING id, site_url`,
      [workspace.id, String(org.id || ""), `https://linear.app/${org.urlKey}`, encryptSecret(accessToken), encryptSecret(String(token.refresh_token || "")), expiresAt, userId || null]
    );
    return { connectionId: res.rows[0].id, siteUrl: res.rows[0].site_url };
  }

  async integrationDisconnect(userId: string | null | undefined, provider: string) {
    const p = assertIntegrationProvider(provider);
    const workspace = await this.legacy.workspace(userId);
    if (this.legacy.normalizeRole(workspace.role) !== "owner") throw new ForbiddenException({ error: "Only the workspace owner can manage integrations" });
    // Settle any in-flight sync before touching the connection, so the sync processor isn't
    // concurrently writing to a run this same disconnect is about to invalidate. Runs outside the
    // advisory lock below (taken once the transaction opens) — safe because it's a plain
    // `WHERE status IN ('queued','running')` UPDATE, so two concurrent disconnects racing here just
    // both find nothing left to fail the second time; nothing depends on this being serialized.
    await this.integrationSync.failActiveRunsForConnection(workspace.id, p, "Disconnected before this sync finished.");
    const mappingsTable = INTEGRATION_MAPPING_TABLES[p];
    const connectionColumn = p === "jira" ? "jira_connection_id" : "integration_connection_id";
    // A soft disconnect, not a DELETE: jira_tickets/linear_tickets and both mapping tables have
    // ON DELETE CASCADE back to this row (V47), so physically deleting it would silently destroy
    // every ticket ever synced through this connection. Instead: mark it disconnected and clear the
    // live credentials (so it can't be used even if some path forgets to check disconnected_at),
    // and disable every mapping it fed — CASCADE no longer does that for us since nothing is
    // deleted. Every ticket/mapping row stays exactly as it was, current or historical.
    await this.db.transaction(async (client) => {
      // Serializes concurrent disconnect calls for this workspace+provider (a double-click that
      // outraces the frontend's disable-while-pending state, or two tabs/admins). The loser waits
      // here, then its own UPDATEs below become a harmless no-op — no special-cased "already
      // disconnected" branch needed.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${workspace.id}:${p}`]);

      await client.query(
        "UPDATE integration_connections SET disconnected_at = now(), access_token = '', refresh_token = '', updated_at = now() WHERE organization_id = $1 AND provider = $2",
        [workspace.id, p]
      );
      await client.query(
        `UPDATE ${mappingsTable} SET enabled = false
         WHERE enabled = true AND ${connectionColumn} = (
           SELECT id FROM integration_connections WHERE organization_id = $1 AND provider = $2
         )`,
        [workspace.id, p]
      );
    });

    // The Knowledge Base folder ensureProviderFolder created, and every document mirrored into it,
    // is deliberately left untouched: disconnecting is a credentials/mapping state flip, not a
    // delete, so the imported knowledge stays visible in the Knowledge Base whether or not the
    // integration is currently connected. Reconnecting and re-syncing finds this same folder again
    // (ensureProviderFolder looks it up by source_provider, not by name) rather than creating a
    // second one.

    await this.notifyIntegrationConnection(userId, provider, "disconnected");
    return { disconnected: true };
  }

  async integrationStatus(userId: string | null | undefined, provider: string) {
    const p = assertIntegrationProvider(provider);
    const workspace = await this.legacy.workspace(userId);
    const connection = await this.getIntegrationConnection(workspace.id, p, false);
    if (!connection) return { connected: false, connectedProjects: [] };
    const mappingsTable = INTEGRATION_MAPPING_TABLES[p];
    const connectionColumn = p === "jira" ? "jira_connection_id" : "integration_connection_id";
    const projects = await this.db.query(
      `SELECT m.project_id, p.name AS project_name, p.key AS project_key
       FROM ${mappingsTable} m
       JOIN projects p ON p.id = m.project_id
       WHERE m.${connectionColumn} = $1 AND m.enabled = true
       GROUP BY m.project_id, p.name, p.key
       ORDER BY p.name`,
      [connection.id]
    );
    return {
      connected: true,
      ...this.integrationConnectionHealth(connection, p),
      id: connection.id,
      siteUrl: connection.site_url,
      tokenExpiresAt: connection.token_expires_at,
      connectedBy: connection.connected_by,
      createdAt: connection.created_at,
      connectedProjects: projects.rows.map(toCamel)
    };
  }

  /*
   * Every project-scoped integration method below takes the caller and resolves the project first.
   *
   * None of them did. Their controller methods had no @Req(), so the whole Jira/Linear surface
   * answered anyone who knew a project id, with no session and from any workspace: the mirrored
   * ticket store (issue keys, summaries, assignees and URLs from the customer's tracker) was
   * readable, the project-to-remote-project mapping was rewritable, and jiraComment/linearComment
   * posted to the customer's real Jira or Linear using the workspace's stored OAuth token.
   */
  // Name collision to watch for: this answers "is Jira connected for this project" (connection
  // status), never "what state is issue X in" (issue status) — for the latter, read `status` off
  // jiraSnapshot()'s return value instead. The audit that flagged this confusion is
  // ZYRA_BINDING_REPORT.md §2 ("jiraStatus() is connection status, not issue status — easy to
  // confuse by name").
  async jiraStatus(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return this.jiraStatusForProject(projectId);
  }

  /**
   * jiraStatus without the caller check, for internal callers that have already authorized.
   *
   * The Zyra helpers below reach this from a chat turn whose project access was resolved when the
   * session was opened, and they hold no userId to re-check with. Keeping the unguarded body
   * private — rather than leaving the public method unguarded, which is what it used to be — means
   * every route still goes through the check.
   */
  async jiraStatusForProject(projectId: string) {
    const connection = await this.getJiraConnection(projectId, false);
    if (!connection) return { connected: false, connectedProjects: [], history: [] };
    const projects = await this.db.query(
      `SELECT id, jira_project_id, jira_project_key, jira_project_name, created_at
       FROM jira_project_mappings
       WHERE project_id = $1 AND enabled = true
       ORDER BY jira_project_key`,
      [projectId]
    );
    // Every Jira project this TestPilot project has ever been linked to (never deleted, only disabled)
    // — lets the UI offer a "previously linked" source picker instead of that history being
    // reachable only by direct DB inspection.
    const history = await this.db.query(
      `SELECT id, jira_project_id, jira_project_key, jira_project_name, created_at
       FROM jira_project_mappings
       WHERE project_id = $1 AND enabled = false
       ORDER BY created_at DESC`,
      [projectId]
    );
    return {
      connected: true,
      ...this.integrationConnectionHealth(connection, "jira"),
      id: connection.id,
      cloudId: connection.cloud_id,
      siteUrl: connection.site_url,
      tokenExpiresAt: connection.token_expires_at,
      connectedBy: connection.connected_by,
      createdAt: connection.created_at,
      connectedProjects: projects.rows.map(toCamel),
      history: history.rows.map(toCamel)
    };
  }

  async jiraProjects(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const connection = await this.getJiraConnection(projectId, true);
    if (!connection) throw new NotFoundException({ error: "Jira is not connected." });
    const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);
    const data = await this.jiraFetch<Body>(`${baseUrl}/rest/api/3/project/search?maxResults=100`, { headers });
    const connected = await this.db.query(
      "SELECT jira_project_id FROM jira_project_mappings WHERE project_id = $1 AND enabled = true",
      [projectId]
    );
    const connectedIds = new Set(connected.rows.map((row) => String(row.jira_project_id)));
    return normalizeJsonArray(data.values).map((project) => ({
      id: String(project.id || ""),
      key: String(project.key || ""),
      name: String(project.name || project.key || "Jira project"),
      style: String(project.style || ""),
      connected: connectedIds.has(String(project.id || ""))
    })).filter((project) => project.id && project.key);
  }

  async connectJiraProjects(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const connection = await this.getJiraConnection(projectId, false);
    if (!connection) throw new NotFoundException({ error: "Jira is not connected." });
    const projects = normalizeJsonArray(body.projects)
      .map((project) => ({
        id: String(project.id || "").trim(),
        key: String(project.key || "").trim(),
        name: String(project.name || project.key || "").trim()
      }))
      .filter((project) => project.id && project.key);
    // Exactly one Jira project per TestPilot project (enforced in the schema by
    // idx_jira_project_mappings_one_per_project). Linking a different one replaces the link;
    // the previous mapping's already-synced tickets and Knowledge Base documents are left alone.
    if (projects.length > 1) throw new BadRequestException({ error: "Link one Jira project at a time to this project." });

    // Disable rather than DELETE: the outgoing mapping's jira_tickets rows and mirrored Knowledge
    // Base documents reference it, and re-linking the same project later restores continuity
    // instead of re-mirroring from scratch. An empty request is an explicit unlink.
    const [project] = projects;
    try {
      await this.db.transaction(async (client) => {
        await client.query("UPDATE jira_project_mappings SET enabled = false WHERE project_id = $1 AND enabled = true", [projectId]);
        if (!project) return;
        await client.query(
          `INSERT INTO jira_project_mappings (jira_connection_id, project_id, jira_project_id, jira_project_key, jira_project_name)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (jira_connection_id, jira_project_id, project_id) DO UPDATE SET
             jira_project_key = EXCLUDED.jira_project_key,
             jira_project_name = EXCLUDED.jira_project_name,
             enabled = true`,
          [connection.id, projectId, project.id, project.key, project.name]
        );
      });
    } catch (error) {
      // idx_jira_project_mappings_one_per_project (partial unique on project_id WHERE enabled=true)
      // rejects a second concurrent save-mapping request for this project — a double-click or two
      // tabs racing this same endpoint. Translate the raw DB conflict into the same message the UI
      // already renders for any 409 (lib/api.ts's genericStatusMessage) instead of a raw 500.
      if ((error as { code?: string })?.code === "23505") {
        throw new ConflictException({ error: "This project's Jira link was just changed by another action. Reload and try again." });
      }
      throw error;
    }
    return { linked: project ? 1 : 0 };
  }

  async syncJira(userId: string | null | undefined, projectId: string) {
    return this.startIntegrationSync(userId, projectId, "jira");
  }

  // ── Integration -> Knowledge Base sync (queued) ──
  // Sync used to page the provider API inline on the request thread and mirror documents as it
  // went, which meant a large backlog either timed out the HTTP call or blocked it for minutes
  // with no feedback. Both providers now hand off to IntegrationSyncModule's queue and return
  // immediately with a run the UI can poll; the pipeline itself lives in
  // integration-sync.processor.ts.

  private async startIntegrationSync(userId: string | null | undefined, projectId: string, provider: IntegrationProvider) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const label = TICKET_PROVIDER_LABELS[provider];

    const connection = await this.getIntegrationConnection(organizationId, provider, false);
    if (!connection) throw new NotFoundException({ error: `${label} is not connected.` });

    const remoteKeySql = {
      jira: "SELECT jira_project_key AS remote_key FROM jira_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1",
      linear: "SELECT linear_team_key AS remote_key FROM linear_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1",
      // A Notion database has no short key; its id is the run's remote key.
      notion: "SELECT notion_database_id AS remote_key FROM notion_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1"
    }[provider];
    const mapping = await this.db.query<{ remote_key: string }>(remoteKeySql, [projectId]);
    const remoteKey = mapping.rows[0]?.remote_key ? String(mapping.rows[0].remote_key) : null;
    if (!remoteKey) {
      const remoteKind = { jira: "project", linear: "team", notion: "database" }[provider];
      throw new BadRequestException({ error: `Link a ${label} ${remoteKind} to this project before syncing.` });
    }

    const { run, alreadyRunning } = await this.integrationSync.startRun(organizationId, projectId, provider, uid, remoteKey);
    // Only the click that actually started a run is an activity event — a second click that
    // joined the in-flight run isn't a separate sync.
    if (!alreadyRunning) {
      await this.legacy.logProjectActivity(projectId, uid, "integration.sync.started", "integration", run.id, `${label} · ${remoteKey}`, {
        provider,
        remoteKey,
        runId: run.id
      });
    }
    return { run, alreadyRunning };
  }

  async integrationSyncStatus(userId: string | null | undefined, projectId: string, provider: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return { run: await this.integrationSync.getLatestRun(projectId, assertIntegrationProvider(provider)) };
  }

  async integrationSyncHistory(userId: string | null | undefined, projectId: string) {
    await this.legacy.requireProjectAccess(userId, projectId);
    return { runs: await this.integrationSync.listRecentRuns(projectId) };
  }

  async jiraTickets(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const limit = pageNumber(query.limit, 25, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const search = String(query.search || "").trim();
    const filters = ["project_id = $1"];
    const values: any[] = [projectId];
    // No remoteId: scope to whatever's *currently* mapped, so a project that has ever been
    // switched to a different Jira project doesn't mix the two together (this was the bug).
    // An explicit remoteId (from the mapping "history" list) opts into browsing one specific past
    // mapping's tickets instead.
    const remoteId = String(query.remoteId || "").trim();
    if (remoteId) {
      values.push(remoteId);
      filters.push(`mapped_remote_id = $${values.length}`);
    } else {
      filters.push(
        `mapped_remote_id = (SELECT jira_project_id FROM jira_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)`
      );
    }
    if (search) {
      values.push(`%${search}%`);
      filters.push(`(jira_issue_key ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    if (query.issueType) {
      values.push(String(query.issueType));
      filters.push(`issue_type = $${values.length}`);
    }
    if (query.status) {
      values.push(String(query.status));
      filters.push(`status = $${values.length}`);
    }
    if (query.coverage === "covered" || query.coverage === "uncovered") {
      const exists = `EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = jira_tickets.project_id AND t.jira_issue_key = jira_tickets.jira_issue_key AND ${LegacyService.countedTestcase("t")})`;
      filters.push(query.coverage === "covered" ? exists : `NOT ${exists}`);
    }
    const count = await this.db.query(`SELECT COUNT(*)::int AS count FROM jira_tickets WHERE ${filters.join(" AND ")}`, values);
    values.push(limit, offset);
    const res = await this.db.query(
      `SELECT * FROM jira_tickets
       WHERE ${filters.join(" AND ")}
       ORDER BY jira_updated_at DESC NULLS LAST, synced_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { list: res.rows.map(toCamel), total: count.rows[0]?.count ?? 0 };
  }

  // One synced ticket by its exact key — what a Zyra "jira_ticket" citation opens. Deliberately NOT
  // scoped to the currently enabled mapping the way jiraTickets (the Requirements list) is: Zyra
  // reads jira_tickets by project_id alone (relevantJiraSnapshot/jiraSnapshot), and a disconnect or
  // re-map keeps the old mapping's rows, so a ticket Zyra read and cited can belong to a mapping that
  // has since been switched off. Resolving the citation through the list endpoint therefore reported
  // a ticket Zyra had just read as "could not be found". Same scope as the reader, so anything Zyra
  // could cite, this can open. Two rows can share a key only across two Jira connections in one
  // project; the currently mapped one wins, then the most recently synced.
  async jiraTicketByKey(projectId: string, userId: string | null | undefined, issueKey: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const key = String(issueKey || "").trim();
    if (!key) throw new BadRequestException({ error: "Jira issue key is required." });
    const res = await this.db.query(
      `SELECT * FROM jira_tickets
       WHERE project_id = $1 AND jira_issue_key = $2
       ORDER BY CASE WHEN mapped_remote_id = (SELECT jira_project_id FROM jira_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1) THEN 0 ELSE 1 END,
                synced_at DESC NULLS LAST
       LIMIT 1`,
      [projectId, key]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Jira ticket not found" });
    return toCamel(res.rows[0]);
  }

  async jiraComment(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const connection = await this.getJiraConnection(projectId, true);
    if (!connection) throw new NotFoundException({ error: "Jira is not connected." });
    const issueKey = String(body.issueKey || body.jiraIssueKey || "").trim();
    const comment = String(body.comment || body.body || "").trim();
    if (!issueKey || !comment) throw new BadRequestException({ error: "Jira issue key and comment are required." });
    await this.jiraPostAdfComment(connection, issueKey, {
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: comment }] }]
    });
    return { ok: true };
  }

  // For internal callers that have already authorized (the ticket auto-comment after a Zyra save):
  // resolves the connection itself, refreshing the token if due. Returns Jira's comment id.
  //
  // A 401 on the post itself (a token revoked before its expiry, or replaced by another deployment
  // sharing the row) gets exactly one forced renewal and one more attempt — never a loop, and never a
  // second send of the same refused token.
  async jiraPostComment(projectId: string, issueKey: string, adf: Body): Promise<string | null> {
    const connection = await this.getJiraConnection(projectId, true);
    if (!connection) throw new NotFoundException({ error: "Jira is not connected." });
    try {
      return await this.jiraPostAdfComment(connection, issueKey, adf);
    } catch (err) {
      if ((err as { providerStatus?: number })?.providerStatus !== 401) throw err;
      const renewed = await this.getJiraConnection(projectId, true, { rejectedAccessToken: String(connection.access_token) });
      if (!renewed || String(renewed.access_token) === String(connection.access_token)) throw err;
      return this.jiraPostAdfComment(renewed, issueKey, adf);
    }
  }

  private async jiraPostAdfComment(connection: Body, issueKey: string, adf: Body): Promise<string | null> {
    const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);
    const created = await this.jiraFetch<Body>(
      `${baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ body: adf })
      }
    );
    return created?.id ? String(created.id) : null;
  }

  // Live search against Jira (not the jira_tickets sync cache) — used by the bug-linking picker,
  // where a ticket filed moments ago may not have synced yet.
  async jiraSearchIssues(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const connection = await this.getJiraConnection(projectId, true);
    if (!connection) throw new NotFoundException({ error: "Jira is not connected." });
    const mappings = await this.db.query(
      "SELECT jira_project_key FROM jira_project_mappings WHERE project_id = $1 AND enabled = true",
      [projectId]
    );
    const keys = mappings.rows.map((row) => String(row.jira_project_key)).filter(Boolean);
    if (!keys.length) return { list: [] };

    const projectClause = `project in (${keys.map((key) => `"${escapeJql(key)}"`).join(", ")})`;
    const search = String(query.search || query.q || "").trim();
    const jql = search
      ? `${projectClause} AND (summary ~ "${escapeJql(search)}*" OR key = "${escapeJql(search.toUpperCase())}") ORDER BY updated DESC`
      : `${projectClause} ORDER BY updated DESC`;
    const { baseUrl, headers } = this.jiraBaseUrlAndAuth(connection);
    const data = await this.jiraFetch<Body>(
      `${baseUrl}/rest/api/3/search/jql`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ jql, maxResults: 20, fields: ["summary", "status"] })
      }
    );
    return {
      list: normalizeJsonArray(data.issues).map((issue) => ({
        provider: "JIRA",
        key: String(issue.key || ""),
        summary: String((issue.fields as Body)?.summary || ""),
        status: String((issue.fields as Body)?.status?.name || ""),
        url: `${connection.site_url}/browse/${issue.key}`
      }))
    };
  }

  async getJiraConnection(projectId: string, refresh: boolean, options: IntegrationConnectionLoadOptions = {}): Promise<Body | null> {
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "jira", refresh, options);
    if (!connection) return null;
    return { ...connection, cloud_id: connection.external_id };
  }

  // `options.rejectedAccessToken`: the caller just had this access token refused (401) even though
  // token_expires_at said it was still valid — revoked early, or replaced by another deployment
  // sharing this row. Renews regardless of the clock, unless the row already holds a different token
  // by the time the lock is taken (someone else renewed it meanwhile), in which case that one is used.
  //
  // Throws a "needs to be reconnected" BadRequestException, WITHOUT contacting the provider, when the
  // renewal can't possibly succeed: this refresh token was already refused (V125's marker), or — Jira
  // — the token was issued to a different OAuth app than the one this deployment renews with. A
  // refusal from the provider itself (401/403 on the token endpoint) is recorded the same way, so the
  // same dead refresh token is never sent twice.
  async getIntegrationConnection(
    organizationId: string,
    provider: IntegrationProvider,
    refresh: boolean,
    options: IntegrationConnectionLoadOptions = {}
  ): Promise<Body | null> {
    // disconnected_at IS NULL: a soft-disconnected row (integrationDisconnect) still exists so its
    // historical tickets/mappings stay intact, but must read as "not connected" everywhere.
    const res = await this.db.query(
      "SELECT * FROM integration_connections WHERE organization_id = $1 AND provider = $2 AND disconnected_at IS NULL",
      [organizationId, provider]
    );
    const connection = res.rows[0] as Body | undefined;
    if (!connection) return null;
    // Notion tokens never expire and cannot be refreshed (the row holds an empty refresh_token and a
    // far-future token_expires_at). Returned before any expiry check so a Notion connection can
    // never enter the Jira/Linear renewal below.
    if (provider === "notion") return connection;
    const forced = Boolean(options.rejectedAccessToken);
    // Fast, lock-free path: this is what the overwhelming majority of calls hit, so it stays exactly
    // as cheap as it always was. Only a token actually due for refresh pays for the transaction below.
    if (!refresh || !connection.refresh_token) return connection;
    if (!forced && this.isIntegrationTokenStillValid(connection)) return connection;
    const alreadyRefused = this.refusedRefreshReason(connection);
    if (alreadyRefused) throw new BadRequestException({ error: alreadyRefused });

    // A connection is organization-scoped and can be mapped into several TestPilot projects, so two
    // interactive requests (or an interactive request racing the nightly sync worker's own
    // loadConnection — see integration-sync.client.ts, which applies the identical guard) can see
    // the same expired token at once. Both Linear's and Atlassian's OAuth apps rotate the refresh
    // token on use, so two independent, concurrent refresh calls would have the loser fail on an
    // already-invalidated refresh token. SELECT ... FOR UPDATE serializes them: whichever request
    // gets here first does the one real refresh; the rest block on the row lock, then re-check the
    // now-current row and reuse what the first already wrote.
    //
    // A refusal is returned out of the transaction rather than thrown inside it: throwing would roll
    // back, and the refusal marker has to be written afterwards (recordRefusedRefresh).
    const outcome = await this.db.transaction(async (client): Promise<{ connection: Body | null } | { refused: string; row: Body }> => {
      const locked = await client.query(
        "SELECT * FROM integration_connections WHERE id = $1 AND disconnected_at IS NULL FOR UPDATE",
        [connection.id]
      );
      const current = locked.rows[0] as Body | undefined;
      // Disconnected by a concurrent integrationDisconnect while this request was queued on the
      // lock — must not resurrect a connection the user just told us to drop.
      if (!current) return { connection: null };
      const renewedMeanwhile = forced
        ? String(current.access_token) !== String(options.rejectedAccessToken)
        : this.isIntegrationTokenStillValid(current);
      if (renewedMeanwhile || !current.refresh_token) return { connection: current };
      const refusedNow = this.refusedRefreshReason(current);
      if (refusedNow) return { refused: refusedNow, row: current };

      const { clientId, clientSecret } = this.integrationOAuthConfig(provider);
      const providerLabel: "Jira" | "Linear" = provider === "jira" ? "Jira" : "Linear";
      const refreshToken = decryptSecret(String(current.refresh_token || ""));
      let token: Body;
      try {
        token =
          provider === "jira"
            ? await this.providerTokenFetch<Body>(
              "https://auth.atlassian.com/oauth/token",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken })
              },
              providerLabel
            )
            : await this.providerTokenFetch<Body>(
              // Linear's OAuth token endpoint accepts grant_type=refresh_token the same way Jira's
              // does — the same endpoint (and form-urlencoded shape) integrationCallback already
              // uses for the initial authorization-code exchange. Added because Linear's own OAuth
              // policy now issues short-lived (~24h) access tokens with a rotating refresh token,
              // contradicting this method's former assumption that Linear tokens never expire.
              "https://api.linear.app/oauth/token",
              {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }).toString()
              },
              providerLabel
            );
      } catch (err) {
        // 401/403 from the token endpoint is the provider's final word on this refresh token — record
        // it. Anything else (network, 5xx) is transient and surfaces as-is, unrecorded.
        const status = (err as { providerStatus?: number })?.providerStatus;
        if (status === 401 || status === 403) {
          return {
            refused:
              status === 401
                ? `${providerLabel} needs to be reconnected: ${providerLabel} rejected this deployment's OAuth app credentials when renewing the connection (401). Reconnect ${providerLabel} in workspace settings.`
                : `${providerLabel} needs to be reconnected: ${providerLabel} refused to renew the connection (403) — its authorization was revoked or has already been used. Reconnect ${providerLabel} in workspace settings.`,
            row: current
          };
        }
        throw err;
      }
      const accessToken = String(token.access_token || "");
      const rotatedRefreshToken = String(token.refresh_token || refreshToken);
      const expiresAt = new Date(Date.now() + Number(token.expires_in || 3600) * 1000).toISOString();
      const encryptedAccessToken = encryptSecret(accessToken);
      const encryptedRefreshToken = encryptSecret(rotatedRefreshToken);
      await client.query(
        `UPDATE integration_connections SET access_token = $2, refresh_token = $3, token_expires_at = $4, updated_at = now(),
           auth_error = NULL, auth_error_at = NULL, auth_error_refresh_fingerprint = NULL
         WHERE id = $1`,
        [current.id, encryptedAccessToken, encryptedRefreshToken, expiresAt]
      );
      return {
        connection: {
          ...current,
          access_token: encryptedAccessToken,
          refresh_token: encryptedRefreshToken,
          token_expires_at: expiresAt,
          auth_error: null,
          auth_error_at: null,
          auth_error_refresh_fingerprint: null
        }
      };
    });
    if ("refused" in outcome) {
      await this.recordRefusedRefresh(outcome.row, outcome.refused);
      throw new BadRequestException({ error: outcome.refused });
    }
    return outcome.connection;
  }

  private isIntegrationTokenStillValid(connection: Body): boolean {
    return new Date(connection.token_expires_at).getTime() > Date.now() + 60_000;
  }

  // SHA-256 of the stored (encrypted) refresh_token value — see V125. Never the token itself.
  private refreshTokenFingerprint(storedRefreshToken: unknown): string {
    return createHash("sha256").update(String(storedRefreshToken || "")).digest("hex");
  }

  /** The recorded refusal, if it was for the refresh token this row holds right now (V125). */
  private refusedRefreshReason(connection: Body): string | null {
    if (!connection.auth_error || !connection.auth_error_refresh_fingerprint || !connection.refresh_token) return null;
    return connection.auth_error_refresh_fingerprint === this.refreshTokenFingerprint(connection.refresh_token)
      ? String(connection.auth_error)
      : null;
  }

  // Keyed on the refresh token that was refused: if the row has moved on since (a reconnect, or
  // another deployment renewed it), the WHERE matches nothing and the fresh token is left alone.
  private async recordRefusedRefresh(connection: Body, reason: string): Promise<void> {
    const recorded = await this.db.query(
      `UPDATE integration_connections SET auth_error = $2, auth_error_at = now(), auth_error_refresh_fingerprint = $3
       WHERE id = $1 AND refresh_token = $4`,
      [connection.id, reason, this.refreshTokenFingerprint(connection.refresh_token), connection.refresh_token]
    ).catch((err) => this.logger.warn(`Failed to record refused token refresh for connection ${connection.id}: ${err instanceof Error ? err.message : err}`));
    // Only when this call is what recorded the refusal — a row that has since moved on (a reconnect)
    // matched nothing and is not expired.
    if (recorded && recorded.rowCount) await this.notifyIntegrationAuthExpired(connection);
  }

  // Whether this deployment can keep using the connection, without contacting the provider — what
  // the status endpoints report alongside `connected`, so a connection that exists but can no longer
  // be renewed doesn't read as healthy.
  private integrationConnectionHealth(connection: Body, _provider: IntegrationProvider): { needsReconnect: boolean; authError: string | null } {
    const refused = this.refusedRefreshReason(connection);
    if (refused) return { needsReconnect: true, authError: refused };
    return { needsReconnect: false, authError: null };
  }

  /** Shared fetch+status-check for a provider's OAuth token endpoint — generalizes jiraFetch's
   *  auth-error handling so Linear's token refresh gets the same clean-error treatment. */
  async providerTokenFetch<T = unknown>(url: string, init: RequestInit, providerLabel: "Jira" | "Linear" | "Notion"): Promise<T> {
    const res = await fetch(url, init);
    if (!res.ok) {
      const authError = this.cleanAuthErrorOrNull(providerLabel, res.status);
      if (authError) throw authError;
      const text = await res.text().catch(() => "");
      const failure = new BadRequestException({ error: `${providerLabel} request failed (${res.status}).`, detail: text.slice(0, 500) });
      Object.defineProperty(failure, "providerStatus", { value: res.status, enumerable: false });
      throw failure;
    }
    return (await res.json()) as T;
  }

  // Every connection is OAuth, so Jira is always reached through the api.atlassian.com/ex/jira
  // gateway addressed by cloud_id, never the customer's own site URL.
  jiraBaseUrlAndAuth(connection: Body): { baseUrl: string; headers: Record<string, string> } {
    return {
      baseUrl: `https://api.atlassian.com/ex/jira/${connection.cloud_id}`,
      headers: { Authorization: `Bearer ${decryptSecret(String(connection.access_token || ""))}` }
    };
  }

  linearAuthHeader(connection: Body): string {
    return `Bearer ${decryptSecret(String(connection.access_token || ""))}`;
  }

  // A 401/403 here means the stored token was revoked/expired mid-session — the raw Atlassian/
  // Linear error body is not useful to a user and shouldn't be shown to one; every other status is
  // left with its existing (truncated) detail since those are less common and the detail still
  // helps in support/debugging.
  //
  // The status also rides along on the exception (non-enumerable, so never serialized into a
  // response) for callers that need to tell the two apart — see integrationErrorReason, where a 403
  // on a ticket comment means "no permission", which reconnecting would not fix.
  cleanAuthErrorOrNull(provider: "Jira" | "Linear" | "Notion", status: number): BadRequestException | null {
    if (status !== 401 && status !== 403) return null;
    const error = new BadRequestException({ error: `${provider} access needs to be reconnected — the authorization may have been revoked or expired.` });
    Object.defineProperty(error, "providerStatus", { value: status, enumerable: false });
    return error;
  }

  /** True for exactly the error cleanAuthErrorOrNull produces — used to tell "this connection's
   *  token is dead" apart from any other failure when settling more than one call in parallel. */
  private isReconnectError(err: unknown): boolean {
    return err instanceof BadRequestException && /needs to be reconnected/i.test(String((err.getResponse() as Body)?.error || ""));
  }

  async jiraFetch<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
    return this.providerTokenFetch<T>(url, init, "Jira");
  }

  async linearGraphQL<T = unknown>(authHeader: string, query: string, variables?: Body): Promise<T> {
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) {
      const authError = this.cleanAuthErrorOrNull("Linear", res.status);
      if (authError) throw authError;
      const text = await res.text().catch(() => "");
      throw new BadRequestException({ error: `Linear request failed (${res.status}).`, detail: text.slice(0, 500) });
    }
    const data = (await res.json()) as Body;
    if (data.errors) throw new BadRequestException({ error: "Linear request failed.", detail: JSON.stringify(data.errors).slice(0, 500) });
    return data.data as T;
  }

  // ── Linear-specific mirrors of the Jira project-scoped methods above ──
  // Linear's API is GraphQL (not REST like Jira's) and its unit of work is a "team" rather than a
  // "project" — kept as separate methods/tables rather than forcing a shared shape onto both APIs.

  // Same name collision as jiraStatus() above: this means "is Linear connected for this
  // project", never "what state is issue X in" — for issue status, read `status` off
  // linearSnapshot()'s return value instead.
  async linearStatus(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", false);
    if (!connection) return { connected: false, connectedProjects: [], history: [] };
    const teams = await this.db.query(
      `SELECT id, linear_team_id, linear_team_key, linear_team_name, entity_type, created_at
       FROM linear_project_mappings
       WHERE project_id = $1 AND enabled = true
       ORDER BY linear_team_key`,
      [projectId]
    );
    // Every Linear team/project this TestPilot project has ever been linked to (never deleted, only
    // disabled) — lets the UI offer a "previously linked" source picker instead of that history
    // being reachable only by direct DB inspection.
    const history = await this.db.query(
      `SELECT id, linear_team_id, linear_team_key, linear_team_name, entity_type, created_at
       FROM linear_project_mappings
       WHERE project_id = $1 AND enabled = false
       ORDER BY created_at DESC`,
      [projectId]
    );
    return {
      connected: true,
      ...this.integrationConnectionHealth(connection, "linear"),
      id: connection.id,
      siteUrl: connection.site_url,
      tokenExpiresAt: connection.token_expires_at,
      connectedBy: connection.connected_by,
      createdAt: connection.created_at,
      connectedProjects: teams.rows.map(toCamel),
      history: history.rows.map(toCamel)
    };
  }

  /**
   * Teams AND Projects, merged into one pickable list — Linear's own docs distinguish them (every
   * issue belongs to exactly one Team, mandatory; a Project is optional and can span multiple
   * Teams), and a user's "my project" can genuinely mean either depending on how their workspace is
   * organized, so both are offered rather than forcing one.
   *
   * The two GraphQL calls run via allSettled, not all/Promise.all: a transient failure fetching
   * Projects (rate limit, a future scope restriction) must not blank out Teams too — the picker
   * degrades to whichever half actually came back rather than failing the whole request over one
   * of two independent reads.
   */
  async linearTeams(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", true);
    if (!connection) throw new NotFoundException({ error: "Linear is not connected." });
    const authHeader = this.linearAuthHeader(connection);

    const [teamsResult, projectsResult] = await Promise.allSettled([
      this.linearGraphQL<Body>(authHeader, "query { teams { nodes { id key name } } }"),
      this.linearGraphQL<Body>(authHeader, "query { projects { nodes { id name slugId } } }")
    ]);

    // An expired/revoked token affects the whole connection, not just one of these two queries —
    // surface it immediately rather than quietly degrading to a partial list that would leave the
    // user wondering where their teams/projects went instead of telling them to reconnect.
    for (const result of [teamsResult, projectsResult]) {
      if (result.status === "rejected" && this.isReconnectError(result.reason)) throw result.reason;
    }

    const connected = await this.db.query<{ linear_team_id: string }>(
      "SELECT linear_team_id FROM linear_project_mappings WHERE project_id = $1 AND enabled = true",
      [projectId]
    );
    const connectedIds = new Set(connected.rows.map((row) => String(row.linear_team_id)));

    const entities: Array<{ id: string; key: string; name: string; style: string; connected: boolean; entityType: "team" | "project" }> = [];

    if (teamsResult.status === "fulfilled") {
      for (const team of normalizeJsonArray(teamsResult.value?.teams?.nodes)) {
        const id = String(team.id || "");
        const key = String(team.key || "");
        if (!id || !key) continue;
        entities.push({ id, key, name: String(team.name || key || "Linear team"), style: "", connected: connectedIds.has(id), entityType: "team" });
      }
    } else {
      this.logger.warn(`Linear teams list failed for project ${projectId}: ${teamsResult.reason instanceof Error ? teamsResult.reason.message : teamsResult.reason}`);
    }

    if (projectsResult.status === "fulfilled") {
      for (const project of normalizeJsonArray(projectsResult.value?.projects?.nodes)) {
        const id = String(project.id || "");
        // slugId, not the internal/nullable `identifier` field — Linear Projects have no short key
        // the way Teams do, but slugId is real, non-null, and stable, which is all a "key" needs to
        // be here (it's purely a display token downstream, never a uniqueness/format constraint).
        const key = String(project.slugId || "");
        if (!id || !key) continue;
        entities.push({ id, key, name: String(project.name || key || "Linear project"), style: "", connected: connectedIds.has(id), entityType: "project" });
      }
    } else {
      this.logger.warn(`Linear projects list failed for project ${projectId}: ${projectsResult.reason instanceof Error ? projectsResult.reason.message : projectsResult.reason}`);
    }

    return entities;
  }

  async connectLinearTeams(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", false);
    if (!connection) throw new NotFoundException({ error: "Linear is not connected." });
    const rawItems = normalizeJsonArray(body.projects);
    // Reject a tampered/unknown entityType outright rather than silently coercing it — an omitted
    // value defaults to "team", which is what every pre-existing frontend build already sends and
    // keeps a rolling deploy (new backend, old frontend) working unchanged.
    for (const item of rawItems) {
      if (item.entityType !== undefined && item.entityType !== "team" && item.entityType !== "project") {
        throw new BadRequestException({ error: `Unknown Linear entity type: ${item.entityType}` });
      }
    }
    const teams = rawItems
      .map((team) => ({
        id: String(team.id || "").trim(),
        key: String(team.key || "").trim(),
        name: String(team.name || team.key || "").trim(),
        entityType: team.entityType === "project" ? "project" : "team"
      }))
      .filter((team) => team.id && team.key);
    // One Linear team/project per TestPilot project — same invariant as Jira above.
    if (teams.length > 1) throw new BadRequestException({ error: "Link one Linear team or project at a time to this project." });

    const [team] = teams;
    try {
      await this.db.transaction(async (client) => {
        await client.query("UPDATE linear_project_mappings SET enabled = false WHERE project_id = $1 AND enabled = true", [projectId]);
        if (!team) return;
        await client.query(
          `INSERT INTO linear_project_mappings (integration_connection_id, project_id, linear_team_id, linear_team_key, linear_team_name, entity_type)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (integration_connection_id, linear_team_id, project_id) DO UPDATE SET
             linear_team_key = EXCLUDED.linear_team_key,
             linear_team_name = EXCLUDED.linear_team_name,
             entity_type = EXCLUDED.entity_type,
             enabled = true`,
          [connection.id, projectId, team.id, team.key, team.name, team.entityType]
        );
      });
    } catch (error) {
      // idx_linear_project_mappings_one_per_project (partial unique on project_id WHERE enabled=true)
      // rejects a second concurrent save-mapping request for this project — a double-click or two
      // tabs racing this same endpoint. Translate the raw DB conflict into the same message the UI
      // already renders for any 409 (lib/api.ts's genericStatusMessage) instead of a raw 500.
      if ((error as { code?: string })?.code === "23505") {
        throw new ConflictException({ error: "This project's Linear link was just changed by another action. Reload and try again." });
      }
      throw error;
    }
    return { linked: team ? 1 : 0 };
  }

  async syncLinear(userId: string | null | undefined, projectId: string) {
    return this.startIntegrationSync(userId, projectId, "linear");
  }

  async linearTickets(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const limit = pageNumber(query.limit, 25, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const search = String(query.search || "").trim();
    const filters = ["project_id = $1"];
    const values: any[] = [projectId];
    // See jiraTickets' identical comment: default scope is the currently mapped team/project only;
    // remoteId opts into a specific past mapping from the "history" list instead.
    const remoteId = String(query.remoteId || "").trim();
    if (remoteId) {
      values.push(remoteId);
      filters.push(`mapped_remote_id = $${values.length}`);
    } else {
      filters.push(
        `mapped_remote_id = (SELECT linear_team_id FROM linear_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)`
      );
    }
    if (search) {
      values.push(`%${search}%`);
      filters.push(`(linear_issue_key ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    if (query.issueType) {
      values.push(String(query.issueType));
      filters.push(`issue_type = $${values.length}`);
    }
    if (query.status) {
      values.push(String(query.status));
      filters.push(`status = $${values.length}`);
    }
    if (query.coverage === "covered" || query.coverage === "uncovered") {
      const exists = `EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = linear_tickets.project_id AND t.linear_issue_key = linear_tickets.linear_issue_key AND ${LegacyService.countedTestcase("t")})`;
      filters.push(query.coverage === "covered" ? exists : `NOT ${exists}`);
    }
    const count = await this.db.query(`SELECT COUNT(*)::int AS count FROM linear_tickets WHERE ${filters.join(" AND ")}`, values);
    values.push(limit, offset);
    const res = await this.db.query(
      `SELECT * FROM linear_tickets
       WHERE ${filters.join(" AND ")}
       ORDER BY linear_updated_at DESC NULLS LAST, synced_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { list: res.rows.map(toCamel), total: count.rows[0]?.count ?? 0 };
  }

  // Merged view for the Requirements page's "All Sources" tab — UNION ALL over jira_tickets and
  // linear_tickets into one shape (source discriminator + shared coverage flag), sharing one
  // pagination/search/filter pass instead of stitching two independently-paginated lists client-side.
  async allTickets(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const limit = pageNumber(query.limit, 25, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const search = String(query.search || "").trim();
    const combined = `
      SELECT id, 'jira' AS source, jira_issue_key AS key, jira_issue_key AS external_id, summary, description, issue_type, status, priority,
             assignee, reporter, labels, jira_created_at AS created_at, jira_updated_at AS updated_at,
             jira_url AS url, synced_at,
             EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = jira_tickets.project_id AND t.jira_issue_key = jira_tickets.jira_issue_key AND ${LegacyService.countedTestcase("t")}) AS has_coverage
      FROM jira_tickets
      WHERE project_id = $1
        AND mapped_remote_id = (SELECT jira_project_id FROM jira_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)
      UNION ALL
      SELECT id, 'linear' AS source, linear_issue_key AS key, linear_issue_key AS external_id, summary, description, issue_type, status, priority,
             assignee, reporter, labels, linear_created_at AS created_at, linear_updated_at AS updated_at,
             linear_url AS url, synced_at,
             EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = linear_tickets.project_id AND t.linear_issue_key = linear_tickets.linear_issue_key AND ${LegacyService.countedTestcase("t")}) AS has_coverage
      FROM linear_tickets
      WHERE project_id = $1
        AND mapped_remote_id = (SELECT linear_team_id FROM linear_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)
      UNION ALL
      -- external_id is the full Notion page id: a test case links to a Notion page by that, not by the short display key.
      SELECT id, 'notion' AS source, notion_page_key AS key, notion_page_id AS external_id, summary, description, issue_type, status, priority,
             assignee, reporter, labels, notion_created_at AS created_at, notion_updated_at AS updated_at,
             notion_url AS url, synced_at,
             EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = notion_pages.project_id AND t.notion_page_id = notion_pages.notion_page_id AND ${LegacyService.countedTestcase("t")}) AS has_coverage
      FROM notion_pages
      WHERE project_id = $1 AND archived = false
        AND mapped_remote_id = (SELECT notion_database_id FROM notion_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)
    `;
    const filters: string[] = [];
    const values: any[] = [projectId];
    if (search) {
      values.push(`%${search}%`);
      filters.push(`(key ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    if (query.issueType) {
      values.push(String(query.issueType));
      filters.push(`issue_type = $${values.length}`);
    }
    if (query.status) {
      values.push(String(query.status));
      filters.push(`status = $${values.length}`);
    }
    if (query.coverage === "covered" || query.coverage === "uncovered") {
      filters.push(`has_coverage = ${query.coverage === "covered"}`);
    }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const count = await this.db.query(`SELECT COUNT(*)::int AS count FROM (${combined}) combined ${where}`, values);
    values.push(limit, offset);
    const res = await this.db.query(
      `SELECT * FROM (${combined}) combined
       ${where}
       ORDER BY updated_at DESC NULLS LAST, synced_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { list: res.rows.map(toCamel), total: count.rows[0]?.count ?? 0 };
  }

  // Coverage/type/status aggregates for the Requirements page's stat strip + filter dropdown
  // options. Type/status are free-text synced verbatim from Jira/Linear (no fixed enum), so option
  // lists are derived from what's actually in the project rather than a hardcoded set.
  async requirementsSummary(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const bySource = async (
      table: "jira_tickets" | "linear_tickets" | "notion_pages",
      keyColumn: "jira_issue_key" | "linear_issue_key" | "notion_page_id",
      mappingTable: "jira_project_mappings" | "linear_project_mappings" | "notion_project_mappings",
      remoteIdColumn: "jira_project_id" | "linear_team_id" | "notion_database_id"
    ) => {
      // Same "scope to the currently mapped entity only" rule as jiraTickets/linearTickets/
      // allTickets, so the stat strip and filter dropdowns never count tickets from a
      // since-switched-away-from project/team alongside the current one.
      const scope = `project_id = $1 AND mapped_remote_id = (SELECT ${remoteIdColumn} FROM ${mappingTable} WHERE project_id = $1 AND enabled = true LIMIT 1)${table === "notion_pages" ? " AND archived = false" : ""}`;
      const stats = await this.db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM testcases t WHERE t.project_id = src.project_id AND t.${keyColumn} = src.${keyColumn} AND ${LegacyService.countedTestcase("t")}
                ))::int AS covered
         FROM ${table} src WHERE ${scope}`,
        [projectId]
      );
      const types = await this.db.query(`SELECT DISTINCT issue_type FROM ${table} WHERE ${scope} AND issue_type <> '' ORDER BY issue_type`, [projectId]);
      const statuses = await this.db.query(`SELECT DISTINCT status FROM ${table} WHERE ${scope} AND status <> '' ORDER BY status`, [projectId]);
      const total = stats.rows[0]?.total ?? 0;
      const covered = stats.rows[0]?.covered ?? 0;
      return {
        total,
        covered,
        uncovered: total - covered,
        types: types.rows.map((r) => r.issue_type as string),
        statuses: statuses.rows.map((r) => r.status as string)
      };
    };
    const [jira, linear, notion, manualStats] = await Promise.all([
      bySource("jira_tickets", "jira_issue_key", "jira_project_mappings", "jira_project_id"),
      bySource("linear_tickets", "linear_issue_key", "linear_project_mappings", "linear_team_id"),
      bySource("notion_pages", "notion_page_id", "notion_project_mappings", "notion_database_id"),
      this.db.query<{ total: number; covered: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM testcase_manual_requirements tmr
                  JOIN testcases t ON t.id = tmr.testcase_id
                  WHERE tmr.requirement_id = mr.id AND ${LegacyService.countedTestcase("t")}
                ))::int AS covered
         FROM manual_requirements mr
         WHERE mr.project_id = $1 AND mr.deleted_at IS NULL`,
        [projectId]
      )
    ]);
    const manualTotal = manualStats.rows[0]?.total ?? 0;
    const manualCovered = manualStats.rows[0]?.covered ?? 0;
    const manual = {
      total: manualTotal,
      covered: manualCovered,
      uncovered: manualTotal - manualCovered,
      types: [] as string[],
      statuses: ["Draft", "In Review", "Approved", "Deprecated"]
    };
    const all = {
      total: jira.total + linear.total + notion.total,
      covered: jira.covered + linear.covered + notion.covered,
      uncovered: jira.uncovered + linear.uncovered + notion.uncovered,
      types: Array.from(new Set([...jira.types, ...linear.types, ...notion.types])).sort(),
      statuses: Array.from(new Set([...jira.statuses, ...linear.statuses, ...notion.statuses])).sort()
    };
    return { all, jira, linear, notion, manual };
  }

  private async nextManualReqKey(projectId: string): Promise<string> {
    const res = await this.db.query<{ req_key: string }>(
      `SELECT req_key FROM manual_requirements WHERE project_id = $1 AND deleted_at IS NULL`,
      [projectId]
    );
    let maxNum = 0;
    for (const row of res.rows) {
      const m = /^REQ-MANUAL-(\d+)$/i.exec(row.req_key.trim());
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return `REQ-MANUAL-${String(maxNum + 1).padStart(3, "0")}`;
  }

  async listManualRequirements(projectId: string, userId: string | null | undefined, query: Body = {}) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const filters = ["mr.project_id = $1", "mr.deleted_at IS NULL"];
    const values: unknown[] = [projectId];
    if (query.status) {
      values.push(String(query.status));
      filters.push(`mr.status = $${values.length}`);
    }
    if (query.priority) {
      values.push(String(query.priority));
      filters.push(`mr.priority = $${values.length}`);
    }
    if (query.search) {
      values.push(`%${String(query.search).trim()}%`);
      filters.push(
        `(mr.req_key ILIKE $${values.length} OR mr.title ILIKE $${values.length} OR mr.module ILIKE $${values.length} OR mr.source_doc ILIKE $${values.length})`
      );
    }

    const res = await this.db.query(
      `SELECT mr.*,
              COALESCE(
                (SELECT json_agg(
                  json_build_object(
                    'id', t.id,
                    'externalId', t.external_id,
                    'title', t.title,
                    'status', t.status,
                    'priority', t.priority
                  ) ORDER BY t.created_at ASC, t.id ASC
                )
                FROM testcase_manual_requirements tmr
                JOIN testcases t ON t.id = tmr.testcase_id
                WHERE tmr.requirement_id = mr.id AND ${LegacyService.countedTestcase("t")}),
                '[]'::json
              ) AS linked_test_cases
       FROM manual_requirements mr
       WHERE ${filters.join(" AND ")}
       ORDER BY mr.created_at ASC, mr.id ASC`,
      values
    );
    return { list: res.rows.map(toCamel) };
  }

  async createManualRequirement(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const title = String(body.title ?? "").trim();
    if (!title) throw new BadRequestException({ error: "Requirement title is required" });
    const reqKey = String(body.reqKey ?? "").trim() || (await this.nextManualReqKey(projectId));
    const description = String(body.description ?? "").trim();
    const moduleName = String(body.module ?? "").trim();
    const sourceDoc = String(body.sourceDoc ?? "").trim();
    const priority = String(body.priority ?? "Medium").trim() || "Medium";
    const status = String(body.status ?? "Approved").trim() || "Approved";

    try {
      const res = await this.db.query(
        `INSERT INTO manual_requirements
           (project_id, req_key, title, description, module, source_doc, priority, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [projectId, reqKey, title, description, moduleName, sourceDoc, priority, status, uid]
      );
      const created = toCamel(res.rows[0]);
      void this.legacy.logProjectActivity(projectId, uid, "created", "manual_requirement", created.id, `${reqKey} — ${title}`, {
        priority,
        status,
      });
      return { requirement: { ...created, linkedTestCases: [] } };
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new ConflictException({ error: `Requirement ID "${reqKey}" already exists in this project` });
      }
      throw err;
    }
  }

  async updateManualRequirement(projectId: string, requirementId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(requirementId)) throw new NotFoundException({ error: "Requirement not found" });
    const title = body.title !== undefined ? String(body.title).trim() : null;
    if (title !== null && !title) throw new BadRequestException({ error: "Requirement title is required" });
    const reqKey = body.reqKey !== undefined ? String(body.reqKey).trim() : null;
    if (reqKey !== null && !reqKey) throw new BadRequestException({ error: "Requirement ID cannot be empty" });

    try {
      const res = await this.db.query(
        `UPDATE manual_requirements
         SET req_key = COALESCE($3, req_key),
             title = COALESCE($4, title),
             description = COALESCE($5, description),
             module = COALESCE($6, module),
             source_doc = COALESCE($7, source_doc),
             priority = COALESCE($8, priority),
             status = COALESCE($9, status),
             updated_at = now()
         WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL
         RETURNING *`,
        [
          requirementId,
          projectId,
          reqKey,
          title,
          body.description !== undefined ? String(body.description) : null,
          body.module !== undefined ? String(body.module) : null,
          body.sourceDoc !== undefined ? String(body.sourceDoc) : null,
          body.priority !== undefined ? String(body.priority) : null,
          body.status !== undefined ? String(body.status) : null
        ]
      );
      if (!res.rows[0]) throw new NotFoundException({ error: "Requirement not found" });
      const updated = toCamel(res.rows[0]);
      void this.legacy.logProjectActivity(
        projectId,
        uid,
        "updated",
        "manual_requirement",
        requirementId,
        `${updated.reqKey} — ${updated.title}`,
        { status: updated.status, priority: updated.priority }
      );
      return { requirement: updated };
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new ConflictException({ error: `Requirement ID "${reqKey}" already exists in this project` });
      }
      throw err;
    }
  }

  async deleteManualRequirement(projectId: string, requirementId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(requirementId)) throw new NotFoundException({ error: "Requirement not found" });
    const res = await this.db.query<{ req_key: string; title: string }>(
      `UPDATE manual_requirements SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL
       RETURNING req_key, title`,
      [requirementId, projectId]
    );
    if (!res.rowCount) throw new NotFoundException({ error: "Requirement not found" });
    const row = res.rows[0];
    void this.legacy.logProjectActivity(
      projectId,
      uid,
      "deleted",
      "manual_requirement",
      requirementId,
      `${row.req_key} — ${row.title}`,
      {}
    );
    return { deleted: true };
  }

  async linkManualRequirementTestCases(
    projectId: string,
    requirementId: string,
    userId: string | null | undefined,
    body: Body
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(requirementId)) throw new NotFoundException({ error: "Requirement not found" });
    const exists = await this.db.query<{ id: string; req_key: string; title: string }>(
      `SELECT id, req_key, title FROM manual_requirements WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`,
      [requirementId, projectId]
    );
    if (!exists.rows[0]) throw new NotFoundException({ error: "Requirement not found" });

    const testcaseIds = Array.isArray(body.testcaseIds)
      ? body.testcaseIds.filter((id: unknown): id is string => typeof id === "string" && isUuid(id))
      : [];
    if (testcaseIds.length === 0) return { linked: 0 };

    const validRes = await this.db.query<{ id: string }>(
      `SELECT id FROM testcases WHERE project_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [projectId, testcaseIds]
    );
    for (const row of validRes.rows) {
      await this.db.query(
        `INSERT INTO testcase_manual_requirements (project_id, requirement_id, testcase_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (requirement_id, testcase_id) DO NOTHING`,
        [projectId, requirementId, row.id]
      );
    }
    if (validRes.rows.length > 0) {
      const reqRow = exists.rows[0];
      void this.legacy.logProjectActivity(
        projectId,
        uid,
        "updated",
        "manual_requirement",
        requirementId,
        `${reqRow.req_key} — ${reqRow.title}`,
        { reason: `Linked ${validRes.rows.length} test case(s)` }
      );
    }
    return { linked: validRes.rows.length };
  }

  async unlinkManualRequirementTestCase(
    projectId: string,
    requirementId: string,
    testcaseId: string,
    userId: string | null | undefined
  ) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(requirementId) || !isUuid(testcaseId)) throw new NotFoundException({ error: "Link not found" });
    await this.db.query(
      `DELETE FROM testcase_manual_requirements
       WHERE project_id = $1 AND requirement_id = $2 AND testcase_id = $3`,
      [projectId, requirementId, testcaseId]
    );
    void this.legacy.logProjectActivity(
      projectId,
      uid,
      "updated",
      "manual_requirement",
      requirementId,
      requirementId,
      { reason: "Unlinked a test case" }
    );
    return { deleted: true };
  }

  async linearComment(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", true);
    if (!connection) throw new NotFoundException({ error: "Linear is not connected." });
    const issueKey = String(body.issueKey || body.linearIssueKey || "").trim();
    const comment = String(body.comment || body.body || "").trim();
    if (!issueKey || !comment) throw new BadRequestException({ error: "Linear issue key and comment are required." });
    await this.linearCreateComment(connection, issueKey, comment);
    return { ok: true };
  }

  // Internal counterpart of linearComment for callers that have already authorized — see
  // jiraPostComment. `body` is markdown, which Linear renders. Returns Linear's comment id.
  async linearPostComment(projectId: string, issueKey: string, body: string): Promise<string | null> {
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", true);
    if (!connection) throw new NotFoundException({ error: "Linear is not connected." });
    // Same single forced renewal on a 401 as jiraPostComment.
    let created: { success: boolean; id: string | null };
    try {
      created = await this.linearCreateComment(connection, issueKey, body);
    } catch (err) {
      if ((err as { providerStatus?: number })?.providerStatus !== 401) throw err;
      const renewed = await this.getIntegrationConnection(organizationId, "linear", true, { rejectedAccessToken: String(connection.access_token) });
      if (!renewed || String(renewed.access_token) === String(connection.access_token)) throw err;
      created = await this.linearCreateComment(renewed, issueKey, body);
    }
    if (!created.success) throw new BadRequestException({ error: "Linear did not accept the comment." });
    return created.id;
  }

  private async linearCreateComment(connection: Body, issueKey: string, body: string): Promise<{ success: boolean; id: string | null }> {
    const linearAuthHeader = this.linearAuthHeader(connection);
    const lookup = await this.linearGraphQL<Body>(linearAuthHeader, "query Issue($id: String!) { issue(id: $id) { id } }", { id: issueKey });
    const issueId = lookup?.issue?.id || issueKey;
    const result = await this.linearGraphQL<Body>(
      linearAuthHeader,
      "mutation CreateComment($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success comment { id } } }",
      { issueId, body }
    );
    return { success: result?.commentCreate?.success === true, id: result?.commentCreate?.comment?.id ? String(result.commentCreate.comment.id) : null };
  }

  // Live search against Linear (not the linear_tickets sync cache) — same rationale as jiraSearchIssues.
  async linearSearchIssues(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "linear", true);
    if (!connection) throw new NotFoundException({ error: "Linear is not connected." });
    const mappings = await this.db.query(
      "SELECT linear_team_id, entity_type FROM linear_project_mappings WHERE project_id = $1 AND integration_connection_id = $2 AND enabled = true",
      [projectId, connection.id]
    );
    // linear_team_id holds a Project id when entity_type = 'project' (V95), and Linear only resolves
    // an id under the root field of its own kind — a Project id sent to team(id:) is "Entity not
    // found: Team". Same per-mapping choice as IntegrationSyncClient.fetchLinearTickets.
    const entities = mappings.rows
      .map((row) => ({ id: String(row.linear_team_id || ""), rootField: row.entity_type === "project" ? "project" : "team" }))
      .filter((entity) => entity.id);
    if (!entities.length) return { list: [] };

    const search = String(query.search || query.q || "").trim();
    const linearAuthHeader = this.linearAuthHeader(connection);
    const results: Body[] = [];
    for (const entity of entities) {
      const data = await this.linearGraphQL<Body>(
        linearAuthHeader,
        `query EntityIssues($id: String!, $filter: IssueFilter) {
           entity: ${entity.rootField}(id: $id) {
             issues(first: 20, orderBy: updatedAt, filter: $filter) {
               nodes { id identifier title url state { name } }
             }
           }
         }`,
        { id: entity.id, filter: search ? { title: { containsIgnoreCase: search } } : null }
      );
      for (const issue of normalizeJsonArray(data?.entity?.issues?.nodes)) {
        results.push({
          provider: "LINEAR",
          key: String(issue.identifier || ""),
          summary: String(issue.title || ""),
          status: String(issue.state?.name || ""),
          url: String(issue.url || "")
        });
      }
    }
    return { list: results.slice(0, 20) };
  }

  // ── Notion-specific mirrors of the Linear project-scoped methods above ──
  // Notion's unit of work is a DATABASE (a table of pages): a TestPilot project maps to one database and
  // its pages are mirrored as tickets (notion_pages). Test cases link to a page by its full id
  // (testcases.notion_page_id); the short "notion:xxxxxxxx" key is a display label only.

  // One Notion call with the connection's token. A NotionApiError becomes the BadRequestException
  // shape every other provider call here throws, carrying the HTTP status as a non-enumerable
  // `providerStatus` (see cleanAuthErrorOrNull) and a plain-language cause as `error`.
  async notionFetch<T = unknown>(
    connection: Body,
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    what: "database" | "page" | "content" = "content"
  ): Promise<T> {
    try {
      return await notionRequest<T>(decryptSecret(String(connection.access_token || "")), method, path, body);
    } catch (err) {
      if (!(err instanceof NotionApiError)) throw err;
      const error = new BadRequestException({ error: describeNotionError(err, what) });
      Object.defineProperty(error, "providerStatus", { value: err.status, enumerable: false });
      throw error;
    }
  }

  // Notion ids arrive dashed or compact. Canonicalised to the dashed form (what the API returns and
  // what the sync stores) and rejected otherwise, so nothing but a UUID ever reaches a request path.
  private normalizeNotionId(raw: unknown): string | null {
    const compact = String(raw ?? "").trim().replace(/-/g, "").toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(compact)) return null;
    return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
  }

  // Same name collision as jiraStatus()/linearStatus(): connection status, not page status.
  async notionStatus(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) return { connected: false, connectedProjects: [], history: [] };
    const databases = await this.db.query(
      `SELECT id, notion_database_id, notion_database_name, created_at
       FROM notion_project_mappings
       WHERE project_id = $1 AND enabled = true
       ORDER BY notion_database_name`,
      [projectId]
    );
    // Every database this TestPilot project has ever been linked to (never deleted, only disabled).
    const history = await this.db.query(
      `SELECT id, notion_database_id, notion_database_name, created_at
       FROM notion_project_mappings
       WHERE project_id = $1 AND enabled = false
       ORDER BY created_at DESC`,
      [projectId]
    );
    return {
      connected: true,
      ...this.integrationConnectionHealth(connection, "notion"),
      id: connection.id,
      siteUrl: connection.site_url,
      tokenExpiresAt: connection.token_expires_at,
      connectedBy: connection.connected_by,
      createdAt: connection.created_at,
      connectedProjects: databases.rows.map(toCamel),
      history: history.rows.map(toCamel)
    };
  }

  /**
   * Every database the TestPilot integration has been shared with (Notion's search only returns content
   * the integration can see), as a pickable list. A workspace with nothing shared yields [], not an
   * error: the picker shows its own "share a database with the integration" hint.
   */
  async notionDatabases(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) throw new NotFoundException({ error: "Notion is not connected." });

    const found: Body[] = [];
    let cursor: string | undefined;
    // Bounded: 20 pages of 100 is far past any realistic number of databases shared with one integration.
    for (let page = 0; page < 20; page++) {
      const data: Body = await this.notionFetch<Body>(connection, "POST", "/search", {
        filter: { property: "object", value: "database" },
        page_size: NOTION_PAGE_SIZE,
        ...(cursor ? { start_cursor: cursor } : {})
      });
      found.push(...normalizeJsonArray(data.results));
      if (!data.has_more || !data.next_cursor) break;
      cursor = String(data.next_cursor);
    }

    const connected = await this.db.query<{ notion_database_id: string }>(
      "SELECT notion_database_id FROM notion_project_mappings WHERE project_id = $1 AND enabled = true",
      [projectId]
    );
    const connectedIds = new Set(connected.rows.map((row) => String(row.notion_database_id)));
    return found
      .filter((database) => database.id && database.archived !== true && database.in_trash !== true)
      .map((database) => {
        const id = String(database.id);
        return {
          id,
          name: normalizeJsonArray(database.title).map((part) => String(part.plain_text || "")).join("").trim() || "Untitled database",
          url: String(database.url || ""),
          connected: connectedIds.has(id)
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async connectNotionDatabase(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) throw new NotFoundException({ error: "Notion is not connected." });

    // An explicit JSON null unlinks (disables the current mapping, like an empty Linear request); a
    // missing or blank databaseId is a mistake and is rejected.
    const unlink = body.databaseId === null;
    let database: { id: string; name: string } | null = null;
    if (!unlink) {
      const id = this.normalizeNotionId(body.databaseId);
      if (!id) throw new BadRequestException({ error: "A valid Notion databaseId is required." });
      // Confirms the database exists and is shared with the integration right now (a 404 here is the
      // "not shared" message, not a mapping that fails later at sync time), and supplies the name
      // when the caller did not send one.
      const remote = await this.notionFetch<Body>(connection, "GET", `/databases/${id}`, undefined, "database");
      const remoteName = normalizeJsonArray(remote.title).map((part) => String(part.plain_text || "")).join("").trim();
      database = { id, name: String(body.databaseName || "").trim() || remoteName || "Untitled database" };
    }

    // One database per TestPilot project, same invariant as Jira and Linear. Disabled, never deleted, so
    // the outgoing mapping's pages and mirrored documents stay valid and re-linking restores them.
    try {
      await this.db.transaction(async (client) => {
        await client.query("UPDATE notion_project_mappings SET enabled = false WHERE project_id = $1 AND enabled = true", [projectId]);
        if (!database) return;
        await client.query(
          `INSERT INTO notion_project_mappings (integration_connection_id, project_id, notion_database_id, notion_database_name)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (integration_connection_id, notion_database_id, project_id) DO UPDATE SET
             notion_database_name = EXCLUDED.notion_database_name,
             enabled = true`,
          [connection.id, projectId, database.id, database.name.slice(0, 512)]
        );
      });
    } catch (error) {
      // idx_notion_project_mappings_one_per_project rejects a second concurrent save for this project
      // (a double-click or two tabs); answer with the same 409 Jira and Linear give.
      if ((error as { code?: string })?.code === "23505") {
        throw new ConflictException({ error: "This project's Notion link was just changed by another action. Reload and try again." });
      }
      throw error;
    }
    return { linked: database ? 1 : 0 };
  }

  async syncNotion(userId: string | null | undefined, projectId: string) {
    return this.startIntegrationSync(userId, projectId, "notion");
  }

  async notionPages(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const limit = pageNumber(query.limit, 25, 0, 100);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const search = String(query.search || "").trim();
    // Archived/trashed pages are kept for history but never listed.
    const filters = ["project_id = $1", "archived = false"];
    const values: any[] = [projectId];
    // Default scope is the currently mapped database only; remoteId opts into a past mapping.
    const remoteId = String(query.remoteId || "").trim();
    if (remoteId) {
      values.push(remoteId);
      filters.push(`mapped_remote_id = $${values.length}`);
    } else {
      filters.push(`mapped_remote_id = (SELECT notion_database_id FROM notion_project_mappings WHERE project_id = $1 AND enabled = true LIMIT 1)`);
    }
    if (search) {
      values.push(`%${search}%`);
      filters.push(`(notion_page_key ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    if (query.issueType) {
      values.push(String(query.issueType));
      filters.push(`issue_type = $${values.length}`);
    }
    if (query.status) {
      values.push(String(query.status));
      filters.push(`status = $${values.length}`);
    }
    if (query.coverage === "covered" || query.coverage === "uncovered") {
      const exists = `EXISTS (SELECT 1 FROM testcases t WHERE t.project_id = notion_pages.project_id AND t.notion_page_id = notion_pages.notion_page_id AND ${LegacyService.countedTestcase("t")})`;
      filters.push(query.coverage === "covered" ? exists : `NOT ${exists}`);
    }
    const count = await this.db.query(`SELECT COUNT(*)::int AS count FROM notion_pages WHERE ${filters.join(" AND ")}`, values);
    values.push(limit, offset);
    const res = await this.db.query(
      `SELECT * FROM notion_pages
       WHERE ${filters.join(" AND ")}
       ORDER BY notion_updated_at DESC NULLS LAST, synced_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { list: res.rows.map(toCamel), total: count.rows[0]?.count ?? 0 };
  }

  async notionComment(projectId: string, userId: string | null | undefined, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) throw new NotFoundException({ error: "Notion is not connected." });
    const pageId = this.normalizeNotionId(body.pageId || body.notionPageId || body.issueKey);
    const comment = String(body.comment || body.body || "").trim();
    if (!pageId || !comment) throw new BadRequestException({ error: "Notion page id and comment are required." });
    await this.notionCreateComment(connection, pageId, comment);
    return { ok: true };
  }

  // Internal counterpart of notionComment for callers that have already authorized (the Zyra ticket
  // auto-comment). `body` is the markdown the comment builder produces. Returns Notion's comment id.
  async notionPostComment(projectId: string, pageId: string, body: string): Promise<string | null> {
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) throw new NotFoundException({ error: "Notion is not connected." });
    const id = this.normalizeNotionId(pageId);
    if (!id) throw new BadRequestException({ error: "This test case's Notion page id is not valid." });
    return this.notionCreateComment(connection, id, body);
  }

  private async notionCreateComment(connection: Body, pageId: string, markdown: string): Promise<string | null> {
    // A comment holds at most 100 rich_text elements, so a long list goes out as several comments in
    // order, each still formatted. The first one's id is what the caller records.
    let firstId: string | null = null;
    for (const richText of markdownToNotionCommentBodies(markdown, NOTION_RICH_TEXT_LIMIT)) {
      const created = await this.notionFetch<Body>(connection, "POST", "/comments", { parent: { page_id: pageId }, rich_text: richText }, "page");
      if (!firstId && created?.id) firstId = String(created.id);
    }
    return firstId;
  }

  // Live search inside the mapped database (not the notion_pages sync cache), like linearSearchIssues.
  async notionSearchPages(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const organizationId = await this.projectOrganizationId(projectId);
    const connection = await this.getIntegrationConnection(organizationId, "notion", false);
    if (!connection) throw new NotFoundException({ error: "Notion is not connected." });
    const mappings = await this.db.query(
      "SELECT notion_database_id FROM notion_project_mappings WHERE project_id = $1 AND integration_connection_id = $2 AND enabled = true",
      [projectId, connection.id]
    );
    const databaseId = mappings.rows[0]?.notion_database_id ? String(mappings.rows[0].notion_database_id) : "";
    if (!databaseId) return { list: [] };

    const search = String(query.search || query.q || "").trim();
    const request: Body = { page_size: 20, sorts: [{ timestamp: "last_edited_time", direction: "descending" }] };
    if (search) {
      // A title filter needs the title property's name, which is whatever the database calls it.
      const schema = await this.notionFetch<Body>(connection, "GET", `/databases/${encodeURIComponent(databaseId)}`, undefined, "database");
      const titleName = Object.entries((schema.properties || {}) as Body).find(([, prop]) => (prop as Body)?.type === "title")?.[0];
      if (titleName) request.filter = { property: titleName, title: { contains: search } };
    }
    const data = await this.notionFetch<Body>(connection, "POST", `/databases/${encodeURIComponent(databaseId)}/query`, request, "database");
    // Pages already synced show their project key (MYN-1); one not synced yet falls back to the short id.
    const results = normalizeJsonArray(data.results);
    const stored = await this.db.query(
      "SELECT notion_page_id, notion_page_key FROM notion_pages WHERE project_id = $1 AND notion_page_id = ANY($2::text[])",
      [projectId, results.map((page) => String(page.id || ""))]
    ).catch(() => ({ rows: [] as any[] }));
    const storedKeys = new Map<string, string>(stored.rows.map((row: any) => [String(row.notion_page_id), String(row.notion_page_key)]));
    return {
      list: results.map((page) => ({
        provider: "NOTION",
        key: storedKeys.get(String(page.id || "")) || notionPageKey(String(page.id || "")),
        pageId: String(page.id || ""),
        summary: notionPageTitle(page.properties),
        status: notionTicketFields(page.properties).status,
        url: String(page.url || "")
      }))
    };
  }

  // Cache-only, like linearSnapshot: reads notion_pages, never calls Notion. `keys` are page ids.
  async notionSnapshot(projectId: string, pageIds: string[]): Promise<Array<{ id: string; key: string; summary: string; description: string; status: string }>> {
    const selected = Array.from(new Set(pageIds.map((id) => id.trim()).filter(Boolean)));
    if (!selected.length) return [];
    const res = await this.db.query(
      `SELECT notion_page_id, notion_page_key, summary, description, status, properties_json FROM notion_pages
       WHERE project_id = $1 AND notion_page_id = ANY($2::text[])`,
      [projectId, selected]
    ).catch(() => ({ rows: [] as any[] }));
    const byId = new Map<string, { id: string; key: string; summary: string; description: string; status: string }>(
      res.rows.map((row) => [
        String(row.notion_page_id),
        {
          id: String(row.notion_page_id),
          key: String(row.notion_page_key),
          summary: String(row.summary || ""),
          // Properties first (status, owner, dates), then the page body, the same order the mirrored document uses.
          description: [notionPropertiesMarkdown(row.properties_json), String(row.description || "").trim()].filter(Boolean).join("\n\n"),
          status: String(row.status || "")
        }
      ])
    );
    return selected.map((id) => byId.get(id) || {
      id,
      key: notionPageKey(id),
      summary: "Selected Notion page",
      description: "Page details were not available from the local cache, but the selected page was included for Zyra context.",
      status: ""
    });
  }

  // Page id -> display key for human-facing Zyra text: the stored "<database> <n>" key of a synced page,
  // the short id-derived label for one that is not cached.
  async notionKeysByPageId(projectId: string, pageIds: string[]): Promise<Map<string, string>> {
    const ids = Array.from(new Set(pageIds.map(String).filter(Boolean)));
    const keys = new Map<string, string>(ids.map((id) => [id, notionPageKey(id)]));
    if (!ids.length) return keys;
    const res = await this.db
      .query<{ notion_page_id: string; notion_page_key: string }>(
        "SELECT notion_page_id, notion_page_key FROM notion_pages WHERE project_id = $1 AND notion_page_id = ANY($2::text[])",
        [projectId, ids]
      )
      .catch(() => ({ rows: [] as Array<{ notion_page_id: string; notion_page_key: string }> }));
    for (const row of res.rows) if (row.notion_page_key) keys.set(String(row.notion_page_id), String(row.notion_page_key));
    return keys;
  }

  // A page's title for human-facing text (ticket comments, task activity); the id when it is not cached.
  async notionPageLabel(projectId: string, pageId: string): Promise<string> {
    const res = await this.db
      .query<{ summary: string }>("SELECT summary FROM notion_pages WHERE project_id = $1 AND notion_page_id = $2 LIMIT 1", [projectId, pageId])
      .catch(() => ({ rows: [] as Array<{ summary: string }> }));
    return String(res.rows[0]?.summary || "").trim() || pageId;
  }

  // Archive-sweep lookup for a test case linked to a Notion page. A page has no status category, so
  // "done" means Notion itself reports the page archived or in the trash; anything else is not done.
  // A 404 is "not found" (deleted, or no longer shared), never "done".
  async fetchLiveNotionPageCategory(projectId: string, pageId: string): Promise<TicketCategoryLookup> {
    let organizationId: string;
    try {
      organizationId = await this.projectOrganizationId(projectId);
    } catch {
      return NOT_CONNECTED_RESULT;
    }
    let connection: Body | null;
    try {
      connection = await this.getIntegrationConnection(organizationId, "notion", false);
    } catch {
      connection = null;
    }
    if (!connection) return NOT_CONNECTED_RESULT;
    const id = this.normalizeNotionId(pageId);
    if (!id) return NOT_FOUND_RESULT;

    let page: Body;
    try {
      page = await this.notionFetch<Body>(connection, "GET", `/pages/${id}`, undefined, "page");
    } catch (err) {
      const status = (err as { providerStatus?: number })?.providerStatus;
      if (status === 404) return NOT_FOUND_RESULT;
      return { found: false, doneness: null, rawCategory: null, reason: "error", detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
    }
    const archived = page?.archived === true || page?.in_trash === true;
    return { found: true, doneness: archived ? "done" : "not_done", rawCategory: archived ? "archived" : "active", reason: "ok" };
  }

  /*
   * Every Zyra route below takes the caller and resolves the project first.
   *
   * None of the read routes did, and neither did settings, close-task or draft-delete: the
   * controller methods had no @Req(). A chat session holds whatever the team told the agent about
   * their product and a task holds the test cases it generated, and both were readable — and
   * mutable — by anyone who knew a project id, from any workspace and with no session at all.
   */

  async getProjectTelegramIntegration(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(userId, projectId);
    const res = await this.db.query<{
      bot_token_encrypted: string;
      chat_id: string;
      thread_id: number | null;
      enabled: boolean;
      events: unknown;
      updated_at: string;
    }>(
      `SELECT bot_token_encrypted, chat_id, thread_id, enabled, events, updated_at
       FROM project_telegram_integrations
       WHERE project_id = $1`,
      [projectId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        connected: false,
        enabled: true,
        chatId: null,
        threadId: null,
        hasBotToken: false,
        maskedBotToken: null,
        events: DEFAULT_TELEGRAM_EVENTS,
        updatedAt: null,
      };
    }
    let maskedBotToken: string | null = null;
    try {
      maskedBotToken = maskTelegramToken(decryptSecret(row.bot_token_encrypted));
    } catch {
      maskedBotToken = "••••";
    }
    return {
      connected: true,
      enabled: row.enabled,
      chatId: row.chat_id,
      threadId: row.thread_id,
      hasBotToken: true,
      maskedBotToken,
      events: normalizeTelegramEvents(row.events),
      updatedAt: row.updated_at,
    };
  }

  async upsertProjectTelegramIntegration(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);

    const chatId = String(body.chatId ?? "").trim();
    if (!chatId) {
      throw new BadRequestException({ error: "Telegram Chat ID is required." });
    }

    const rawThreadId = body.threadId;
    let threadId: number | null = null;
    if (rawThreadId !== undefined && rawThreadId !== null && String(rawThreadId).trim() !== "") {
      const parsed = Number(rawThreadId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new BadRequestException({ error: "Topic / Thread ID must be a positive integer." });
      }
      threadId = parsed;
    }

    const existing = await this.db.query<{ bot_token_encrypted: string; events: unknown }>(
      "SELECT bot_token_encrypted, events FROM project_telegram_integrations WHERE project_id = $1",
      [projectId]
    );

    const rawToken = typeof body.botToken === "string" ? body.botToken.trim() : "";
    let encryptedToken = existing.rows[0]?.bot_token_encrypted ?? "";
    if (rawToken) {
      if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(rawToken)) {
        throw new BadRequestException({ error: "Invalid Telegram Bot Token format." });
      }
      encryptedToken = encryptSecret(rawToken);
    } else if (!encryptedToken) {
      throw new BadRequestException({ error: "Telegram Bot Token is required." });
    }

    const enabled = body.enabled !== false;
    const events = normalizeTelegramEvents(body.events ?? existing.rows[0]?.events);

    await this.db.query(
      `INSERT INTO project_telegram_integrations (project_id, bot_token_encrypted, chat_id, thread_id, enabled, events, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (project_id) DO UPDATE SET
         bot_token_encrypted = EXCLUDED.bot_token_encrypted,
         chat_id = EXCLUDED.chat_id,
         thread_id = EXCLUDED.thread_id,
         enabled = EXCLUDED.enabled,
         events = EXCLUDED.events,
         updated_at = NOW()`,
      [projectId, encryptedToken, chatId, threadId, enabled, JSON.stringify(events), uid]
    );

    return this.getProjectTelegramIntegration(projectId, uid);
  }

  async testProjectTelegramIntegration(projectId: string, userId: string | null | undefined, body: Body) {
    const project = (await this.legacy.requireProjectAccess(userId, projectId)) as { name?: string };
    const existing = await this.db.query<{ bot_token_encrypted: string; chat_id: string; thread_id: number | null }>(
      "SELECT bot_token_encrypted, chat_id, thread_id FROM project_telegram_integrations WHERE project_id = $1",
      [projectId]
    );

    const rawToken = typeof body.botToken === "string" ? body.botToken.trim() : "";
    const botToken = rawToken || (existing.rows[0] ? decryptSecret(existing.rows[0].bot_token_encrypted) : "");
    const chatId = String(body.chatId ?? existing.rows[0]?.chat_id ?? "").trim();

    if (!botToken) {
      throw new BadRequestException({ error: "Enter or save a Telegram Bot Token first." });
    }
    if (!chatId) {
      throw new BadRequestException({ error: "Enter or save a Telegram Chat ID first." });
    }

    let threadId: number | null = existing.rows[0]?.thread_id ?? null;
    if (body.threadId !== undefined) {
      if (body.threadId === null || String(body.threadId).trim() === "") {
        threadId = null;
      } else {
        const parsed = Number(body.threadId);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new BadRequestException({ error: "Topic / Thread ID must be a positive integer." });
        }
        threadId = parsed;
      }
    }

    const projectName = String(project.name || "Project").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const result = await sendTelegramMessage(
      botToken,
      chatId,
      `✅ <b>RuangQA Telegram Integration Connected</b>\nNotifications for project <b>${projectName}</b> will be delivered to this chat.`,
      threadId
    );
    if (!result.ok) {
      throw new BadRequestException({ error: result.error || "Failed to send test message to Telegram." });
    }
    return { ok: true };
  }

  async deleteProjectTelegramIntegration(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(userId, projectId);
    await this.db.query("DELETE FROM project_telegram_integrations WHERE project_id = $1", [projectId]);
    return { ok: true };
  }

}
