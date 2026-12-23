import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { supabase, getCurrentTenantId } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { normalizeRole } from "@/src/lib/roles";
import { useAuth } from "@/src/context/AuthContext";
import { useBranch, ALL_BRANCHES, useBranchWriteGuard } from "@/src/context/BranchContext";
import { getStaffRole } from "./data";
import type { StaffRecord } from "./types";

interface StaffContextType {
  records: StaffRecord[];
  loading: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  searchTerm: string;
  roleFilter: string;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  setSearchTerm: (term: string) => void;
  setRoleFilter: (filter: string) => void;
  addRecord: (record: StaffRecord) => Promise<{ error?: any }>;
  updateRecord: (staffId: string, updates: Partial<StaffRecord>) => Promise<{ error?: any }>;
  deleteRecord: (staffId: string) => Promise<void>;
  refreshRecords: () => Promise<void>;
}

const StaffContext = createContext<StaffContextType | null>(null);

function dbToStaffRecord(row: any): StaffRecord {
  return {
    staff_id: row.staff_id,
    name: row.name,
    position: row.position,
    department: row.department || "",
    availability_status: row.availability_status,
    is_clinician: !!row.is_clinician,
    gender: row.gender || "",
    address: row.address || "",
    email: row.email || "",
    phone: row.phone || "",
    canLogin: !!row.can_login,
    password: row.password || "",
    profilePicture: row.profile_picture || "",
    authUserId: row.auth_user_id || undefined,
    primaryBranchId: row.primary_branch_id || null,
    branchIds: [],
    role: normalizeRole(row.role) || null,
  };
}

function staffToDb(record: Partial<StaffRecord>): Record<string, any> {
  const result: Record<string, any> = {};
  if (record.staff_id !== undefined) result.staff_id = record.staff_id;
  if (record.name !== undefined) result.name = record.name;
  if (record.position !== undefined) result.position = record.position;
  if (record.department !== undefined) result.department = record.department;
  if (record.availability_status !== undefined) result.availability_status = record.availability_status;
  if (record.is_clinician !== undefined) result.is_clinician = record.is_clinician;
  if (record.gender !== undefined) result.gender = record.gender;
  if (record.address !== undefined) result.address = record.address;
  if (record.email !== undefined) result.email = record.email;
  if (record.phone !== undefined) result.phone = record.phone;
  if (record.canLogin !== undefined) result.can_login = record.canLogin;
  if (record.password !== undefined) result.password = record.password;
  if (record.profilePicture !== undefined) result.profile_picture = record.profilePicture;
  if (record.authUserId !== undefined) result.auth_user_id = record.authUserId;
  if (record.primaryBranchId !== undefined) result.primary_branch_id = record.primaryBranchId || null;
  return result;
}

