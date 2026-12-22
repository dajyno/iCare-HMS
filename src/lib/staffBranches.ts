import { supabase } from "./supabase";
import type { User } from "./types";
import { SENIOR_BRANCH_ROLES } from "./roles";

const ALL_BRANCH_VIEW_ROLES = new Set<User["role"]>(SENIOR_BRANCH_ROLES);

export interface StaffBranchAccess {
  /** Admins may read all branches and manage branch configuration. */
  unrestricted: boolean;
  /** Null means the assignment tables are unavailable; an empty array means no assignments. */
  branchIds: string[] | null;
  primaryBranchId: string | null;
  staffId: string | null;
}

const UNAVAILABLE: StaffBranchAccess = {
  unrestricted: false,
  branchIds: null,
  primaryBranchId: null,
  staffId: null,
};

export function userCanViewAllBranches(user: User | null): boolean {
  return !!user && ALL_BRANCH_VIEW_ROLES.has(user.role);
}

/**
 * Resolves the branches a logged-in staff member is allowed to work in.
 * Admin roles are unrestricted; everyone else is limited to their primary
 * branch plus any explicit additional assignments.
 */
export async function getStaffBranchAccess(
  user: User | null,
  tenantId?: string | null
): Promise<StaffBranchAccess> {
  if (!user) return UNAVAILABLE;
  if (userCanViewAllBranches(user)) {
    return { unrestricted: true, branchIds: null, primaryBranchId: null, staffId: null };
  }

  let staffRow: any = null;

  if (user.id) {
    const { data, error } = await (supabase as any)
      .from("staff")
      .select("staff_id, primary_branch_id, auth_user_id, email")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (!error && data) staffRow = data;
  }

  if (!staffRow && user.email) {
    const { data, error } = await (supabase as any)
      .from("staff")
      .select("staff_id, primary_branch_id, auth_user_id, email")
      .eq("email", user.email)
      .maybeSingle();
    if (!error && data) staffRow = data;
  }

  if (!staffRow?.staff_id) return { ...UNAVAILABLE, branchIds: [] };

  const primaryBranchId: string | null = staffRow.primary_branch_id || null;
  const { data: assignments, error: assignmentError } = await (supabase as any)
    .from("staff_branch_assignments")
    .select("branch_id, is_primary")
    .eq("staff_id", staffRow.staff_id);

  if (assignmentError) {
    // Phase-1 migration may not be applied yet. Fall back to the primary branch
    // only; never widen access to the whole tenant for a non-admin.
    return {
      unrestricted: false,
      branchIds: primaryBranchId ? [primaryBranchId] : [],
      primaryBranchId,
      staffId: staffRow.staff_id,
    };
  }

  const ids = new Set<string>();
  if (primaryBranchId) ids.add(primaryBranchId);
  let resolvedPrimary = primaryBranchId;
  for (const row of (assignments || []) as any[]) {
    if (!row?.branch_id) continue;
    ids.add(row.branch_id);
    if (row.is_primary) resolvedPrimary = row.branch_id;
  }

  return {
    unrestricted: false,
    branchIds: [...ids],
    primaryBranchId: resolvedPrimary,
    staffId: staffRow.staff_id,
  };
}
