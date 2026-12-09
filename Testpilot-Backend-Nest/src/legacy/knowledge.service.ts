import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import archiver from "archiver";
import { createWorker } from "tesseract.js";
import { DatabaseService } from "../database/database.service";
import { StorageService } from "../storage/storage.service";
import { PlanLimitsService } from "../plan-limits/plan-limits.service";
import { IntegrationSyncService } from "../integration-sync/integration-sync.service";
import { KbExtractionRunnerService } from "./kb-extraction-runner.service";
import type { PoolClient } from "pg";
import { PLAIN_TEXT_DELIVERY, resolveFileDelivery, safeContentType, withDelivery } from "../common/file-delivery";
import { escapeHtml } from "../common/integration-text.util";
import { safeFetch } from "../common/safe-fetch";
import { PROVIDER_FOLDER_NAMES } from "../integration-sync/integration-sync.constants";
import { ChangedField, summarizeDocumentChange } from "../common/text-diff.util";
import { notificationLinks, notificationMessages } from "./notification-events";
import { BugsService } from "./bugs.service";
import { isUuid, normalizeAudioTranscriptionsUrl, sanitizeZipEntryName, pageNumber, toCamel, type Body } from "./legacy.helpers";
import { LegacyService } from "./legacy.service";

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    private readonly integrationSync: IntegrationSyncService,
    private readonly kbExtractionRunner: KbExtractionRunnerService,
    @Inject(forwardRef(() => BugsService)) private readonly bugs: BugsService,
    @Inject(forwardRef(() => LegacyService)) private readonly legacy: LegacyService
  ) {}

  private requireUser(userId?: string | null): string {
    if (!userId) throw new BadRequestException({ error: "Authentication required" });
    return userId;
  }

  async listKnowledge(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const values: any[] = [projectId];
    const filters = ["project_id = $1"];
    if (query.type) {
      values.push(query.type);
      filters.push(`item_type = $${values.length}`);
    }
    if (query.search) {
      values.push(`%${String(query.search).toLowerCase()}%`);
      filters.push(`(lower(title) LIKE $${values.length} OR lower(coalesce(content,'')) LIKE $${values.length})`);
    }
    const res = await this.db.query(`SELECT * FROM knowledge_base_items WHERE ${filters.join(" AND ")} ORDER BY updated_at DESC`, values);
    return { list: res.rows.map(toCamel), total: res.rowCount };
  }

  async createKnowledge(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const res = await this.db.query(
      `INSERT INTO knowledge_base_items (project_id, item_type, title, content, created_by)
       VALUES ($1, 'note', $2, $3, $4) RETURNING *`,
      [projectId, body.title || "Untitled note", body.content || "", uid]
    );
    return toCamel(res.rows[0]);
  }

  /**
   * Resolves a v1 note inside the project the caller reached it through.
   *
   * Scoping to project_id is the load-bearing half: without it, holding an item id was enough to
   * read, rewrite or delete a note belonging to any project in the deployment.
   */
  private async knowledgeItem(projectId: string, itemId: string): Promise<Body> {
    if (!isUuid(itemId)) throw new NotFoundException({ error: "Knowledge base item not found" });
    const res = await this.db.query("SELECT * FROM knowledge_base_items WHERE id = $1 AND project_id = $2", [
      itemId,
      projectId
    ]);
    if (!res.rows[0]) throw new NotFoundException({ error: "Knowledge base item not found" });
    return res.rows[0];
  }

  async getKnowledge(projectId: string, userId: string | null | undefined, itemId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    return toCamel(await this.knowledgeItem(projectId, itemId));
  }

  async updateKnowledge(projectId: string, userId: string | null | undefined, itemId: string, body: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.knowledgeItem(projectId, itemId);
    await this.db.query(
      "UPDATE knowledge_base_items SET title=COALESCE($2,title), content=COALESCE($3,content), updated_at=now() WHERE id=$1",
      [itemId, body.title || null, body.content || null]
    );
  }

  async deleteKnowledge(projectId: string, userId: string | null | undefined, itemId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.knowledgeItem(projectId, itemId);
    await this.db.query("DELETE FROM knowledge_base_items WHERE id = $1", [itemId]);
  }

  /**
   * The v1 per-item file route, which has never served bytes — it returns an empty object.
   *
   * Kept routed for the old clients that still call it, but no longer answers without a session: an
   * unauthenticated 200 on a project-scoped path is the shape that let bug 14 through, and a route
   * that looks like it serves a file must not be the one exception.
   */
  async knowledgeItemFile(projectId: string, userId: string | null | undefined, itemId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.knowledgeItem(projectId, itemId);
    return {};
  }

  // ─── Knowledge Base v2 (folders / documents / files) ──────────────────────────

  private static readonly KB_VERSION_SNAPSHOT_MINUTES = 15;
  // Mirrors knowledge_documents.title VARCHAR(512) — checked here so an over-limit title comes
  // back as a clear 400 instead of a raw Postgres "value too long" error.
  private static readonly KB_DOCUMENT_TITLE_MAX_LENGTH = 512;
  // A product-level cap, tighter than the knowledge_folders.name VARCHAR(255) column — folder
  // names render in narrow tree/breadcrumb UI, so they're kept short rather than merely DB-legal.
  // Mirrored in the frontend at lib/validation.ts (KB_FOLDER_NAME_MAX_LENGTH) — keep both in sync.
  private static readonly KB_FOLDER_NAME_MAX_LENGTH = 50;
  // Mirrors the frontend's own payload-size guard (MAX_DOCUMENT_PAYLOAD_BYTES in the document
  // editor page). The API is reachable directly, so the limit needs to be enforced here too.
  private static readonly KB_DOCUMENT_MAX_PAYLOAD_BYTES = 20 * 1024 * 1024;
  private static readonly KB_DOCUMENT_COLUMNS = `id, organization_id, project_id, folder_id, title, content_json, content_html, content_text,
    document_type, status, is_ai_generated, source_provider, source_external_id, source_url,
    source_role, source_synced_by, source_synced_at, is_read_only,
    created_by, updated_by, reviewed_by, reviewed_at, is_deleted, created_at, updated_at, deleted_at`;

  async kbProjectRole(userId: string, projectId: string): Promise<"owner" | "manager" | "qa_engineer"> {
    const res = await this.db.query<{ role: string }>(
      "SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2",
      [projectId, userId]
    );
    return this.legacy.normalizeRole(res.rows[0]?.role || "");
  }

  private kbRequireOwnerOrManager(role: string) {
    if (role !== "owner" && role !== "manager")
      throw new ForbiddenException({ error: "Only owners and managers can perform this action" });
  }

  kbRequireMutateAccess(role: string, ownerId: string | null, userId: string) {
    if (role === "owner" || role === "manager") return;
    if (ownerId && ownerId === userId) return;
    throw new ForbiddenException({ error: "You can only modify items you created" });
  }

  /**
   * Collaborative KB access for folders, documents, and files: any project member
   * (owner, manager, or qa_engineer) can create, edit, move, delete, and restore team notes.
   */
  private kbRequireCollaboratorAccess(role: string) {
    if (role === "owner" || role === "manager" || role === "qa_engineer") return;
    throw new ForbiddenException({ error: "Project membership required" });
  }

  private async removeKnowledgeChunks(
    runner: { query: (text: string, values?: unknown[]) => Promise<unknown> },
    sourceType: "document" | "file",
    sourceIds: string[],
    projectId?: string
  ): Promise<void> {
    if (!sourceIds.length) return;
    if (projectId) {
      await runner.query(
        "DELETE FROM knowledge_document_chunks WHERE project_id = $1 AND source_type = $2 AND source_id = ANY($3::uuid[])",
        [projectId, sourceType, sourceIds]
      );
      return;
    }
    await runner.query(
      "DELETE FROM knowledge_document_chunks WHERE source_type = $1 AND source_id = ANY($2::uuid[])",
      [sourceType, sourceIds]
    );
  }

  // A malformed id gets the same answer as a well-formed one that doesn't exist. Without the guard
  // the failed uuid cast surfaces as a 500, so a URL typo reads as a server fault — the same reason
  // isUuid() guards the custom-field and attachment resolvers.
  private async kbFolder(projectId: string, folderId: string): Promise<Body> {
    if (!isUuid(folderId)) throw new NotFoundException({ error: "Folder not found" });
    const res = await this.db.query(
      "SELECT * FROM knowledge_folders WHERE id = $1 AND project_id = $2 AND is_deleted = false",
      [folderId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Folder not found" });
    return res.rows[0];
  }

  private async kbBreadcrumb(folderId: string): Promise<Array<{ id: string; name: string }>> {
    const res = await this.db.query<{ id: string; name: string }>(
      `WITH RECURSIVE path AS (
         SELECT id, name, parent_folder_id, 0 AS depth FROM knowledge_folders WHERE id = $1
         UNION ALL
         SELECT kf.id, kf.name, kf.parent_folder_id, path.depth + 1
         FROM knowledge_folders kf JOIN path ON kf.id = path.parent_folder_id
       )
       SELECT id, name FROM path ORDER BY depth DESC`,
      [folderId]
    );
    return res.rows;
  }

  /**
   * A folder name that is both column-legal and short enough to render.
   *
   * `knowledge_folders.name` is VARCHAR(255). Neither create nor rename bounded the input, so a longer
   * name reached Postgres and raised 22001 (string_data_right_truncation) — an error code no handler
   * caught, so the request answered 500 Internal Server Error. Basecamp 10199204536 reported that
   * against rename; create had the identical gap.
   *
   * The enforced limit is the tighter product cap, KB_FOLDER_NAME_MAX_LENGTH, not the column width —
   * folder names render in narrow tree/breadcrumb UI. The frontend mirrors the same constant in
   * lib/validation.ts, so both surfaces refuse at the same length with the same message.
   *
   * Validated at the edge so the caller gets a field-level 400 naming the limit. Since the product cap
   * is well under the column width, 22001 is now unreachable through either folder method; the catch
   * that updateKnowledgeFolder still carries is left as a backstop for any path that reaches the
   * column another way.
   */
  private kbFolderName(raw: unknown): string {
    const name = String(raw ?? "").trim();
    if (!name) throw new BadRequestException({ error: "Folder name is required" });
    if (name.length > KnowledgeService.KB_FOLDER_NAME_MAX_LENGTH) {
      throw new BadRequestException({
        error: `Folder name must be at most ${KnowledgeService.KB_FOLDER_NAME_MAX_LENGTH} characters`
      });
    }
    return name;
  }

  async createKnowledgeFolder(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    const name = this.kbFolderName(body.name);

    let parentFolderId = body.parentFolderId ? String(body.parentFolderId) : null;
    if (parentFolderId) {
      await this.kbFolder(projectId, parentFolderId);
    } else {
      const root = await this.db.query<{ id: string }>(
        "SELECT id FROM knowledge_folders WHERE project_id = $1 AND is_root = true",
        [projectId]
      );
      parentFolderId = root.rows[0]?.id || null;
    }

    try {
      const res = await this.db.query(
        `INSERT INTO knowledge_folders (organization_id, project_id, parent_folder_id, name, description, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
        [project.organization_id, projectId, parentFolderId, name, body.description || null, uid]
      );
      await this.legacy.logProjectActivity(projectId, uid, "created", "knowledge_folder", res.rows[0].id, name, {});
      return toCamel(res.rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException({ error: "A folder with this name already exists here" });
      throw error;
    }
  }

  async getKnowledgeFolderTree(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const res = await this.db.query(
      "SELECT id, parent_folder_id, name, description, is_root FROM knowledge_folders WHERE project_id = $1 AND is_deleted = false ORDER BY name",
      [projectId]
    );
    const rows = res.rows.map(toCamel);
    const byParent = new Map<string, Body[]>();
    for (const row of rows) {
      const key = row.parentFolderId || "root";
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key)!.push(row);
    }
    const build = (node: Body): Body => ({ ...node, children: (byParent.get(node.id) || []).map(build) });
    const root = rows.find((row) => row.isRoot);
    if (!root) throw new NotFoundException({ error: "Knowledge base root folder not found" });
    return build(root);
  }

  async getKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const folder = await this.kbFolder(projectId, folderId);
    const breadcrumb = await this.kbBreadcrumb(folderId);
    return { ...toCamel(folder), breadcrumb };
  }

  // Project-wide counts (not just the folder currently in view) for the listing screen's
  // stat tiles. Root folder is excluded from the folder count / total since it's a
  // container, not a listable item — mirrors how the folder tree itself hides the root row.
  async knowledgeBaseSummary(projectId: string, userId: string | null | undefined) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const [folders, documents, files] = await Promise.all([
      this.db.query<{ count: string }>(
        "SELECT COUNT(*)::int AS count FROM knowledge_folders WHERE project_id = $1 AND is_root = false AND is_deleted = false",
        [projectId]
      ),
      this.db.query<{ count: string }>(
        "SELECT COUNT(*)::int AS count FROM knowledge_documents WHERE project_id = $1 AND is_deleted = false",
        [projectId]
      ),
      this.db.query<{ count: string }>(
        "SELECT COUNT(*)::int AS count FROM knowledge_files WHERE project_id = $1 AND is_deleted = false",
        [projectId]
      )
    ]);
    const folderCount = Number(folders.rows[0]?.count || 0);
    const documentCount = Number(documents.rows[0]?.count || 0);
    const fileCount = Number(files.rows[0]?.count || 0);
    return { folders: folderCount, documents: documentCount, files: fileCount, total: documentCount + fileCount };
  }

  async updateKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const folder = await this.kbFolder(projectId, folderId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);

    // Bounded before the statement runs: an over-long name used to reach the column and come back as
    // 22001, which nothing caught — so a rename answered 500. Basecamp 10199204536.
    const nextName = body.name === undefined || body.name === null ? null : this.kbFolderName(body.name);

    try {
      const res = await this.db.query(
        `UPDATE knowledge_folders SET name = COALESCE($3, name), description = COALESCE($4, description),
         updated_by = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [folderId, uid, nextName, body.description ?? null]
      );
      await this.legacy.logProjectActivity(projectId, uid, "updated", "knowledge_folder", folderId, res.rows[0].name, {});
      return toCamel(res.rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException({ error: "A folder with this name already exists here" });
      // Backstop: any other route to an over-long value must still be a 400, never a 500.
      if ((error as { code?: string }).code === "22001")
        throw new BadRequestException({
          error: `Folder name must be at most ${KnowledgeService.KB_FOLDER_NAME_MAX_LENGTH} characters`
        });
      throw error;
    }
  }

  async moveKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const folder = await this.kbFolder(projectId, folderId);
    if (folder.is_root) throw new BadRequestException({ error: "The root folder cannot be moved" });
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);

    const targetParentId = String(body.parentFolderId || "");
    if (!targetParentId) throw new BadRequestException({ error: "parentFolderId is required" });
    await this.kbFolder(projectId, targetParentId);

    const invalid = await this.db.query(
      `WITH RECURSIVE descendants AS (
         SELECT id FROM knowledge_folders WHERE id = $1
         UNION ALL
         SELECT kf.id FROM knowledge_folders kf JOIN descendants d ON kf.parent_folder_id = d.id
       )
       SELECT 1 FROM descendants WHERE id = $2`,
      [folderId, targetParentId]
    );
    if (invalid.rows[0])
      throw new BadRequestException({ error: "A folder cannot be moved into itself or one of its subfolders" });

    try {
      const res = await this.db.query(
        "UPDATE knowledge_folders SET parent_folder_id = $2, updated_by = $3, updated_at = now() WHERE id = $1 RETURNING *",
        [folderId, targetParentId, uid]
      );
      await this.legacy.logProjectActivity(projectId, uid, "moved", "knowledge_folder", folderId, res.rows[0].name, {});
      return toCamel(res.rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException({ error: "A folder with this name already exists in the destination" });
      throw error;
    }
  }

  // Recursive descendants CTE shared by every folder-tree cascade below, seeded from one or more
  // root folder ids at once — a single call can cascade several unrelated provider folders (across
  // several projects) in one set-based pass instead of one round-trip per folder. Centralized here
  // so the three previous inline copies of this exact CTE can't drift apart from each other.
  private static readonly DESCENDANTS_CTE = `WITH RECURSIVE descendants AS (
    SELECT id FROM knowledge_folders WHERE id = ANY($1::uuid[])
    UNION ALL
    SELECT kf.id FROM knowledge_folders kf JOIN descendants d ON kf.parent_folder_id = d.id
  )`;

  // Soft-deletes one or more folder trees (and every descendant folder/document/file beneath each),
  // special-casing the Zyra memory document (never deleted, re-homed to its own project's root
  // instead — a correlated subquery on knowledge_documents.project_id, since a single call here can
  // span multiple projects). Shared by deleteKnowledgeFolder (deletionReason 'manual') and the
  // integration-disconnect cleanup (deletionReason 'integration_disconnect') so the two removal
  // paths can never drift apart in behavior — only in whether the result is restorable, which
  // restoreKnowledgeFolder decides by reading the reason back.
  private async cascadeSoftDeleteFolderTree(
    client: PoolClient,
    folderIds: string[],
    uid: string | null,
    deletionReason: "manual" | "integration_disconnect"
  ): Promise<void> {
    if (!folderIds.length) return;
    const cte = KnowledgeService.DESCENDANTS_CTE;

    const affectedDocs = await client.query<{ id: string }>(
      `${cte} SELECT id FROM knowledge_documents
       WHERE folder_id IN (SELECT id FROM descendants) AND is_deleted = false AND title <> '${LegacyService.ZYRA_MEMORY_DOC_TITLE}'`,
      [folderIds]
    );
    const affectedFiles = await client.query<{ id: string }>(
      `${cte} SELECT id FROM knowledge_files
       WHERE folder_id IN (SELECT id FROM descendants) AND is_deleted = false`,
      [folderIds]
    );

    await client.query(
      `${cte} UPDATE knowledge_folders SET is_deleted = true, deleted_at = now(), deletion_reason = $3, updated_at = now(), updated_by = $2
       WHERE id IN (SELECT id FROM descendants)`,
      [folderIds, uid, deletionReason]
    );
    await client.query(
      // The Zyra memory document survives its folder being deleted — otherwise deleting the AI
      // memory folder is a way around the guard in deleteKnowledgeDocument.
      `${cte} UPDATE knowledge_documents SET is_deleted = true, deleted_at = now(), updated_at = now(), updated_by = $2
       WHERE folder_id IN (SELECT id FROM descendants) AND is_deleted = false AND title <> '${LegacyService.ZYRA_MEMORY_DOC_TITLE}'`,
      [folderIds, uid]
    );
    await client.query(
      `${cte} UPDATE knowledge_files SET is_deleted = true, deleted_at = now()
       WHERE folder_id IN (SELECT id FROM descendants) AND is_deleted = false`,
      [folderIds]
    );
    await this.removeKnowledgeChunks(client, "document", affectedDocs.rows.map((r) => r.id));
    await this.removeKnowledgeChunks(client, "file", affectedFiles.rows.map((r) => r.id));
    // The memory document was spared above, so it would now point at a deleted folder and appear in
    // no listing at all — kept but invisible is worse than a clear refusal. Re-home it to the root
    // OF ITS OWN PROJECT — folderIds can span multiple projects, so this can't be a single constant
    // root id the way the single-folder version could.
    await client.query(
      `${cte} UPDATE knowledge_documents kd
          SET folder_id = (SELECT krf.id FROM knowledge_folders krf WHERE krf.project_id = kd.project_id AND krf.is_root = true LIMIT 1),
              updated_at = now()
        WHERE kd.folder_id IN (SELECT id FROM descendants) AND kd.title = '${LegacyService.ZYRA_MEMORY_DOC_TITLE}'`,
      [folderIds]
    );
  }

  async deleteKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const folder = await this.kbFolder(projectId, folderId);
    if (folder.is_root) throw new BadRequestException({ error: "The root folder cannot be deleted" });
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);

    await this.db.transaction((client) => this.cascadeSoftDeleteFolderTree(client, [folderId], uid, "manual"));

    await this.legacy.logProjectActivity(projectId, uid, "deleted", "knowledge_folder", folderId, folder.name, {});
    return { success: true };
  }

  async restoreKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    // Restore resolves nothing first (a deleted row is invisible to kbFolder), so the uuid guard
    // has to sit here rather than in the resolver.
    if (!isUuid(folderId)) throw new NotFoundException({ error: "Folder not found" });
    const existing = await this.db.query<{ deletion_reason: string | null; source_provider: string | null }>(
      "SELECT deletion_reason, source_provider FROM knowledge_folders WHERE id = $1 AND project_id = $2",
      [folderId, projectId]
    );
    if (!existing.rows[0]) throw new NotFoundException({ error: "Folder not found" });
    if (existing.rows[0].deletion_reason === "integration_disconnect") {
      const providerName = PROVIDER_FOLDER_NAMES[existing.rows[0].source_provider || ""];
      const disconnectedWhat = providerName ? `${providerName} was disconnected` : "the integration was disconnected";
      throw new BadRequestException({
        error: `This folder was removed when ${disconnectedWhat} and can't be restored. Reconnect and sync to create a new one.`
      });
    }

    const restored = await this.db.transaction(async (client) => {
      const cte = KnowledgeService.DESCENDANTS_CTE;
      const folderRes = await client.query(
        `${cte} UPDATE knowledge_folders
         SET is_deleted = false, deleted_at = NULL, deletion_reason = NULL, updated_by = $2, updated_at = now()
         WHERE id IN (SELECT id FROM descendants)
           AND project_id = $3
           AND (deletion_reason IS NULL OR deletion_reason <> 'integration_disconnect')
         RETURNING *`,
        [[folderId], uid, projectId]
      );
      const docRes = await client.query<{ id: string; organization_id: string }>(
        `${cte} UPDATE knowledge_documents
         SET is_deleted = false, deleted_at = NULL, updated_by = $2, updated_at = now()
         WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $3 AND is_deleted = true
         RETURNING id, organization_id`,
        [[folderId], uid, projectId]
      );
      const fileRes = await client.query<{ id: string; organization_id: string }>(
        `${cte} UPDATE knowledge_files
         SET is_deleted = false, deleted_at = NULL, updated_at = now()
         WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $3 AND is_deleted = true
         RETURNING id, organization_id`,
        [[folderId], uid, projectId]
      );
      const target = folderRes.rows.find((r) => r.id === folderId) || folderRes.rows[0];
      return { target, docs: docRes.rows, files: fileRes.rows };
    });

    if (!restored.target) throw new NotFoundException({ error: "Folder not found" });
    for (const d of restored.docs) {
      this.legacy.enqueueEmbedding(d.organization_id, projectId, "document", d.id, "updated");
    }
    for (const f of restored.files) {
      this.legacy.enqueueEmbedding(f.organization_id, projectId, "file", f.id, "created");
    }
    await this.legacy.logProjectActivity(projectId, uid, "restored", "knowledge_folder", folderId, restored.target.name, {});
    return toCamel(restored.target);
  }

  // Bundles a folder (and every non-deleted subfolder beneath it) into a zip: documents as
  // self-contained .html files (contentHtml, no external CSS dependency), files re-read from
  // storage under their original names. Folder structure is preserved as directories in the zip.
  async exportKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string): Promise<{ buffer: Buffer; filename: string }> {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const folder = await this.kbFolder(projectId, folderId);

    const descendants = await this.db.query<{ id: string; parent_folder_id: string | null; name: string }>(
      `WITH RECURSIVE descendants AS (
         SELECT id, parent_folder_id, name, 0 AS depth FROM knowledge_folders WHERE id = $1 AND is_deleted = false
         UNION ALL
         SELECT kf.id, kf.parent_folder_id, kf.name, d.depth + 1
         FROM knowledge_folders kf JOIN descendants d ON kf.parent_folder_id = d.id
         WHERE kf.is_deleted = false
       )
       SELECT id, parent_folder_id, name FROM descendants ORDER BY depth`,
      [folderId]
    );
    const folderIds = descendants.rows.map((row) => row.id);

    // Rows arrive parent-before-child (ORDER BY depth), so each parent's zip path is always
    // already resolved by the time its children are processed.
    const zipPathByFolderId = new Map<string, string>([[folderId, ""]]);
    for (const row of descendants.rows) {
      if (row.id === folderId) continue;
      const parentPath = zipPathByFolderId.get(row.parent_folder_id || "") ?? "";
      const segment = sanitizeZipEntryName(row.name);
      zipPathByFolderId.set(row.id, parentPath ? `${parentPath}/${segment}` : segment);
    }

    const [documents, files] = await Promise.all([
      this.db.query<{ folder_id: string; title: string; content_html: string | null }>(
        "SELECT folder_id, title, content_html FROM knowledge_documents WHERE folder_id = ANY($1::uuid[]) AND is_deleted = false",
        [folderIds]
      ),
      this.db.query<{ folder_id: string; original_file_name: string; storage_key: string }>(
        "SELECT folder_id, original_file_name, storage_key FROM knowledge_files WHERE folder_id = ANY($1::uuid[]) AND is_deleted = false",
        [folderIds]
      )
    ]);

    const archive = archiver("zip", { zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    archive.on("data", (chunk: Buffer) => chunks.push(chunk));
    const finished = new Promise<void>((resolve, reject) => {
      archive.on("end", () => resolve());
      archive.on("error", reject);
    });

    for (const doc of documents.rows) {
      const folderPath = zipPathByFolderId.get(doc.folder_id) || "";
      const entryName = `${sanitizeZipEntryName(doc.title || "Untitled")}.html`;
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(doc.title || "Untitled")}</title></head><body>${doc.content_html || ""}</body></html>`;
      archive.append(Buffer.from(html, "utf-8"), { name: folderPath ? `${folderPath}/${entryName}` : entryName });
    }
    for (const file of files.rows) {
      const folderPath = zipPathByFolderId.get(file.folder_id) || "";
      const entryName = sanitizeZipEntryName(file.original_file_name);
      // Best-effort per file: a storage object that's missing/unreachable (e.g. deleted out of
      // band from the DB row) shouldn't fail the whole export — skip just that file.
      try {
        const buffer = await this.storage.getBuffer(file.storage_key);
        archive.append(buffer, { name: folderPath ? `${folderPath}/${entryName}` : entryName });
      } catch (error) {
        this.logger.warn(`Skipping file in knowledge-base export, storage object unreadable (${file.storage_key}): ${error}`);
      }
    }

    await archive.finalize();
    await finished;

    return { buffer: Buffer.concat(chunks), filename: `${sanitizeZipEntryName(folder.is_root ? "Knowledge base" : folder.name)}.zip` };
  }

  async listKnowledgeFolderItems(projectId: string, userId: string | null | undefined, folderId: string, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const folder = await this.kbFolder(projectId, folderId);
    const breadcrumb = await this.kbBreadcrumb(folderId);

    const [folders, documents, files] = await Promise.all([
      this.db.query(
        /*
         * Folder rows carry the size and the counts of everything BENEATH them, at every depth.
         *
         * Basecamp 10199231000 — "Folder size is not displayed in Knowledge Base even when documents
         * are present". This was a bare `SELECT kf.*`, so a folder row had no size at all and the
         * table's Size column rendered "—" for every folder.
         *
         * Recursive, because a size that stopped at direct children would under-report any folder whose
         * content sits in subfolders — the normal shape once a KB is organised. `file_bytes` is real
         * stored bytes from knowledge_files; documents are DB text with no file behind them, so they
         * are reported as a COUNT rather than folded into the byte figure, and the screen shows both.
         */
        `WITH RECURSIVE subtree AS (
           SELECT id FROM knowledge_folders WHERE parent_folder_id = $1 AND is_deleted = false
           UNION ALL
           SELECT kf.id FROM knowledge_folders kf JOIN subtree st ON kf.parent_folder_id = st.id
           WHERE kf.is_deleted = false
         ),
         roots AS (
           SELECT id FROM knowledge_folders WHERE parent_folder_id = $1 AND is_deleted = false
         ),
         descendants AS (
           -- Every (root, descendant-including-itself) pair, so each listed folder can be aggregated.
           SELECT r.id AS root_id, r.id AS node_id FROM roots r
           UNION ALL
           SELECT d.root_id, kf.id
           FROM knowledge_folders kf JOIN descendants d ON kf.parent_folder_id = d.node_id
           WHERE kf.is_deleted = false
         ),
         sizes AS (
           SELECT d.root_id,
                  COALESCE(SUM(f.file_size), 0)::bigint AS file_bytes,
                  COUNT(f.id)::int AS file_count
           FROM descendants d
           LEFT JOIN knowledge_files f ON f.folder_id = d.node_id AND f.is_deleted = false
           GROUP BY d.root_id
         ),
         docs AS (
           SELECT d.root_id, COUNT(kd.id)::int AS document_count
           FROM descendants d
           LEFT JOIN knowledge_documents kd ON kd.folder_id = d.node_id AND kd.is_deleted = false
           GROUP BY d.root_id
         )
         SELECT kf.*, u.name AS updated_by_name, u.email AS updated_by_email,
                COALESCE(sz.file_bytes, 0)::bigint AS file_bytes,
                COALESCE(sz.file_count, 0)::int AS file_count,
                COALESCE(dc.document_count, 0)::int AS document_count
         FROM knowledge_folders kf
         LEFT JOIN users u ON u.id = kf.updated_by
         LEFT JOIN sizes sz ON sz.root_id = kf.id
         LEFT JOIN docs dc ON dc.root_id = kf.id
         WHERE kf.parent_folder_id = $1 AND kf.is_deleted = false ORDER BY kf.name`,
        [folderId]
      ),
      this.db.query(
        `SELECT kd.*, u.name AS updated_by_name, u.email AS updated_by_email,
                COALESCE(NULLIF(TRIM(su.name), ''), su.email) AS synced_by_name
         FROM knowledge_documents kd
         LEFT JOIN users u ON u.id = kd.updated_by
         LEFT JOIN users su ON su.id = kd.source_synced_by
         WHERE kd.folder_id = $1 AND kd.is_deleted = false ORDER BY kd.updated_at DESC`,
        [folderId]
      ),
      this.db.query(
        `SELECT kfl.*, u.name AS updated_by_name, u.email AS updated_by_email
         FROM knowledge_files kfl LEFT JOIN users u ON u.id = kfl.uploaded_by
         WHERE kfl.folder_id = $1 AND kfl.is_deleted = false ORDER BY kfl.updated_at DESC`,
        [folderId]
      )
    ]);

    const items: Body[] = [
      ...folders.rows.map((row) => {
        const camelled = toCamel(row);
        // node-postgres returns bigint as a string to avoid precision loss; the byte total is far
        // below 2^53 so a Number is safe, and the client should not have to parse it.
        return Object.assign(camelled, {
          type: "folder",
          fileBytes: Number(camelled.fileBytes ?? 0),
          fileCount: Number(camelled.fileCount ?? 0),
          documentCount: Number(camelled.documentCount ?? 0)
        });
      }),
      ...documents.rows.map((row) => {
        const camelled = toCamel(row);
        delete camelled.searchVector;
        // A document has no file behind it, so its "size" is the byte length of the text it holds.
        // Reported as fileSize so the table's existing formatter renders it without a special case.
        return Object.assign(camelled, {
          type: "document",
          fileSize: Buffer.byteLength(String(row.content_text ?? ""), "utf8")
        });
      }),
      ...files.rows.map((row) => Object.assign(this.kbFileView(row), { type: "file" }))
    ];

    const search = String(query.search || "").trim().toLowerCase();
    const filtered = search ? items.filter((item) => String(item.name || item.title || "").toLowerCase().includes(search)) : items;

    return {
      folder: { ...toCamel(folder), breadcrumb },
      items: filtered,
      total: filtered.length
    };
  }

  async listKnowledgeDocuments(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const values: any[] = [projectId];
    const filters = ["project_id = $1", "is_deleted = false"];
    if (query.documentType) {
      values.push(String(query.documentType));
      filters.push(`document_type = $${values.length}`);
    }
    const res = await this.db.query(
      `SELECT ${KnowledgeService.KB_DOCUMENT_COLUMNS} FROM knowledge_documents WHERE ${filters.join(" AND ")} ORDER BY updated_at DESC LIMIT 200`,
      values
    );
    return { list: res.rows.map(toCamel), total: res.rowCount };
  }

  // Same limit the document editor enforces client-side before ever calling this endpoint —
  // repeated here because the API is reachable directly, bypassing that check entirely.
  private assertKnowledgeDocumentPayloadSize(body: Body) {
    const jsonSize = body.contentJson ? Buffer.byteLength(JSON.stringify(body.contentJson), "utf8") : 0;
    const htmlSize = body.contentHtml ? Buffer.byteLength(String(body.contentHtml), "utf8") : 0;
    const textSize = body.contentText ? Buffer.byteLength(String(body.contentText), "utf8") : 0;
    const size = jsonSize + htmlSize + textSize;
    if (size > KnowledgeService.KB_DOCUMENT_MAX_PAYLOAD_BYTES) {
      const limitMb = KnowledgeService.KB_DOCUMENT_MAX_PAYLOAD_BYTES / (1024 * 1024);
      throw new BadRequestException({
        error: `This document is over the ${limitMb}MB limit we currently support. Split it into smaller documents to save.`
      });
    }
  }

  async createKnowledgeDocument(projectId: string, userId: string | null | undefined, body: Body) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    const title = String(body.title || "").trim();
    if (!title) throw new BadRequestException({ error: "Document title is required" });
    // Zyra finds its memory by this exact title (most recently updated wins), so a hand-made
    // document under it would be read as Zyra's memory.
    if (title === LegacyService.ZYRA_MEMORY_DOC_TITLE) {
      throw new BadRequestException({ error: LegacyService.ZYRA_MEMORY_RESERVED_TITLE_ERROR });
    }
    if (title.length > KnowledgeService.KB_DOCUMENT_TITLE_MAX_LENGTH) {
      throw new BadRequestException({ error: `Title must be at most ${KnowledgeService.KB_DOCUMENT_TITLE_MAX_LENGTH} characters` });
    }
    this.assertKnowledgeDocumentPayloadSize(body);
    const folderId = String(body.folderId || "");
    if (!folderId) throw new BadRequestException({ error: "folderId is required" });
    await this.kbFolder(projectId, folderId);

    const documentType = body.documentType || "general";
    const res = await this.db.query(
      `INSERT INTO knowledge_documents (organization_id, project_id, folder_id, title, content_json, content_html, content_text, document_type, status, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'draft', $9, $9) RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [
        project.organization_id,
        projectId,
        folderId,
        title,
        body.contentJson ? JSON.stringify(body.contentJson) : null,
        body.contentHtml || null,
        body.contentText || null,
        documentType,
        uid
      ]
    );
    await this.legacy.logProjectActivity(projectId, uid, "created", "knowledge_document", res.rows[0].id, title, {});
    this.legacy.enqueueEmbedding(project.organization_id, projectId, "document", res.rows[0].id, "created");
    return toCamel(res.rows[0]);
  }

  async kbDocument(projectId: string, documentId: string): Promise<Body> {
    if (!isUuid(documentId)) throw new NotFoundException({ error: "Document not found" });
    const res = await this.db.query(
      `SELECT ${KnowledgeService.KB_DOCUMENT_COLUMNS} FROM knowledge_documents WHERE id = $1 AND project_id = $2 AND is_deleted = false`,
      [documentId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Document not found" });
    return res.rows[0];
  }

  async getKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const breadcrumb = await this.kbBreadcrumb(doc.folder_id);
    // Resolved separately rather than joined: KB_DOCUMENT_COLUMNS is shared with INSERT/UPDATE
    // RETURNING clauses where a join isn't available.
    const syncedByName = await this.kbSyncedByName(doc.source_synced_by);
    return { ...toCamel(doc), syncedByName, breadcrumb, ...this.zyraMemoryView(doc) };
  }

  // Powers the Knowledge Base Change History popover/modal: this document's full add/update
  // timeline, 5 entries per page (newest first) so a document with a long history doesn't dump
  // hundreds of rows into a small popup. A synced mirror's timeline is the sync pipeline's
  // append-only log; a manual document has no such log, so its timeline is synthesized from its
  // version snapshots (buildManualDocumentHistory) — both shapes end up identical to the caller.
  async getKnowledgeDocumentHistory(projectId: string, userId: string | null | undefined, documentId: string, query: Body = {}) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const limit = pageNumber(query.limit, 5, 1, 20);
    const offset = pageNumber(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);

    if (doc.source_role === "mirror") {
      const page = await this.integrationSync.listSyncEventsForDocument(documentId, limit, offset);
      return {
        events: page.events.map((e) => ({
          id: e.id,
          eventType: e.eventType,
          changedSummary: e.changedSummary,
          changedFields: e.changedFields,
          createdAt: e.createdAt,
          // Nightly-triggered runs carry no user (triggeredBy is NULL by design — see
          // integration-sync.service.ts's startRun) — labelled explicitly, never left blank.
          actorName: e.triggeredByName ?? "Nightly sync",
          versionId: null as string | null
        })),
        hasMore: page.hasMore
      };
    }
    return this.buildManualDocumentHistory(doc, documentId, limit, offset);
  }

  private async buildManualDocumentHistory(doc: Body, documentId: string, limit: number, offset: number) {
    type HistoryEntry = {
      id: string;
      eventType: "created" | "updated";
      changedSummary: string;
      changedFields: ChangedField[];
      createdAt: string;
      actorName: string;
      versionId: string | null;
    };

    const [versionsRes, createdByName] = await Promise.all([
      this.db.query<{
        id: string;
        version_number: number;
        title: string;
        content_text: string | null;
        changed_summary: string | null;
        changed_fields: ChangedField[] | null;
        created_by_name: string | null;
        created_at: string;
      }>(
        `SELECT v.id, v.version_number, v.title, v.content_text, v.changed_summary, v.changed_fields,
                COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS created_by_name, v.created_at
         FROM knowledge_document_versions v
         LEFT JOIN users u ON u.id = v.created_by
         WHERE v.document_id = $1
         ORDER BY v.version_number ASC`,
        [documentId]
      ),
      this.kbSyncedByName(doc.created_by)
    ]);
    const versions = versionsRes.rows;

    const entries: HistoryEntry[] = [
      {
        id: `${documentId}-added`,
        eventType: "created",
        changedSummary: "Added.",
        changedFields: [],
        createdAt: new Date(doc.created_at).toISOString(),
        actorName: createdByName || "Deleted user",
        versionId: null
      }
    ];

    // Each version row snapshots the document's state right before the edit that superseded it,
    // tagged with that edit's author (see updateKnowledgeDocument) — so the diff FROM one version
    // TO the next (or, for the last version, TO the current live content) is exactly that editor's
    // change, timestamped and attributed to that same row. An edit that lands inside the 15-minute
    // snapshot-throttling window (KB_VERSION_SNAPSHOT_MINUTES) never gets its own row and is folded
    // into whichever transition it happened inside, rather than being silently dropped.
    //
    // That diff is precomputed and stored on the row at write time (updateKnowledgeDocument /
    // restoreKnowledgeDocumentVersion) — reading it back here is a column read, not a re-run of the
    // text diff across the whole history on every page view, which is what made a long timeline's
    // Change History visibly slower to page through the more versions it accumulated. A row written
    // before that shipped has no stored diff (changed_summary IS NULL): computed inline, just for
    // that one row, and cached back onto it so it's O(1) on every future read instead of this one.
    const healPromises: Promise<void>[] = [];
    for (let i = 0; i < versions.length; i++) {
      const v = versions[i];
      let summary: string;
      let fields: ChangedField[];
      if (v.changed_summary !== null && Array.isArray(v.changed_fields)) {
        summary = v.changed_summary;
        fields = v.changed_fields;
      } else {
        const nextState =
          i + 1 < versions.length
            ? { title: versions[i + 1].title, contentText: versions[i + 1].content_text }
            : { title: String(doc.title), contentText: (doc.content_text as string | null) ?? null };
        const diff = summarizeDocumentChange({ title: v.title, contentText: v.content_text }, nextState);
        summary = diff.summary;
        fields = diff.fields;
        // Best-effort cache warm: never blocks or fails the read, and only ever fills a row that's
        // still unhealed — if a concurrent edit already computed a fresher value for this exact row
        // (the narrow case where it was still the "latest" row at the moment both ran), that value
        // must win, so this never overwrites a non-NULL changed_summary.
        healPromises.push(
          this.db
            .query("UPDATE knowledge_document_versions SET changed_summary = $2, changed_fields = $3::jsonb WHERE id = $1 AND changed_summary IS NULL", [
              v.id,
              summary,
              JSON.stringify(fields)
            ])
            .then(() => undefined)
            .catch(() => undefined)
        );
      }
      if (!fields.length) continue;
      entries.push({
        id: v.id,
        eventType: "updated",
        changedSummary: summary,
        changedFields: fields,
        createdAt: new Date(v.created_at).toISOString(),
        actorName: v.created_by_name || "Deleted user",
        versionId: v.id
      });
    }
    if (healPromises.length) void Promise.all(healPromises);

    // Approve/reject already lands in the project activity feed (logProjectActivity), but that feed
    // mixes every kind of activity across the whole project — folding it in here too means this
    // document's own history never omits the one status change that isn't a content edit.
    if (doc.document_type === "ai_memory" && doc.reviewed_at) {
      const reviewedByName = await this.kbSyncedByName(doc.reviewed_by);
      entries.push({
        id: `${documentId}-review`,
        eventType: "updated",
        changedSummary: doc.status === "approved" ? "Marked as Approved." : "Marked as Rejected.",
        changedFields: [],
        createdAt: new Date(doc.reviewed_at).toISOString(),
        actorName: reviewedByName || "Deleted user",
        versionId: null
      });
    }

    entries.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    const boundedLimit = Math.max(1, Math.min(50, limit));
    const boundedOffset = Math.max(0, offset);
    return {
      events: entries.slice(boundedOffset, boundedOffset + boundedLimit),
      hasMore: boundedOffset + boundedLimit < entries.length
    };
  }

  // Display name for the person whose Sync click last rewrote a mirrored document.
  private async kbSyncedByName(userId: unknown): Promise<string | null> {
    if (!userId) return null;
    const res = await this.db
      .query<{ name: string | null }>("SELECT COALESCE(NULLIF(TRIM(name), ''), email) AS name FROM users WHERE id = $1", [userId])
      .catch(() => ({ rows: [] as Array<{ name: string | null }> }));
    return res.rows[0]?.name || null;
  }

  /**
   * "[Document Name] has been updated." / "…has been deleted from the Knowledge Base." for the
   * people with a stake in a KB item: its creator (or uploader) and, for a document, everyone who
   * has commented on it. There is no sharing or watcher concept on KB items (every project member
   * sees every item), so "relevant project users" means those two groups — and a future watcher
   * list is one more source unioned in here. The actor is never told about their own edit.
   *
   * An update notification is limited to one per document per recipient per hour: the editor saves
   * as people type, and a notification per save would bury the bell.
   */
  private async notifyKnowledgeItem(opts: {
    kind: "updated" | "deleted";
    projectId: string;
    actorId: string;
    itemId: string;
    name: string;
    ownerId: string | null;
    isDocument: boolean;
  }): Promise<void> {
    try {
      const recipients: Array<string | null> = [opts.ownerId];
      if (opts.isDocument) {
        const commenters = await this.db.query<{ author_id: string | null }>(
          "SELECT DISTINCT author_id FROM knowledge_document_comments WHERE document_id = $1 AND is_deleted = false",
          [opts.itemId]
        );
        recipients.push(...commenters.rows.map((r) => r.author_id));
      }
      const hour = new Date().toISOString().slice(0, 13);
      await this.legacy.notifyUsers(recipients, {
        type: opts.kind === "updated" ? "kb_document_updated" : "kb_document_deleted",
        title: opts.kind === "updated" ? notificationMessages.kbDocumentUpdated(opts.name) : notificationMessages.kbDocumentDeleted(opts.name),
        // A deleted item has no page to open; its recipients land on the Knowledge Base list.
        link: opts.kind === "updated" ? notificationLinks.knowledgeDocument(opts.projectId, opts.itemId) : notificationLinks.knowledgeBase(opts.projectId),
        dedupeKey: opts.kind === "updated" ? `kb_updated:${opts.itemId}:${hour}` : `kb_deleted:${opts.itemId}`,
        actorId: opts.actorId,
        memberOf: { projectId: opts.projectId }
      });
    } catch (err) {
      this.logger.error(`Knowledge base notification failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async updateKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.legacy.kbDocument(projectId, documentId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    // Provider-owned mirrors are rewritten wholesale by every sync, so an edit here would be
    // silently discarded later. Comments are the writable channel on these documents — they live
    // in knowledge_document_comments, untouched by sync. Enforced here and not only in the editor,
    // since the API is reachable directly.
    if (doc.is_read_only) {
      throw new BadRequestException({
        error: `"${doc.title}" is synced from ${PROVIDER_FOLDER_NAMES[String(doc.source_provider || "")] || "an integration"} and its body can't be edited because the next sync would overwrite your changes. Add a comment on the document instead.`
      });
    }

    const nextTitle = body.title !== undefined ? String(body.title).trim() : doc.title;
    // Renaming detaches the document from the agent: rememberZyraMemory and zyraMemoryText both look
    // it up BY TITLE, so the old memory becomes unreachable and a second, empty one starts.
    if (this.isZyraMemoryDocument(doc) && nextTitle !== doc.title) {
      throw new BadRequestException({
        error: `"${LegacyService.ZYRA_MEMORY_DOC_TITLE}" is managed by Asisten QA and can't be renamed — Asisten QA finds its memory by this title.`
      });
    }
    // Zyra reads this body back as context on every chat turn and generation, so free-form edits
    // (or a document-type/status flip) would feed it unreviewed text. Corrections go through the
    // per-entry endpoints (updateZyraMemoryEntry / deleteZyraMemoryEntry), owner/manager only.
    // Enforced here, not just in the UI, because the API and the MCP update tool both reach it.
    if (this.isZyraMemoryDocument(doc)) {
      const touched = ["contentJson", "contentHtml", "contentText", "documentType", "status"].filter((key) => body[key] !== undefined);
      if (touched.length) {
        throw new BadRequestException({ error: LegacyService.ZYRA_MEMORY_EDIT_ERROR });
      }
    } else if (nextTitle === LegacyService.ZYRA_MEMORY_DOC_TITLE && nextTitle !== doc.title) {
      throw new BadRequestException({ error: LegacyService.ZYRA_MEMORY_RESERVED_TITLE_ERROR });
    }
    const nextJson = body.contentJson !== undefined ? JSON.stringify(body.contentJson) : doc.content_json ? JSON.stringify(doc.content_json) : null;
    const nextHtml = body.contentHtml !== undefined ? body.contentHtml : doc.content_html;
    const nextText = body.contentText !== undefined ? body.contentText : doc.content_text;

    if (!nextTitle && !String(nextText || "").trim()) {
      throw new BadRequestException({ error: "A document needs a title or some content — it can't be saved blank." });
    }
    if (nextTitle.length > KnowledgeService.KB_DOCUMENT_TITLE_MAX_LENGTH) {
      throw new BadRequestException({ error: `Title must be at most ${KnowledgeService.KB_DOCUMENT_TITLE_MAX_LENGTH} characters` });
    }
    this.assertKnowledgeDocumentPayloadSize(body);

    const contentChanged =
      nextTitle !== doc.title || nextHtml !== doc.content_html || nextText !== doc.content_text;

    if (contentChanged) {
      const latest = await this.db.query<{ id: string; title: string; content_text: string | null; created_at: string }>(
        "SELECT id, title, content_text, created_at FROM knowledge_document_versions WHERE document_id = $1 ORDER BY version_number DESC LIMIT 1",
        [documentId]
      );
      const staleMinutes = KnowledgeService.KB_VERSION_SNAPSHOT_MINUTES;
      const isStale =
        !latest.rows[0] ||
        Date.now() - new Date(latest.rows[0].created_at).getTime() > staleMinutes * 60 * 1000;
      if (isStale) {
        // The new row's own diff (what THIS edit changed, relative to the state it snapshots) is
        // fully known right now — old content is what's being captured into the row, new content is
        // nextTitle/nextText — so it's computed once, here, instead of on every future history read.
        const diff = summarizeDocumentChange(
          { title: doc.title, contentText: doc.content_text },
          { title: nextTitle, contentText: nextText }
        );
        // Serialised per document, and sharing its lock key with restoreKnowledgeDocumentVersion —
        // MAX(version_number)+1 alone lets a concurrent edit and a concurrent restore compute the
        // same next number, and the table has no unique constraint to reject the duplicate insert.
        await this.db.transaction(async (client) => {
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`kb-doc-version:${documentId}`]);
          const nextVersion = await client.query<{ max: number }>(
            "SELECT COALESCE(MAX(version_number), 0) + 1 AS max FROM knowledge_document_versions WHERE document_id = $1",
            [documentId]
          );
          await client.query(
            `INSERT INTO knowledge_document_versions
               (document_id, version_number, title, content_json, content_html, content_text, created_by, changed_summary, changed_fields)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb)`,
            [
              documentId,
              nextVersion.rows[0].max,
              doc.title,
              doc.content_json ? JSON.stringify(doc.content_json) : null,
              doc.content_html,
              doc.content_text,
              uid,
              diff.summary,
              JSON.stringify(diff.fields)
            ]
          );
        });
      } else if (latest.rows[0]) {
        // No new row this edit (still inside the snapshot-throttling window) — the existing latest
        // row's "after" state has just moved further along, so its stored diff must move with it.
        // Whatever was stored for it before (from an earlier edit inside this same window) is now
        // superseded; only the diff against the true final state of the window matters once it closes.
        const diff = summarizeDocumentChange(
          { title: latest.rows[0].title, contentText: latest.rows[0].content_text },
          { title: nextTitle, contentText: nextText }
        );
        await this.db.query(
          "UPDATE knowledge_document_versions SET changed_summary = $2, changed_fields = $3::jsonb WHERE id = $1",
          [latest.rows[0].id, diff.summary, JSON.stringify(diff.fields)]
        );
      }
    }

    let nextStatus = doc.status;
    let reviewedBy = doc.reviewed_by;
    let reviewedAt = doc.reviewed_at;
    if (doc.document_type === "ai_memory") {
      if (doc.status === "approved" && contentChanged) {
        nextStatus = "draft";
        reviewedBy = null;
        reviewedAt = null;
      }
      // status transitions for ai_memory only happen via approve/reject endpoints
    } else if (body.status !== undefined) {
      nextStatus = String(body.status);
    }

    const res = await this.db.query(
      `UPDATE knowledge_documents SET title = $2, content_json = $3::jsonb, content_html = $4, content_text = $5,
       document_type = COALESCE($6, document_type), status = $7, reviewed_by = $8, reviewed_at = $9,
       updated_by = $10, updated_at = now()
       WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [documentId, nextTitle, nextJson, nextHtml, nextText, body.documentType || null, nextStatus, reviewedBy, reviewedAt, uid]
    );
    await this.legacy.logProjectActivity(projectId, uid, "updated", "knowledge_document", documentId, nextTitle, {});
    if (contentChanged) this.legacy.enqueueEmbedding(res.rows[0].organization_id, projectId, "document", documentId, "updated");
    // A real edit of a person's document: its title or its content. Zyra's own memory document and
    // read-only provider mirrors are rewritten by the system, not by people, and are not announced.
    if ((contentChanged || nextTitle !== doc.title) && !this.isZyraMemoryDocument(doc)) {
      await this.notifyKnowledgeItem({ kind: "updated", projectId, actorId: uid, itemId: documentId, name: nextTitle || doc.title, ownerId: doc.created_by ?? null, isDocument: true });
    }
    return toCamel(res.rows[0]);
  }

  async moveKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    const folderId = String(body.folderId || "");
    if (!folderId) throw new BadRequestException({ error: "folderId is required" });
    await this.kbFolder(projectId, folderId);

    const res = await this.db.query(
      `UPDATE knowledge_documents SET folder_id = $2, updated_by = $3, updated_at = now()
       WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [documentId, folderId, uid]
    );
    await this.legacy.logProjectActivity(projectId, uid, "moved", "knowledge_document", documentId, res.rows[0].title, {});
    return toCamel(res.rows[0]);
  }

  async duplicateKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const res = await this.db.query(
      `INSERT INTO knowledge_documents (organization_id, project_id, folder_id, title, content_json, content_html, content_text, document_type, status, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'draft', $9, $9) RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [
        project.organization_id,
        projectId,
        doc.folder_id,
        `${doc.title} (copy)`,
        doc.content_json ? JSON.stringify(doc.content_json) : null,
        doc.content_html,
        doc.content_text,
        doc.document_type,
        uid
      ]
    );
    await this.legacy.logProjectActivity(projectId, uid, "duplicated", "knowledge_document", res.rows[0].id, res.rows[0].title, {});
    this.legacy.enqueueEmbedding(project.organization_id, projectId, "document", res.rows[0].id, "created");
    return toCamel(res.rows[0]);
  }

  /** True for the agent-managed memory document, which users may read but not delete or rename. */
  private isZyraMemoryDocument(doc: { title?: unknown }): boolean {
    return String(doc?.title ?? "").trim() === LegacyService.ZYRA_MEMORY_DOC_TITLE;
  }

  async deleteKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (this.isZyraMemoryDocument(doc)) {
      throw new BadRequestException({
        error: `"${LegacyService.ZYRA_MEMORY_DOC_TITLE}" is managed by Asisten QA and can't be deleted — it holds everything Asisten QA has learned about this project. A project owner or manager can remove individual entries from it instead.`
      });
    }
    await this.db.transaction(async (client) => {
      await client.query(
        "UPDATE knowledge_documents SET is_deleted = true, deleted_at = now(), updated_by = $2, updated_at = now() WHERE id = $1",
        [documentId, uid]
      );
      await this.removeKnowledgeChunks(client, "document", [documentId], projectId);
    });
    await this.legacy.logProjectActivity(projectId, uid, "deleted", "knowledge_document", documentId, doc.title, {});
    await this.notifyKnowledgeItem({ kind: "deleted", projectId, actorId: uid, itemId: documentId, name: doc.title, ownerId: doc.created_by ?? null, isDocument: true });
    return { success: true };
  }

  /**
   * Splits Zyra's memory text into its entries — one per `## <ISO timestamp>` heading, in stored
   * (newest-first) order — plus whatever text sits above the first heading. A note runs until the
   * next heading, so the split is lossless: serializeZyraMemory puts it back together.
   */
  private parseZyraMemory(text: string | null | undefined): { unstructured: string; entries: Array<{ id: string; note: string }> } {
    const unstructured: string[] = [];
    const entries: Array<{ id: string; lines: string[] }> = [];
    for (const line of String(text || "").split("\n")) {
      const heading = LegacyService.ZYRA_MEMORY_ENTRY_HEADING_RE.exec(line.trim());
      if (heading) {
        entries.push({ id: heading[1], lines: [] });
        continue;
      }
      (entries.length ? entries[entries.length - 1].lines : unstructured).push(line);
    }
    return {
      unstructured: unstructured.join("\n").trim(),
      entries: entries.map((entry) => ({ id: entry.id, note: entry.lines.join("\n").trim() }))
    };
  }

  private serializeZyraMemory(memory: { unstructured: string; entries: Array<{ id: string; note: string }> }): string {
    return [memory.unstructured, ...memory.entries.map((entry) => `## ${entry.id}\n${entry.note}`.trim())].filter(Boolean).join("\n\n");
  }

  /** Extra detail-response fields: whether this is Zyra's managed memory, and its parsed entries. */
  private zyraMemoryView(doc: Body): { isManagedByZyra: boolean; zyraMemory?: ReturnType<KnowledgeService["parseZyraMemory"]> } {
    if (!this.isZyraMemoryDocument(doc)) return { isManagedByZyra: false };
    return { isManagedByZyra: true, zyraMemory: this.parseZyraMemory(doc.content_text) };
  }

  async updateZyraMemoryEntry(projectId: string, userId: string | null | undefined, documentId: string, entryId: string, body: Body) {
    if (typeof body?.note !== "string") throw new BadRequestException({ error: "note is required" });
    return this.writeZyraMemoryEntry(projectId, userId, documentId, entryId, body.note);
  }

  async deleteZyraMemoryEntry(projectId: string, userId: string | null | undefined, documentId: string, entryId: string) {
    return this.writeZyraMemoryEntry(projectId, userId, documentId, entryId, null);
  }

  /**
   * The only way people change Zyra's memory: replace one entry's note (keeping its timestamp) or
   * remove one entry. Owner/manager only — this text steers Zyra for the whole project. Writes the
   * body the same way rememberZyraMemory does (text + escaped <pre>, content_json cleared so no stale
   * editor copy survives), snapshots a version so View history shows who changed what, and holds the
   * same per-document lock rememberZyraMemory takes, so a correction and Zyra's own append can't
   * overwrite each other.
   */
  private async writeZyraMemoryEntry(projectId: string, userId: string | null | undefined, documentId: string, entryId: string, note: string | null) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);
    if (!this.isZyraMemoryDocument(doc)) {
      throw new BadRequestException({ error: `Memory entries only exist on "${LegacyService.ZYRA_MEMORY_DOC_TITLE}".` });
    }
    this.kbRequireOwnerOrManager(await this.kbProjectRole(uid, projectId));

    const id = String(entryId || "");
    let nextNote: string | null = null;
    if (note !== null) {
      nextNote = note.trim();
      if (!nextNote) throw new BadRequestException({ error: "A memory entry can't be empty — remove it instead." });
      const max = LegacyService.ZYRA_MEMORY_ENTRY_MAX_LENGTH - `## ${id}\n`.length;
      if (nextNote.length > max) throw new BadRequestException({ error: `A memory entry must be at most ${max} characters.` });
      // A timestamp heading inside a note would split it into a second, fabricated entry on the next read.
      if (nextNote.split("\n").some((line) => LegacyService.ZYRA_MEMORY_ENTRY_HEADING_RE.test(line.trim()))) {
        throw new BadRequestException({ error: "A memory entry can't contain a timestamp heading line." });
      }
    }

    const row = await this.db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`kb-doc-version:${documentId}`]);
      // Re-read under the lock: Zyra may have appended since kbDocument above.
      const current = (await client.query(
        `SELECT ${KnowledgeService.KB_DOCUMENT_COLUMNS} FROM knowledge_documents WHERE id = $1 AND is_deleted = false`,
        [documentId]
      )).rows[0];
      if (!current) throw new NotFoundException({ error: "Document not found" });

      const memory = this.parseZyraMemory(current.content_text);
      if (id === LegacyService.ZYRA_MEMORY_UNSTRUCTURED_ID) {
        if (!memory.unstructured) throw new NotFoundException({ error: "Memory entry not found" });
        memory.unstructured = nextNote ?? "";
      } else {
        const index = memory.entries.findIndex((entry) => entry.id === id);
        if (index < 0) throw new NotFoundException({ error: "Memory entry not found" });
        if (nextNote === null) memory.entries.splice(index, 1);
        else memory.entries[index] = { id, note: nextNote };
      }
      const nextText = this.serializeZyraMemory(memory);

      const diff = summarizeDocumentChange(
        { title: current.title, contentText: current.content_text },
        { title: current.title, contentText: nextText }
      );
      const nextVersion = await client.query<{ max: number }>(
        "SELECT COALESCE(MAX(version_number), 0) + 1 AS max FROM knowledge_document_versions WHERE document_id = $1",
        [documentId]
      );
      await client.query(
        `INSERT INTO knowledge_document_versions
           (document_id, version_number, title, content_json, content_html, content_text, created_by, changed_summary, changed_fields)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb)`,
        [
          documentId,
          nextVersion.rows[0].max,
          current.title,
          current.content_json ? JSON.stringify(current.content_json) : null,
          current.content_html,
          current.content_text,
          uid,
          diff.summary,
          JSON.stringify(diff.fields)
        ]
      );
      return (await client.query(
        `UPDATE knowledge_documents SET content_text = $2, content_html = $3, content_json = NULL, updated_by = $4, updated_at = now()
         WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
        [documentId, nextText, `<pre>${escapeHtml(nextText)}</pre>`, uid]
      )).rows[0];
    });

    await this.legacy.logProjectActivity(projectId, uid, "updated", "knowledge_document", documentId, row.title, {
      memoryEntry: id,
      change: nextNote === null ? "removed" : "edited"
    });
    this.legacy.enqueueEmbedding(row.organization_id, projectId, "document", documentId, "updated");
    return { ...toCamel(row), ...this.zyraMemoryView(row) };
  }

  async restoreKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (!isUuid(documentId)) throw new NotFoundException({ error: "Document not found" });
    const res = await this.db.query(
      `UPDATE knowledge_documents SET is_deleted = false, deleted_at = NULL, updated_by = $2, updated_at = now()
       WHERE id = $1 AND project_id = $3 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [documentId, uid, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Document not found" });
    this.legacy.enqueueEmbedding(res.rows[0].organization_id, projectId, "document", documentId, "updated");
    await this.legacy.logProjectActivity(projectId, uid, "restored", "knowledge_document", documentId, res.rows[0].title, {});
    return toCamel(res.rows[0]);
  }

  // ─── Knowledge Base v2: document comments ──────────────────────────────────
  // Google-Docs-shaped discussion on a document: one level of threading (root + replies),
  // resolvable per thread, optionally anchored to a quoted passage. Comments are stored apart
  // from the body, which is what lets them work on a read-only provider mirror whose body is
  // rewritten by every sync.

  private static readonly KB_COMMENT_COLUMNS = `c.id, c.document_id, c.parent_comment_id, c.author_id, c.body,
    c.anchor_text, c.anchor_start, c.anchor_end, c.is_resolved, c.resolved_by, c.resolved_at,
    c.created_at, c.updated_at`;

  private kbCommentView(row: Body): Body {
    return {
      id: String(row.id),
      documentId: String(row.document_id),
      parentCommentId: row.parent_comment_id ? String(row.parent_comment_id) : null,
      authorId: row.author_id ? String(row.author_id) : null,
      authorName: row.author_name ? String(row.author_name) : "Unknown",
      body: String(row.body || ""),
      anchorText: row.anchor_text ? String(row.anchor_text) : null,
      anchorStart: row.anchor_start === null || row.anchor_start === undefined ? null : Number(row.anchor_start),
      anchorEnd: row.anchor_end === null || row.anchor_end === undefined ? null : Number(row.anchor_end),
      isResolved: !!row.is_resolved,
      resolvedBy: row.resolved_by ? String(row.resolved_by) : null,
      resolvedByName: row.resolved_by_name ? String(row.resolved_by_name) : null,
      resolvedAt: row.resolved_at ? new Date(row.resolved_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      replies: [] as Body[]
    };
  }

  async listKnowledgeDocumentComments(projectId: string, userId: string | null | undefined, documentId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.kbDocument(projectId, documentId);

    const res = await this.db.query(
      `SELECT ${KnowledgeService.KB_COMMENT_COLUMNS},
              COALESCE(NULLIF(TRIM(a.name), ''), a.email) AS author_name,
              COALESCE(NULLIF(TRIM(r.name), ''), r.email) AS resolved_by_name
       FROM knowledge_document_comments c
       LEFT JOIN users a ON a.id = c.author_id
       LEFT JOIN users r ON r.id = c.resolved_by
       WHERE c.document_id = $1 AND c.is_deleted = false
       ORDER BY c.created_at ASC`,
      [documentId]
    );

    // Assembled into threads here rather than with a recursive CTE: nesting is one level deep, so
    // a single ordered pass is both simpler and cheaper.
    const roots: Body[] = [];
    const byId = new Map<string, Body>();
    for (const row of res.rows) {
      const view = this.kbCommentView(row);
      byId.set(view.id, view);
      if (!view.parentCommentId) roots.push(view);
    }
    for (const row of res.rows) {
      const parentId = row.parent_comment_id ? String(row.parent_comment_id) : null;
      if (!parentId) continue;
      // A reply whose root was deleted has nowhere to hang; promoting it would silently reorder
      // the conversation, so it is dropped from the view (the row itself is untouched).
      byId.get(parentId)?.replies.push(byId.get(String(row.id))!);
    }

    const openCount = roots.filter((thread) => !thread.isResolved).length;
    return { list: roots, total: roots.length, openCount };
  }

  async createKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);

    const text = String(body?.body ?? "").trim();
    if (!text) throw new BadRequestException({ error: "Comment cannot be empty." });
    if (text.length > 10000) throw new BadRequestException({ error: "Comment is too long (10,000 character limit)." });

    const parentCommentId = body?.parentCommentId ? String(body.parentCommentId) : null;
    if (parentCommentId) {
      if (!isUuid(parentCommentId))
        throw new NotFoundException({ error: "The comment you're replying to no longer exists." });
      const parent = await this.db.query<{ id: string; parent_comment_id: string | null }>(
        "SELECT id, parent_comment_id FROM knowledge_document_comments WHERE id = $1 AND document_id = $2 AND is_deleted = false",
        [parentCommentId, documentId]
      );
      if (!parent.rows[0]) throw new NotFoundException({ error: "The comment you're replying to no longer exists." });
      // Threads stay one level deep — a reply to a reply joins the same thread instead.
      if (parent.rows[0].parent_comment_id) {
        throw new BadRequestException({ error: "Reply to the top comment of the thread instead of to another reply." });
      }
    }

    // Only a thread root can carry an anchor; the CHECK in V73 enforces the same shape.
    const anchorText = !parentCommentId && body?.anchorText ? String(body.anchorText).slice(0, 2000) : null;
    const anchorStart = anchorText && Number.isFinite(Number(body?.anchorStart)) ? Math.max(0, Number(body.anchorStart)) : null;
    const anchorEnd = anchorText && Number.isFinite(Number(body?.anchorEnd)) ? Math.max(0, Number(body.anchorEnd)) : null;

    const res = await this.db.query(
      `INSERT INTO knowledge_document_comments
         (organization_id, project_id, document_id, parent_comment_id, author_id, body, anchor_text, anchor_start, anchor_end)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [doc.organization_id, projectId, documentId, parentCommentId, uid, text, anchorText, anchorStart, anchorEnd]
    );
    await this.legacy.logProjectActivity(projectId, uid, parentCommentId ? "replied" : "commented", "knowledge_document", documentId, doc.title, {
      commentId: res.rows[0].id
    });
    if (parentCommentId) {
      await this.bugs.notifyCommentReply({
        table: "knowledge_document_comments",
        parentCommentId,
        commentId: String(res.rows[0].id),
        projectId,
        actorId: uid,
        link: notificationLinks.knowledgeDocument(projectId, documentId)
      });
    }
    return this.getKnowledgeDocumentComment(projectId, res.rows[0].id);
  }

  private async getKnowledgeDocumentComment(projectId: string, commentId: string): Promise<Body> {
    const res = await this.db.query(
      `SELECT ${KnowledgeService.KB_COMMENT_COLUMNS},
              COALESCE(NULLIF(TRIM(a.name), ''), a.email) AS author_name,
              COALESCE(NULLIF(TRIM(r.name), ''), r.email) AS resolved_by_name
       FROM knowledge_document_comments c
       LEFT JOIN users a ON a.id = c.author_id
       LEFT JOIN users r ON r.id = c.resolved_by
       WHERE c.id = $1 AND c.project_id = $2 AND c.is_deleted = false`,
      [commentId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "Comment not found" });
    return this.kbCommentView(res.rows[0]);
  }

  async updateKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, commentId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(commentId)) throw new NotFoundException({ error: "Comment not found" });
    const existing = await this.db.query<{ id: string; author_id: string | null; parent_comment_id: string | null; document_id: string }>(
      "SELECT id, author_id, parent_comment_id, document_id FROM knowledge_document_comments WHERE id = $1 AND project_id = $2 AND is_deleted = false",
      [commentId, projectId]
    );
    const comment = existing.rows[0];
    if (!comment) throw new NotFoundException({ error: "Comment not found" });
    const role = await this.kbProjectRole(uid, projectId);

    // Editing wording is the author's alone — a manager rewriting someone else's comment would
    // misattribute it. Resolving is a triage action, so it follows the usual KB mutate rule.
    if (body?.body !== undefined) {
      if (comment.author_id !== uid) throw new ForbiddenException({ error: "You can only edit your own comments" });
      const text = String(body.body).trim();
      if (!text) throw new BadRequestException({ error: "Comment cannot be empty." });
      if (text.length > 10000) throw new BadRequestException({ error: "Comment is too long (10,000 character limit)." });
      await this.db.query("UPDATE knowledge_document_comments SET body = $2, updated_at = now() WHERE id = $1", [commentId, text]);
    }

    if (body?.isResolved !== undefined) {
      if (comment.parent_comment_id) throw new BadRequestException({ error: "Resolve the whole thread from its top comment." });
      this.kbRequireMutateAccess(role, comment.author_id, uid);
      const resolved = !!body.isResolved;
      await this.db.query(
        `UPDATE knowledge_document_comments
         SET is_resolved = $2, resolved_by = $3, resolved_at = $4, updated_at = now()
         WHERE id = $1`,
        [commentId, resolved, resolved ? uid : null, resolved ? new Date().toISOString() : null]
      );
    }

    return this.getKnowledgeDocumentComment(projectId, commentId);
  }

  async deleteKnowledgeDocumentComment(projectId: string, userId: string | null | undefined, commentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    if (!isUuid(commentId)) throw new NotFoundException({ error: "Comment not found" });
    const existing = await this.db.query<{ id: string; author_id: string | null }>(
      "SELECT id, author_id FROM knowledge_document_comments WHERE id = $1 AND project_id = $2 AND is_deleted = false",
      [commentId, projectId]
    );
    const comment = existing.rows[0];
    if (!comment) throw new NotFoundException({ error: "Comment not found" });
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireMutateAccess(role, comment.author_id, uid);

    // Soft delete, and take the thread's replies with it so no orphans are left behind.
    await this.db.query(
      `UPDATE knowledge_document_comments
       SET is_deleted = true, deleted_at = now(), updated_at = now()
       WHERE id = $1 OR parent_comment_id = $1`,
      [commentId]
    );
    return { success: true };
  }

  // ─── Knowledge Base v2: files ──────────────────────────────────────────────

  static readonly KB_MAX_UPLOAD_SIZE = Number(process.env.MAX_UPLOAD_SIZE) || 100 * 1024 * 1024;
  // Archives (zip) and executables (exe) are deliberately excluded — a zip can hide anything,
  // including an executable, past this extension check.
  static readonly KB_ALLOWED_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "webp", "svg",
    "pdf", "doc", "docx", "txt", "md",
    "xls", "xlsx", "csv",
    "ppt", "pptx",
    "js", "ts", "java", "py", "json", "xml", "yaml", "yml", "sql", "html", "css",
    "mp3", "wav", "m4a",
    "mp4", "mov", "webm"
  ]);
  // Extensions we can read as plain UTF-8 text without any parsing library.
  static readonly KB_PLAINTEXT_EXTENSIONS = new Set([
    "txt", "md", "csv", "json", "xml", "yaml", "yml", "sql", "html", "css", "js", "ts", "java", "py"
  ]);
  // exceljs only reads the Open XML .xlsx format — legacy binary .xls is not supported, the same
  // limitation mammoth has for .doc below. .xls stays in KB_ALLOWED_EXTENSIONS so the upload still
  // succeeds; it just contributes no extracted text to Zyra's context.
  static readonly KB_SPREADSHEET_EXTENSIONS = new Set(["xlsx"]);
  static readonly KB_PDF_EXTENSIONS = new Set(["pdf"]);
  // mammoth only reads the Open XML .docx format — legacy binary .doc is not supported.
  static readonly KB_DOCX_EXTENSIONS = new Set(["docx"]);
  // webp/svg are excluded: the underlying OCR engine's image decoder reliably supports
  // only png/jpg/bmp, so webp would silently produce no text.
  static readonly KB_IMAGE_OCR_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);
  // Whisper accepts these containers directly (audio track only, no ffmpeg needed for the
  // video ones) — .mov is intentionally excluded, OpenAI's endpoint doesn't accept it.
  static readonly KB_AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a"]);
  static readonly KB_TRANSCRIBABLE_VIDEO_EXTENSIONS = new Set(["mp4", "webm"]);
  static readonly KB_EXTRACTED_TEXT_LIMIT = 20000;
  static readonly KB_TESSDATA_PATH = process.env.TESSDATA_PATH || "/app/tessdata";

  // exceljs models a row as a sparse array, so cells are read positionally up to the sheet's column
  // count rather than by iterating only the cells that exist — otherwise a row with a gap in the
  // middle would shift every later column one to the left.
  // Best-effort text extraction so Zyra's knowledge-base context can include file contents,
  // not just file names. Audio/video transcription is handled separately (transcribeKnowledgeFile)
  // since it calls out to an AI provider and can take a while.
  //
  // XLSX/PDF/DOCX (the CPU/WASM-heavy formats) run through KbExtractionRunnerService, which offloads
  // them onto a worker_threads pool so a large upload no longer blocks every other concurrent
  // request on this process — only the uploader's own response still waits for the result, exactly
  // as before. Plain text is a trivial buffer.toString slice, not worth a worker round trip; image
  // OCR already runs inside its own tesseract.js worker via ocrImageText below.
  private async extractKnowledgeFileText(buffer: Buffer, ext: string): Promise<string | null> {
    try {
      if (KnowledgeService.KB_PLAINTEXT_EXTENSIONS.has(ext)) {
        return buffer.toString("utf8").slice(0, KnowledgeService.KB_EXTRACTED_TEXT_LIMIT);
      }
      if (KnowledgeService.KB_SPREADSHEET_EXTENSIONS.has(ext)) {
        return await this.kbExtractionRunner.extract(buffer, "xlsx", KnowledgeService.KB_EXTRACTED_TEXT_LIMIT);
      }
      if (KnowledgeService.KB_PDF_EXTENSIONS.has(ext)) {
        return await this.kbExtractionRunner.extract(buffer, "pdf", KnowledgeService.KB_EXTRACTED_TEXT_LIMIT);
      }
      if (KnowledgeService.KB_DOCX_EXTENSIONS.has(ext)) {
        return await this.kbExtractionRunner.extract(buffer, "docx", KnowledgeService.KB_EXTRACTED_TEXT_LIMIT);
      }
      if (KnowledgeService.KB_IMAGE_OCR_EXTENSIONS.has(ext)) {
        return await this.ocrImageText(buffer);
      }
    } catch (err) {
      this.logger.warn(`Knowledge-base text extraction failed for .${ext} file: ${err instanceof Error ? err.message : err}`);
    }
    return null;
  }

  // OCR reads the English language model baked into the image at build time (see Dockerfile)
  // so it works fully offline. Falls back to null (no extractable text) if that data isn't
  // present — e.g. running outside the built container image.
  private async ocrImageText(buffer: Buffer): Promise<string | null> {
    if (!fs.existsSync(path.join(KnowledgeService.KB_TESSDATA_PATH, "eng.traineddata.gz"))) {
      this.logger.warn(`OCR skipped — no tessdata found at ${KnowledgeService.KB_TESSDATA_PATH}`);
      return null;
    }
    /*
     * errorHandler is not optional here, despite the try/catch around every caller.
     *
     * tesseract.js's worker message handler does `if (errorHandler) errorHandler(data); else throw
     * Error(data)` (createWorker.js). That throw happens inside the worker's message callback, not
     * inside the promise recognize() returns — so it lands as an uncaught exception and takes the
     * whole Node process down. An image libpng cannot decode is enough to trigger it, which made
     * uploading one slightly-corrupt PNG to a knowledge base a way for any project member to
     * restart the API for everybody.
     *
     * With a handler installed, the same failure only rejects recognize(), which the caller's catch
     * already turns into "no extractable text".
     */
    const worker = await createWorker("eng", 1, {
      langPath: KnowledgeService.KB_TESSDATA_PATH,
      cachePath: KnowledgeService.KB_TESSDATA_PATH,
      gzip: true,
      errorHandler: (error: unknown) => {
        this.logger.warn(`OCR worker reported an error: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    try {
      const { data } = await worker.recognize(buffer);
      return String(data.text || "").trim().slice(0, KnowledgeService.KB_EXTRACTED_TEXT_LIMIT) || null;
    } finally {
      await worker.terminate();
    }
  }

  // Async speech-to-text for uploaded audio/video files, fired-and-forgotten from
  // uploadKnowledgeFiles (mirrors the processZyraTask pattern used for AI task generation)
  // so a multi-minute meeting recording doesn't block the upload HTTP response. Only attempted
  // when the project has an OpenAI key allocated — no other provider offers a compatible
  // transcription endpoint we can safely assume the shape of.
  private async transcribeKnowledgeFile(projectId: string, fileId: string, buffer: Buffer, ext: string, mimeType: string, fileName: string): Promise<void> {
    try {
      const project = await this.db.query<{ organization_id: string }>("SELECT organization_id FROM projects WHERE id = $1", [projectId]);
      const allocation = await this.legacy.zyraAiAllocation(projectId);
      const key = allocation.key;
      if (!key || String(key.provider || "").toLowerCase() !== "openai") {
        await this.db.query("UPDATE knowledge_files SET extraction_status = 'unsupported' WHERE id = $1", [fileId]);
        return;
      }
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType || "application/octet-stream" }), fileName);
      form.append("model", "whisper-1");
      const authHeader = String(key.auth_header_name || "Authorization");
      const scheme = String(key.auth_scheme || "Bearer").trim();
      const headers: Record<string, string> = {};
      headers[authHeader] = scheme ? `${scheme} ${key.api_key}` : String(key.api_key);
      const res = await safeFetch(normalizeAudioTranscriptionsUrl(key.base_url), { method: "POST", headers, body: form });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({} as Body)) as Body;
        const rawMessage = String(errBody.error?.message || errBody.error || res.status);
        throw new Error(rawMessage);
      }
      const data = await res.json() as Body;
      const text = String(data.text || "").trim().slice(0, KnowledgeService.KB_EXTRACTED_TEXT_LIMIT);
      await this.db.query(
        "UPDATE knowledge_files SET extracted_text = $2, extraction_status = 'ready', updated_at = now() WHERE id = $1",
        [fileId, text || null]
      );
      if (text) this.legacy.enqueueEmbedding(project.rows[0]?.organization_id, projectId, "file", fileId, "transcribed");
    } catch (err) {
      this.logger.warn(`Knowledge-base transcription failed for file ${fileId}: ${err instanceof Error ? err.message : err}`);
      await this.db.query("UPDATE knowledge_files SET extraction_status = 'failed', updated_at = now() WHERE id = $1", [fileId]).catch(() => undefined);
    }
  }

  /**
   * A knowledge file as it goes to a client, with the storage key removed.
   *
   * storage_key is the object's address inside the bucket. Handing it out contradicts the rule
   * getAccessUrl states for itself ("Never expose storage_key/paths to the client directly") and
   * undermines the download route's whole purpose: every read is supposed to pass through an
   * access check first, and a caller holding the key can address the object without one wherever
   * the bucket is reachable. file_name is dropped with it — it is the generated basename of that
   * same key, not a name any user chose (original_file_name is the one the UI shows).
   */
  private kbFileView(row: Body): Body {
    const camelled = toCamel(row);
    delete camelled.storageKey;
    delete camelled.fileName;
    return camelled;
  }

  private async kbFile(projectId: string, fileId: string): Promise<Body> {
    if (!isUuid(fileId)) throw new NotFoundException({ error: "File not found" });
    const res = await this.db.query(
      "SELECT * FROM knowledge_files WHERE id = $1 AND project_id = $2 AND is_deleted = false",
      [fileId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "File not found" });
    return res.rows[0];
  }

  private async kbUniqueFileName(folderId: string, desiredName: string): Promise<string> {
    const ext = path.extname(desiredName);
    const base = path.basename(desiredName, ext);
    const existing = await this.db.query<{ original_file_name: string }>(
      "SELECT original_file_name FROM knowledge_files WHERE folder_id = $1 AND is_deleted = false",
      [folderId]
    );
    const taken = new Set(existing.rows.map((row) => row.original_file_name));
    if (!taken.has(desiredName)) return desiredName;
    let i = 1;
    while (taken.has(`${base} (${i})${ext}`)) i += 1;
    return `${base} (${i})${ext}`;
  }

  async uploadKnowledgeFiles(
    projectId: string,
    userId: string | null | undefined,
    folderId: string,
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }>
  ) {
    const uid = this.requireUser(userId);
    const project = await this.legacy.requireProjectAccess(uid, projectId);
    if (!folderId) throw new BadRequestException({ error: "folderId is required" });
    await this.kbFolder(projectId, folderId);
    if (!files || files.length === 0) throw new BadRequestException({ error: "No files were uploaded" });
    await this.planLimits.assertStorageAvailable(
      project.organization_id,
      files.reduce((sum, file) => sum + file.size, 0)
    );

    // Files are held in memory (never touch disk) until the whole batch passes validation,
    // so a single unsupported file rejects the batch atomically with nothing left behind —
    // this holds regardless of storage backend (local disk or S3-compatible).
    const invalid = files.find((file) => !KnowledgeService.KB_ALLOWED_EXTENSIONS.has(path.extname(file.originalname).replace(/^\./, "").toLowerCase()));
    if (invalid) {
      throw new BadRequestException({ error: `This file type is not supported: ${invalid.originalname}` });
    }

    const created: Body[] = [];
    for (const file of files) {
      const ext = path.extname(file.originalname).replace(/^\./, "").toLowerCase();
      const originalFileName = await this.kbUniqueFileName(folderId, file.originalname);
      const storageKey = `knowledge-base/${project.organization_id}/${projectId}/${randomUUID()}${ext ? `.${ext}` : ""}`;
      const contentType = safeContentType(file.mimetype, file.originalname);
      await this.storage.put(storageKey, file.buffer, contentType);
      // Audio/video transcription is slow (calls an external AI provider) and shouldn't block
      // the upload response — it's kicked off after insert, below, and fills in extracted_text
      // asynchronously. Everything else extracts synchronously (local CPU/WASM work only).
      const isTranscribable = KnowledgeService.KB_AUDIO_EXTENSIONS.has(ext) || KnowledgeService.KB_TRANSCRIBABLE_VIDEO_EXTENSIONS.has(ext);
      const extractedText = isTranscribable ? null : await this.extractKnowledgeFileText(file.buffer, ext);
      const extractionStatus = isTranscribable ? "pending" : null;
      const res = await this.db.query(
        `INSERT INTO knowledge_files (organization_id, project_id, folder_id, file_name, original_file_name, mime_type, file_extension, file_size, storage_key, uploaded_by, extracted_text, extraction_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [project.organization_id, projectId, folderId, path.basename(storageKey), originalFileName, contentType, ext, file.size, storageKey, uid, extractedText, extractionStatus]
      );
      created.push(this.kbFileView(res.rows[0]));
      await this.legacy.logProjectActivity(projectId, uid, "uploaded", "knowledge_file", res.rows[0].id, originalFileName, {});
      if (isTranscribable) {
        // Embedding is enqueued once the transcript lands (transcribeKnowledgeFile), not here —
        // there's no content yet for audio/video at upload time.
        void this.transcribeKnowledgeFile(projectId, res.rows[0].id, file.buffer, ext, file.mimetype, originalFileName).catch(() => undefined);
      } else {
        this.legacy.enqueueEmbedding(project.organization_id, projectId, "file", res.rows[0].id, "created");
      }
    }
    return { list: created, total: created.length };
  }

  async getKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const file = await this.kbFile(projectId, fileId);
    const breadcrumb = await this.kbBreadcrumb(file.folder_id);
    return { ...this.kbFileView(file), breadcrumb };
  }

  async updateKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const file = await this.kbFile(projectId, fileId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);

    const nextName = body.originalFileName ? String(body.originalFileName).trim() : file.original_file_name;
    const res = await this.db.query(
      "UPDATE knowledge_files SET original_file_name = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [fileId, nextName]
    );
    await this.legacy.logProjectActivity(projectId, uid, "renamed", "knowledge_file", fileId, nextName, {});
    return this.kbFileView(res.rows[0]);
  }

  async moveKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const file = await this.kbFile(projectId, fileId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    const folderId = String(body.folderId || "");
    if (!folderId) throw new BadRequestException({ error: "folderId is required" });
    await this.kbFolder(projectId, folderId);

    const res = await this.db.query(
      "UPDATE knowledge_files SET folder_id = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [fileId, folderId]
    );
    await this.legacy.logProjectActivity(projectId, uid, "moved", "knowledge_file", fileId, res.rows[0].original_file_name, {});
    return this.kbFileView(res.rows[0]);
  }

  async deleteKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const file = await this.kbFile(projectId, fileId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    await this.db.transaction(async (client) => {
      await client.query("UPDATE knowledge_files SET is_deleted = true, deleted_at = now(), updated_at = now() WHERE id = $1", [fileId]);
      await this.removeKnowledgeChunks(client, "file", [fileId], projectId);
    });
    await this.legacy.logProjectActivity(projectId, uid, "deleted", "knowledge_file", fileId, file.original_file_name, {});
    await this.notifyKnowledgeItem({ kind: "deleted", projectId, actorId: uid, itemId: fileId, name: String(file.original_file_name ?? "File"), ownerId: file.uploaded_by ?? null, isDocument: false });
    return { success: true };
  }

  async restoreKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (!isUuid(fileId)) throw new NotFoundException({ error: "File not found" });
    const res = await this.db.query(
      "UPDATE knowledge_files SET is_deleted = false, deleted_at = NULL, updated_at = now() WHERE id = $1 AND project_id = $2 RETURNING *",
      [fileId, projectId]
    );
    if (!res.rows[0]) throw new NotFoundException({ error: "File not found" });
    this.legacy.enqueueEmbedding(res.rows[0].organization_id, projectId, "file", fileId, "created");
    await this.legacy.logProjectActivity(projectId, uid, "restored", "knowledge_file", fileId, res.rows[0].original_file_name, {});
    return this.kbFileView(res.rows[0]);
  }

  // ─── Knowledge Base v2: trash & permanent delete ───────────────────────────

  async listKnowledgeTrash(projectId: string, userId: string | null | undefined) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);

    const [folders, docs, files] = await Promise.all([
      this.db.query(
        `SELECT id, parent_folder_id, name, description, deletion_reason, source_provider, deleted_at, updated_at
         FROM knowledge_folders
         WHERE project_id = $1 AND is_deleted = true AND is_root = false
           AND (deletion_reason IS NULL OR deletion_reason <> 'integration_disconnect')
         ORDER BY deleted_at DESC NULLS LAST, updated_at DESC LIMIT 100`,
        [projectId]
      ),
      this.db.query(
        `SELECT id, folder_id, title, document_type, status, deleted_at, updated_at
         FROM knowledge_documents
         WHERE project_id = $1 AND is_deleted = true
         ORDER BY deleted_at DESC NULLS LAST, updated_at DESC LIMIT 100`,
        [projectId]
      ),
      this.db.query(
        `SELECT * FROM knowledge_files
         WHERE project_id = $1 AND is_deleted = true
         ORDER BY deleted_at DESC NULLS LAST, updated_at DESC LIMIT 100`,
        [projectId]
      )
    ]);

    const items: Body[] = [
      ...folders.rows.map((r) => ({ ...toCamel(r), type: "folder" })),
      ...docs.rows.map((r) => ({ ...toCamel(r), type: "document" })),
      ...files.rows.map((r) => ({ ...this.kbFileView(r), type: "file" }))
    ];
    items.sort((a, b) => new Date(b.deletedAt || b.updatedAt || 0).getTime() - new Date(a.deletedAt || a.updatedAt || 0).getTime());

    return { list: items, total: items.length };
  }

  async permanentDeleteKnowledgeFolder(projectId: string, userId: string | null | undefined, folderId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (!isUuid(folderId)) throw new NotFoundException({ error: "Folder not found" });

    const existing = await this.db.query<{ id: string; name: string; is_root: boolean; is_deleted: boolean }>(
      "SELECT id, name, is_root, is_deleted FROM knowledge_folders WHERE id = $1 AND project_id = $2",
      [folderId, projectId]
    );
    if (!existing.rows[0]) throw new NotFoundException({ error: "Folder not found" });
    if (existing.rows[0].is_root) throw new BadRequestException({ error: "The root folder cannot be deleted" });

    const filesToPurge = await this.db.query<{ id: string; storage_key: string }>(
      `${KnowledgeService.DESCENDANTS_CTE} SELECT id, storage_key FROM knowledge_files WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $2`,
      [[folderId], projectId]
    );

    await this.db.transaction(async (client) => {
      const cte = KnowledgeService.DESCENDANTS_CTE;
      const docIdsRes = await client.query<{ id: string }>(
        `${cte} SELECT id FROM knowledge_documents WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $2`,
        [[folderId], projectId]
      );
      await this.removeKnowledgeChunks(client, "document", docIdsRes.rows.map((r) => r.id), projectId);
      await this.removeKnowledgeChunks(client, "file", filesToPurge.rows.map((r) => r.id), projectId);
      await client.query(
        `${cte} DELETE FROM knowledge_files WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $2`,
        [[folderId], projectId]
      );
      await client.query(
        `${cte} DELETE FROM knowledge_documents WHERE folder_id IN (SELECT id FROM descendants) AND project_id = $2`,
        [[folderId], projectId]
      );
      await client.query(
        `${cte} DELETE FROM knowledge_folders WHERE id IN (SELECT id FROM descendants) AND project_id = $2 AND is_root = false`,
        [[folderId], projectId]
      );
    });

    await Promise.all(
      filesToPurge.rows.map((row) =>
        this.storage
          .delete(row.storage_key)
          .catch((error) => this.logger.warn(`Failed to delete storage object ${row.storage_key}: ${error}`))
      )
    );
    await this.legacy.logProjectActivity(projectId, uid, "permanently_deleted", "knowledge_folder", folderId, existing.rows[0].name, {});
    return { success: true };
  }

  async permanentDeleteKnowledgeDocument(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (!isUuid(documentId)) throw new NotFoundException({ error: "Document not found" });

    const doc = await this.db.query<{ id: string; title: string }>(
      "SELECT id, title FROM knowledge_documents WHERE id = $1 AND project_id = $2",
      [documentId, projectId]
    );
    if (!doc.rows[0]) throw new NotFoundException({ error: "Document not found" });
    if (this.isZyraMemoryDocument(doc.rows[0])) {
      throw new BadRequestException({ error: `"${LegacyService.ZYRA_MEMORY_DOC_TITLE}" is managed by Asisten QA and can't be deleted.` });
    }

    await this.db.transaction(async (client) => {
      await this.removeKnowledgeChunks(client, "document", [documentId], projectId);
      await client.query("DELETE FROM knowledge_documents WHERE id = $1 AND project_id = $2", [documentId, projectId]);
    });
    await this.legacy.logProjectActivity(projectId, uid, "permanently_deleted", "knowledge_document", documentId, doc.rows[0].title, {});
    return { success: true };
  }

  async permanentDeleteKnowledgeFile(projectId: string, userId: string | null | undefined, fileId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    if (!isUuid(fileId)) throw new NotFoundException({ error: "File not found" });

    const file = await this.db.query<{ id: string; original_file_name: string; storage_key: string }>(
      "SELECT id, original_file_name, storage_key FROM knowledge_files WHERE id = $1 AND project_id = $2",
      [fileId, projectId]
    );
    if (!file.rows[0]) throw new NotFoundException({ error: "File not found" });

    await this.db.transaction(async (client) => {
      await this.removeKnowledgeChunks(client, "file", [fileId], projectId);
      await client.query("DELETE FROM knowledge_files WHERE id = $1 AND project_id = $2", [fileId, projectId]);
    });
    if (file.rows[0].storage_key) {
      await this.storage
        .delete(file.rows[0].storage_key)
        .catch((error) => this.logger.warn(`Failed to delete storage object ${file.rows[0].storage_key}: ${error}`));
    }
    await this.legacy.logProjectActivity(projectId, uid, "permanently_deleted", "knowledge_file", fileId, file.rows[0].original_file_name, {});
    return { success: true };
  }

  // Resolves how to serve a file's bytes after the caller's own access check has passed:
  // a short-lived presigned redirect URL when storage is S3-compatible, or a local path to
  // stream when storage is local disk. Never expose storage_key/paths to the client directly.
  async getKnowledgeFileAccess(projectId: string, userId: string | null | undefined, fileId: string, inline: boolean) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const file = await this.kbFile(projectId, fileId);
    if (!file.storage_key || !(await this.storage.exists(file.storage_key))) {
      throw new NotFoundException({ error: "File content is not available" });
    }
    const ext = String(file.file_extension || "").toLowerCase().replace(/^\./, "");
    // Plaintext previews are fetched client-side with credentials to our own API; streaming them
    // directly (instead of redirecting to a presigned URL) avoids needing the storage bucket's
    // CORS policy to allow credentialed cross-origin requests.
    // Decided by the extension the server recorded, not the type the uploader claimed: Chrome sends
    // `video/mp2t` for a .ts and `text/html` is one header away from a script.
    const textPreview = inline && KnowledgeService.KB_PLAINTEXT_EXTENSIONS.has(ext);
    const delivery = textPreview ? PLAIN_TEXT_DELIVERY : resolveFileDelivery(file.mime_type, file.original_file_name, inline);
    if (textPreview) {
      // The exists() check above is a no-op on S3 (it answers true and lets the signed-URL request
      // do the checking), so this branch — the only one that reads the bytes here rather than
      // redirecting — is where a missing object actually surfaces. Without the catch it escapes as
      // a 500, reporting a server fault for a file that is merely gone.
      const buffer = await this.storage.getBuffer(file.storage_key).catch(() => null);
      if (!buffer) throw new NotFoundException({ error: "File content is not available" });
      return { buffer, ...delivery, originalFileName: file.original_file_name };
    }
    const access = await this.storage.getAccessUrl(file.storage_key, { filename: file.original_file_name, ...delivery });
    return withDelivery(access, delivery, file.original_file_name);
  }

  // ─── Knowledge Base v2: search ─────────────────────────────────────────────

  async searchKnowledgeBase(projectId: string, userId: string | null | undefined, query: Body) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    const q = String(query.q || "").trim();
    if (!q) return { list: [], total: 0 };
    const type = String(query.type || "all").toLowerCase();

    let dateClause = "";
    const dateFilter = String(query.date || "").toLowerCase();
    if (dateFilter === "today") dateClause = "AND updated_at >= date_trunc('day', now())";
    else if (dateFilter === "week") dateClause = "AND updated_at >= now() - interval '7 days'";
    else if (dateFilter === "month") dateClause = "AND updated_at >= now() - interval '30 days'";

    const results: Body[] = [];

    if (type === "all" || type === "folder") {
      const res = await this.db.query(
        `SELECT * FROM knowledge_folders WHERE project_id = $1 AND is_deleted = false AND name ILIKE $2 ${dateClause} LIMIT 50`,
        [projectId, `%${q}%`]
      );
      results.push(...res.rows.map((row) => Object.assign(toCamel(row), { type: "folder" })));
    }
    if (type === "all" || type === "document") {
      const res = await this.db.query(
        `SELECT * FROM knowledge_documents
         WHERE project_id = $1 AND is_deleted = false
         AND (search_vector @@ plainto_tsquery('english', $2) OR title ILIKE $3) ${dateClause}
         ORDER BY ts_rank(search_vector, plainto_tsquery('english', $2)) DESC LIMIT 50`,
        [projectId, q, `%${q}%`]
      );
      results.push(
        ...res.rows.map((row) => {
          const camelled = toCamel(row);
          delete camelled.searchVector;
          return Object.assign(camelled, { type: "document" });
        })
      );
    }
    if (type === "all" || type === "file") {
      const res = await this.db.query(
        `SELECT * FROM knowledge_files
         WHERE project_id = $1 AND is_deleted = false
         AND (
           search_vector @@ plainto_tsquery('english', $2)
           OR original_file_name ILIKE $3
           OR file_extension ILIKE $3
           OR extracted_text ILIKE $3
         ) ${dateClause}
         ORDER BY ts_rank(coalesce(search_vector, to_tsvector('english', '')), plainto_tsquery('english', $2)) DESC, updated_at DESC
         LIMIT 50`,
        [projectId, q, `%${q}%`]
      );
      results.push(...res.rows.map((row) => Object.assign(this.kbFileView(row), { type: "file" })));
    }

    const withBreadcrumb = await Promise.all(
      results.map(async (item) => {
        const folderId = item.type === "folder" ? item.parentFolderId : item.folderId;
        const breadcrumb = folderId ? await this.kbBreadcrumb(folderId) : [];
        return { ...item, breadcrumb };
      })
    );

    return { list: withBreadcrumb, total: withBreadcrumb.length };
  }

  // ─── Knowledge Base v2: versioning ─────────────────────────────────────────

  async listKnowledgeDocumentVersions(projectId: string, userId: string | null | undefined, documentId: string) {
    await this.legacy.requireProjectAccess(this.requireUser(userId), projectId);
    await this.kbDocument(projectId, documentId);
    const res = await this.db.query(
      "SELECT id, version_number, title, created_by, created_at FROM knowledge_document_versions WHERE document_id = $1 ORDER BY version_number DESC",
      [documentId]
    );
    return { list: res.rows.map(toCamel), total: res.rowCount };
  }

  async restoreKnowledgeDocumentVersion(projectId: string, userId: string | null | undefined, documentId: string, body: Body) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const doc = await this.kbDocument(projectId, documentId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireCollaboratorAccess(role);
    // A restore rewrites the whole body — the same unrestricted edit updateKnowledgeDocument refuses.
    if (this.isZyraMemoryDocument(doc)) {
      throw new BadRequestException({ error: LegacyService.ZYRA_MEMORY_EDIT_ERROR });
    }

    // versionId is client input, so a missing or malformed one must read as "no such version"
    // rather than a failed uuid cast.
    const versionId = String(body.versionId || "");
    if (!isUuid(versionId)) throw new NotFoundException({ error: "Version not found" });
    const version = await this.db.query(
      "SELECT * FROM knowledge_document_versions WHERE id = $1 AND document_id = $2",
      [versionId, documentId]
    );
    if (!version.rows[0]) throw new NotFoundException({ error: "Version not found" });
    const v = version.rows[0];

    // Serialised per document, and sharing its lock key with the auto-snapshot step in
    // updateKnowledgeDocument — a concurrent restore and a concurrent edit both read-then-write
    // this same version_number sequence, and the table has no unique constraint to reject a
    // collision. The whole snapshot-then-overwrite sequence also runs inside one transaction so a
    // mid-sequence failure can never leave a snapshot inserted without the restore having applied,
    // or vice versa.
    const res = await this.db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`kb-doc-version:${documentId}`]);

      // Re-read the document fresh, inside the lock — `doc` above may already be stale by the time
      // this transaction gets to run, e.g. a concurrent edit committed while we waited on the lock.
      const current = await client.query(
        `SELECT title, content_json, content_html, content_text FROM knowledge_documents
         WHERE id = $1 AND project_id = $2 AND is_deleted = false FOR UPDATE`,
        [documentId, projectId]
      );
      if (!current.rows[0]) throw new NotFoundException({ error: "Document not found" });
      const cur = current.rows[0];

      // Restoring a version whose content already matches the current document (restoring the
      // same version twice in a row, or a stray extra click before the UI caught up) has nothing to
      // snapshot — skip the insert so repeated restores don't pile up identical junk versions, but
      // still apply the write below so the call remains a normal, idempotent success.
      const isNoop =
        cur.title === v.title &&
        cur.content_html === v.content_html &&
        cur.content_text === v.content_text &&
        JSON.stringify(cur.content_json) === JSON.stringify(v.content_json);

      if (!isNoop) {
        // Snapshot the current state before overwriting, so restoring a version is itself reversible.
        // Its diff (what this restore changes, relative to the state it snapshots) is fully known
        // right now — cur is the "before", v is the "after" — computed once instead of on every
        // future history read. The row that was latest before this restore needs no update of its
        // own: its diff already targets `cur`, since `cur` is exactly the content the last write
        // (edit or restore) left live, and that's already been finalized as of that write.
        const nextVersion = await client.query<{ max: number }>(
          "SELECT COALESCE(MAX(version_number), 0) + 1 AS max FROM knowledge_document_versions WHERE document_id = $1",
          [documentId]
        );
        const diff = summarizeDocumentChange(
          { title: cur.title, contentText: cur.content_text },
          { title: v.title, contentText: v.content_text }
        );
        await client.query(
          `INSERT INTO knowledge_document_versions
             (document_id, version_number, title, content_json, content_html, content_text, created_by, changed_summary, changed_fields)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb)`,
          [
            documentId,
            nextVersion.rows[0].max,
            cur.title,
            cur.content_json ? JSON.stringify(cur.content_json) : null,
            cur.content_html,
            cur.content_text,
            uid,
            diff.summary,
            JSON.stringify(diff.fields)
          ]
        );
      }

      return client.query(
        `UPDATE knowledge_documents SET title = $2, content_json = $3::jsonb, content_html = $4, content_text = $5, updated_by = $6, updated_at = now()
         WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
        [documentId, v.title, v.content_json ? JSON.stringify(v.content_json) : null, v.content_html, v.content_text, uid]
      );
    });
    await this.legacy.logProjectActivity(projectId, uid, "restored_version", "knowledge_document", documentId, res.rows[0].title, { versionNumber: v.version_number });
    return toCamel(res.rows[0]);
  }

  // ─── Knowledge Base v2: AI memory approval ─────────────────────────────────

  async approveAiMemory(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireOwnerOrManager(role);
    const doc = await this.kbDocument(projectId, documentId);
    if (doc.document_type !== "ai_memory")
      throw new BadRequestException({ error: "Only AI memory documents can be approved" });

    const res = await this.db.query(
      `UPDATE knowledge_documents SET status = 'approved', reviewed_by = $2, reviewed_at = now(), updated_at = now()
       WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [documentId, uid]
    );
    await this.legacy.logProjectActivity(projectId, uid, "approved", "knowledge_document", documentId, res.rows[0].title, {});
    return toCamel(res.rows[0]);
  }

  async rejectAiMemory(projectId: string, userId: string | null | undefined, documentId: string) {
    const uid = this.requireUser(userId);
    await this.legacy.requireProjectAccess(uid, projectId);
    const role = await this.kbProjectRole(uid, projectId);
    this.kbRequireOwnerOrManager(role);
    const doc = await this.kbDocument(projectId, documentId);
    if (doc.document_type !== "ai_memory")
      throw new BadRequestException({ error: "Only AI memory documents can be rejected" });

    const res = await this.db.query(
      `UPDATE knowledge_documents SET status = 'rejected', reviewed_by = $2, reviewed_at = now(), updated_at = now()
       WHERE id = $1 RETURNING ${KnowledgeService.KB_DOCUMENT_COLUMNS}`,
      [documentId, uid]
    );
    await this.legacy.logProjectActivity(projectId, uid, "rejected", "knowledge_document", documentId, res.rows[0].title, {});
    return toCamel(res.rows[0]);
  }

}