export const StaffProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { currentBranchId, branches, multiBranchEnabled } = useBranch();
  const assertBranchWritable = useBranchWriteGuard();
  const [records, setRecords] = useState<StaffRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalCount, setTotalCount] = useState(0);
  const [searchTerm, setSearchTermState] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [roleFilter, setRoleFilterState] = useState("All Staff");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const setSearchTerm = (term: string) => {
    setSearchTermState(term);
    setPage(1);
  };

  const setRoleFilter = (filter: string) => {
    setRoleFilterState(filter);
    setPage(1);
  };

  useEffect(() => {
    setPage(1);
  }, [user?.id]);

  const syncBranchAssignments = async (record: StaffRecord, tenantId?: string | null) => {
    assertBranchWritable();
    const branchIds = [...new Set([record.primaryBranchId, ...(record.branchIds || [])].filter(Boolean) as string[])];
    if (branchIds.length === 0) return;
    const resolvedTenantId = tenantId || getCurrentTenantId();
    try {
      await (supabase as any).from("staff_branch_assignments").delete().eq("staff_id", record.staff_id);
      if (resolvedTenantId) {
        await (supabase as any).from("staff_branch_assignments").insert(
          branchIds.map((branchId) => ({
            tenant_id: resolvedTenantId,
            staff_id: record.staff_id,
            branch_id: branchId,
            is_primary: branchId === record.primaryBranchId,
          }))
        );
      }
    } catch {
      // Ignore missing branch assignment table before migration.
    }
  };

  const loadRecords = async () => {
    const tenantId = getCurrentTenantId();
    if (!user || !tenantId) {
      setRecords([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }
    setLoading(true);

    let scopedStaffIds: string[] | undefined;
    if (multiBranchEnabled && branches.length > 0 && currentBranchId !== ALL_BRANCHES) {
      try {
        const { data: assignments, error: assignmentError } = await (supabase as any)
          .from("staff_branch_assignments")
          .select("staff_id")
          .eq("branch_id", currentBranchId);
        if (!assignmentError) {
          const { data: primaryRows, error: primaryError } = await (supabase as any)
            .from("staff")
            .select("staff_id")
            .eq("primary_branch_id", currentBranchId);
          if (!primaryError) {
            scopedStaffIds = [
              ...new Set([
                ...((assignments || []) as any[]).map((a: any) => a.staff_id),
                ...((primaryRows || []) as any[]).map((r: any) => r.staff_id),
              ].filter(Boolean)),
            ] as string[];
            if (scopedStaffIds.length === 0) {
              setRecords([]);
              setTotalCount(0);
              setLoading(false);
              return;
            }
          } else {
            console.warn("Staff branch lookup failed; showing the tenant-wide roster:", primaryError);
          }
        }
      } catch {
        // Branch tables may not exist yet; fall back to unscoped staff list.
      }
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const safeSearch = debouncedSearch.replace(/[,()]/g, " ").replace(/\s+/g, " ").trim();
    let query = (supabase as any)
      .from("staff")
      .select("*", { count: "exact" });
    if (scopedStaffIds) query = query.in("staff_id", scopedStaffIds);
    if (roleFilter === "Administration") {
      query = query.eq("department", "Administrative");
    } else if (roleFilter === "Others") {
      query = query
        .neq("position", "Medical Doctors")
        .neq("position", "Nursing")
        .neq("department", "Administrative");
    } else if (roleFilter && roleFilter !== "All Staff") {
      query = query.eq("position", roleFilter);
    }
    if (safeSearch) {
      query = query.or(
        `name.ilike.%${safeSearch}%,staff_id.ilike.%${safeSearch}%,department.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%`
      );
    }
    query = query.order("created_at", { ascending: false }).range(from, to);

    const { data: staffRows, error, count } = await query;
    if (error) {
      console.error("Failed to load staff records:", error);
      setRecords([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }

    const mapped = (staffRows || []).map(dbToStaffRecord);

    // Load explicit roles from users.role (canonical source for login/RBAC).
    const authIds = mapped.map((r) => r.authUserId).filter(Boolean) as string[];
    if (authIds.length > 0) {
      try {
        const { data: userRows } = await adminSupabase
          .from("users")
          .select("id, role")
          .in("id", authIds);
        const roleByUserId = new Map<string, string>();
        for (const row of (userRows || []) as any[]) {
          if (row?.id && row?.role) roleByUserId.set(row.id, row.role);
        }
        mapped.forEach((r) => {
          const explicit = r.authUserId ? normalizeRole(roleByUserId.get(r.authUserId)) : undefined;
          r.role = explicit || normalizeRole(r.role) || getStaffRole(r);
        });
      } catch {
        mapped.forEach((r) => { r.role = getStaffRole(r); });
      }
    } else {
      mapped.forEach((r) => { r.role = getStaffRole(r); });
    }

    if (mapped.length > 0) {
      try {
        const { data: assignmentData, error: assignmentError } = await (supabase as any)
          .from("staff_branch_assignments")
          .select("staff_id, branch_id, is_primary")
          .in("staff_id", mapped.map((r: StaffRecord) => r.staff_id));
        if (!assignmentError) {
          const byStaff = new Map<string, string[]>();
          (assignmentData || []).forEach((a: any) => {
            const list = byStaff.get(a.staff_id) || [];
            list.push(a.branch_id);
            byStaff.set(a.staff_id, list);
          });
          mapped.forEach((r: StaffRecord) => { r.branchIds = byStaff.get(r.staff_id) || []; });
        }
      } catch {
        // Ignore missing branch assignment table.
      }
    }
    setRecords(mapped);
    setTotalCount(count || 0);
    setLoading(false);
  };

  useEffect(() => {
    void loadRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.tenantId, page, pageSize, debouncedSearch, roleFilter, currentBranchId, multiBranchEnabled, branches.length]);

  const addRecord = async (record: StaffRecord) => {
    assertBranchWritable();
    const { error } = await staffTable().insert(staffToDb(record));
    if (error) {
      console.error("Failed to add staff record:", error);
      return { error: error.message || "Failed to add staff record" };
    }
    if (record.primaryBranchId || (record.branchIds || []).length > 0) {
      await syncBranchAssignments(record, user?.tenantId);
    }
    await loadRecords();
    return {};
  };

  const updateRecord = async (staffId: string, updates: Partial<StaffRecord>) => {
    assertBranchWritable();
    const { error } = await staffTable()
      .update(staffToDb(updates))
      .eq("staff_id", staffId);

    if (error) {
      console.error("Failed to update staff record:", error);
      return { error };
    }
    if (updates.primaryBranchId !== undefined || updates.branchIds !== undefined) {
      const existing = records.find((r) => r.staff_id === staffId) || ({ staff_id: staffId } as StaffRecord);
      const merged = { ...existing, ...updates } as StaffRecord;
      await syncBranchAssignments(merged, user?.tenantId);
    }
    await loadRecords();
    return {};
  };

  const deleteRecord = async (staffId: string) => {
    assertBranchWritable();
    await staffTable().delete().eq("staff_id", staffId);
    await loadRecords();
  };

  const staffTable = () => supabase.from("staff") as any;

  return (
    <StaffContext.Provider value={{
      records,
      loading,
      page,
      pageSize,
      totalCount,
      searchTerm,
      roleFilter,
      setPage,
      setPageSize,
      setSearchTerm,
      setRoleFilter,
      addRecord,
      updateRecord,
      deleteRecord,
      refreshRecords: loadRecords,
    }}>
      {children}
    </StaffContext.Provider>
  );
};

export function useStaff() {
  const context = useContext(StaffContext);
  if (!context) throw new Error("useStaff must be used within StaffProvider");
  return context;
}
