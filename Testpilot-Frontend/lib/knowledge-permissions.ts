/**
 * Collaborative Knowledge Base access: every project member (owner, manager, qa_engineer)
 * can create, edit, move, delete, and restore team notes, folders, and files.
 */
/** A project_members.role value is owner or manager — same normalisation as the API's normalizeRole. */
export function isKnowledgeOwnerOrManager(role: string | null | undefined): boolean {
  const n = (role ?? "").trim().toLowerCase().replace(/-/g, "_").replace(/ /g, "_");
  return n === "owner" || ["manager", "admin", "test_manager"].includes(n);
}

export function canModifyKnowledgeItem(
  _isOwnerOrManager: boolean,
  _creatorId: string | null | undefined,
  _currentUserId: string | null | undefined
): boolean {
  return true;
}
