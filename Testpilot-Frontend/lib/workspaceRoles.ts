import type { WorkspaceRole } from "./api";

export function normalizeWorkspaceRole(role: string | undefined | null): WorkspaceRole {
  const n = (role ?? "").trim().toLowerCase().replace(/-/g, "_").replace(/ /g, "_");
  if (n === "owner" || n === "admin") return "owner";
  if (n === "manager" || n === "department_head" || n === "dept_head" || n === "test_manager") return "manager";
  if (n === "team_lead" || n === "lead_qa" || n === "lead") return "team_lead";
  return "qa_engineer";
}

export function workspaceRoleLabel(role: string | undefined | null): string {
  const n = normalizeWorkspaceRole(role);
  if (n === "owner") return "Admin";
  if (n === "manager") return "Department Head";
  if (n === "team_lead") return "Team Lead";
  return "Tester";
}

// Which roles a workspace member may invite someone as — the one definition shared by every invite
// surface (Settings › Members, onboarding's "Invite your team" step). Mirrors createInvitation's
// server-side checks in workspace-projects.service.ts: Admins can invite Department Head / Team Lead /
// Tester, Department Heads can invite Team Lead / Tester, and Team Lead / Tester cannot invite.
export function invitableRoleOptions(callerRole: WorkspaceRole): Array<{ value: WorkspaceRole; label: string }> {
  if (callerRole === "owner") {
    return [
      { value: "manager", label: "Department Head" },
      { value: "team_lead", label: "Team Lead" },
      { value: "qa_engineer", label: "Tester" },
    ];
  }
  if (callerRole === "manager") {
    return [
      { value: "team_lead", label: "Team Lead" },
      { value: "qa_engineer", label: "Tester" },
    ];
  }
  return [];
}

// The default pre-selected in an invite role picker.
export const DEFAULT_INVITE_ROLE: WorkspaceRole = "qa_engineer";

export function inviteRoleDescription(role: string): string {
  const n = normalizeWorkspaceRole(role);
  if (n === "manager") return "Can manage projects, invite Team Leads & Testers, and access workspace settings.";
  if (n === "team_lead") return "Can lead QA workflows, manage projects, and access workspace settings.";
  return "Can work across projects, test cases, test runs, bugs, and knowledge base.";
}
