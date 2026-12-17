import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { supabase, getCurrentTenantId } from "@/src/lib/supabase";
import { useAuth } from "@/src/context/AuthContext";
import type { StaffRecord } from "./types";

interface StaffContextType {
  records: StaffRecord[];
  loading: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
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
    is_clinician: row.is_clinician,
    gender: row.gender || "",
    address: row.address || "",
    email: row.email || "",
    phone: row.phone || "",
    canLogin: row.can_login,
    password: row.password || "",
    profilePicture: row.profile_picture || "",
    authUserId: row.auth_user_id || undefined,
    primaryBranchId: row.primary_branch_id || null,
    branchIds: [],
  };
}

function staffToDb(record: Partial<StaffRecord>): Record<string, any> {
  const db: Record<string, any> = {};
  if (record.staff_id !== undefined) db.staff_id = record.staff_id;
  if (record.name !== undefined) db.name = record.name;
  if (record.position !== undefined) db.position = record.position;
  if (record.department !== undefined) db.department = record.department;
  if (record.availability_status !== undefined) db.availability_status = record.availability_status;
  if (record.is_clinician !== undefined) db.is_clinician = record.is_clinician;
  if (record.gender !== undefined) db.gender = record.gender;
  if (record.address !== undefined) db.address = record.address;
  if (record.email !== undefined) db.email = record.email;
  if (record.phone !== undefined) db.phone = record.phone;
  if (record.canLogin !== undefined) db.can_login = record.canLogin;
  if (record.password !== undefined) db.password = record.password;
  if (record.profilePicture !== undefined) db.profile_picture = record.profilePicture;
  if (record.authUserId !== undefined) db.auth_user_id = record.authUserId;
  if (record.primaryBranchId !== undefined) db.primary_branch_id = record.primaryBranchId || null;
  return db;
}

async function syncBranchAssignments(record: StaffRecord, fallbackTenantId?: string | null) {
  try {
    const tenantId = fallbackTenantId || getCurrentTenantId();
    if (!tenantId || !record.primaryBranchId) return;
    const branchIds = Array.from(new Set([record.primaryBranchId, ...(record.branchIds || [])]));
    await (supabase as any).from("staff_branch_assignments").delete().eq("staff_id", record.staff_id);
    await (supabase as any).from("staff_branch_assignments").insert(
      branchIds.map((branchId) => ({
        tenant_id: tenantId,
        staff_id: record.staff_id,
        branch_id: branchId,
        is_primary: branchId === record.primaryBranchId,
      }))
    );
  } catch {
    // Branch tables may not exist yet; staff record remains usable.
  }
}

export function StaffProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [records, setRecords] = useState<StaffRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalCount, setTotalCount] = useState(0);

  const staffTable = () => supabase.from("staff") as any;

  useEffect(() => {
    setPage(1);
  }, [user?.id]);

  const fetchRecords = async () => {
    if (!user) return;
    setLoading(true);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const [countResult, dataResult]: any = await Promise.all([
      staffTable().select("*", { count: "exact", head: true }),
      staffTable().select("*").order("created_at", { ascending: false }).range(from, to),
    ]);
    if (!dataResult.error && dataResult.data) {
      const mapped = dataResult.data.map(dbToStaffRecord);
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
    }
    setTotalCount(countResult.count ?? 0);
    setLoading(false);
  };

  useEffect(() => {
    void fetchRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, page, pageSize]);

  const refreshRecords = async () => {
    await fetchRecords();
  };

  const addRecord = async (record: StaffRecord) => {
    const { error } = await staffTable().insert(staffToDb(record));
    if (error) {
      console.error("Failed to add staff record:", error);
      return { error: error.message || "Failed to add staff record" };
    }
    if (record.primaryBranchId || (record.branchIds || []).length > 0) {
      await syncBranchAssignments(record, user?.tenantId);
    }
    setRecords((prev) => [...prev, record]);
    return {};
  };

  const updateRecord = async (staffId: string, updates: Partial<StaffRecord>) => {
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
    setRecords((prev) =>
      prev.map((r) => (r.staff_id === staffId ? { ...r, ...updates } : r))
    );
    return {};
  };

  const deleteRecord = async (staffId: string) => {
    const { error } = await staffTable()
      .delete()
      .eq("staff_id", staffId);

    if (error) {
      console.error("Failed to delete staff record:", error);
      return;
    }
    setRecords((prev) => prev.filter((r) => r.staff_id !== staffId));
  };

  return (
      <StaffContext.Provider
        value={{
          records,
          loading,
          page,
          pageSize,
          totalCount,
          setPage,
          setPageSize,
          addRecord,
          updateRecord,
          deleteRecord,
          refreshRecords,
        }}
      >
      {children}
    </StaffContext.Provider>
  );
}

export function useStaff() {
  const context = useContext(StaffContext);
  if (!context)
    throw new Error("useStaff must be used within StaffProvider");
  return context;
}
