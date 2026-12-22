import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase, getCurrentTenantId, setBranchScope, toCamel, checkBranchScopeSchema } from "../lib/supabase";
import { getStaffBranchAccess, userCanViewAllBranches, type StaffBranchAccess } from "../lib/staffBranches";
import { useAuth } from "./AuthContext";
import { useTenant } from "./TenantContext";
import type { Branch } from "../types/branch";

const ALL_BRANCHES = "all";

interface BranchContextType {
  branches: Branch[];
  activeBranches: Branch[];
  /** Branches this user is allowed to see. Admins get the full active list. */
  visibleBranches: Branch[];
  assignedBranchIds: string[] | null;
  branchAccessLoading: boolean;
  currentBranchId: string;
  currentBranch: Branch | null;
  loading: boolean;
  error: string | null;
  multiBranchEnabled: boolean;
  branchSystemReady: boolean;
  canViewAllBranches: boolean;
  /** Only senior roles or staff assigned to multiple branches may switch branches. */
  canViewBranchSwitcher: boolean;
  /** A single assigned branch for non-senior staff (read-only display). */
  singleAssignedBranch: Branch | null;
  setCurrentBranchId: (id: string) => void;
  canWrite: boolean;
  refreshBranches: () => Promise<void>;
  createBranch: (input: Omit<Branch, "id" | "tenantId" | "isActive" | "isDefault" | "createdAt" | "updatedAt"> & { isDefault?: boolean }) => Promise<{ error?: string }>;
  updateBranch: (id: string, updates: Partial<Branch>) => Promise<{ error?: string }>;
}

const BranchContext = createContext<BranchContextType | null>(null);

const branchStorageKey = (tenantId: string, userId?: string) => `icare_branch_${tenantId}_${userId || "anon"}`;

export const BranchProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { tenant, effectiveAllowedModules } = useTenant();
  const queryClient = useQueryClient();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schemaReady, setSchemaReady] = useState(false);
  const [currentBranchId, setCurrentBranchIdState] = useState<string>(ALL_BRANCHES);
  const [branchAccess, setBranchAccess] = useState<StaffBranchAccess>({
    unrestricted: false,
    branchIds: null,
    primaryBranchId: null,
    staffId: null,
  });
  const [branchAccessLoading, setBranchAccessLoading] = useState(false);

  const multiBranchEnabled = effectiveAllowedModules.includes("multi_branch");
  const canViewAllBranches = userCanViewAllBranches(user);

  const refreshBranches = useCallback(async () => {
    const tenantId = tenant?.tenantId || getCurrentTenantId();
    if (!tenantId) {
      setBranches([]);
      setSchemaReady(false);
      setBranchAccess({ unrestricted: false, branchIds: [], primaryBranchId: null, staffId: null });
      return;
    }
    setLoading(true);
    setBranchAccessLoading(true);
    setError(null);
    try {
      const { data, error: queryError } = await (supabase as any)
        .from("branches")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("name", { ascending: true });
      if (queryError) {
        // Branch migration may not be applied yet — degrade gracefully.
        setBranches([]);
        setError("Branch management is not available yet. Apply the branch database migration to enable it.");
        return;
      }
      const mapped = ((data || []) as any[]).map((row) => toCamel(row) as Branch);
      setBranches(mapped);
      const ready = await checkBranchScopeSchema(true);
      setSchemaReady(ready);

      const access = await getStaffBranchAccess(user, tenantId);
      setBranchAccess(access);

      const key = branchStorageKey(tenantId, user?.id);
      const stored = localStorage.getItem(key);
      const active = mapped.filter((b) => b.isActive);
      const allowAll = !ready || canViewAllBranches || access.unrestricted;
      let allowedIds = allowAll
        ? active.map((b) => b.id)
        : (access.branchIds || []).filter((id) => active.some((b) => b.id === id));

      // A non-admin with unresolved branch access (e.g. staff record/assignment
      // tables unavailable) gets the default branch only, never tenant-wide.
      // A resolved but empty assignment list means no branch access at all.
      if (!allowAll && access.branchIds == null && allowedIds.length === 0 && active.length > 0) {
        const fallbackBranch = active.find((b) => b.isDefault) || active[0];
        allowedIds = [fallbackBranch.id];
      }

      const primaryAllowed = access.primaryBranchId && allowedIds.includes(access.primaryBranchId)
        ? access.primaryBranchId
        : null;
      const fallback = allowAll
        ? ALL_BRANCHES
        : primaryAllowed || allowedIds[0] || "";
      const storedValid = stored === ALL_BRANCHES ? allowAll : allowedIds.includes(stored);
      const next = !ready ? ALL_BRANCHES : storedValid ? stored : fallback;
      setCurrentBranchIdState(next);
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
    } catch (err: any) {
      setBranches([]);
      setSchemaReady(false);
      setBranchAccess({ unrestricted: false, branchIds: [], primaryBranchId: null, staffId: null });
      setError(err?.message || "Failed to load branches.");
    } finally {
      setBranchAccessLoading(false);
      setLoading(false);
    }
  }, [tenant?.tenantId, user, canViewAllBranches]);

  useEffect(() => {
    void refreshBranches();
  }, [refreshBranches]);

  const createBranch = useCallback(async (input: Omit<Branch, "id" | "tenantId" | "isActive" | "isDefault" | "createdAt" | "updatedAt"> & { isDefault?: boolean }) => {
    try {
      const tenantId = tenant?.tenantId || getCurrentTenantId();
      if (!tenantId) return { error: "No active hospital context." };
      if (!input.name?.trim() || !input.code?.trim()) return { error: "Branch name and code are required." };

      if (input.isDefault) {
        await (supabase as any).from("branches").update({ is_default: false }).eq("tenant_id", tenantId);
      }
      const { error: insertError } = await (supabase as any).from("branches").insert({
        tenant_id: tenantId,
        name: input.name.trim(),
        code: input.code.trim().toUpperCase(),
        address: input.address || "",
        phone: input.phone || "",
        email: input.email || "",
        is_active: true,
        is_default: !!input.isDefault,
      });
      if (insertError) return { error: insertError.message || "Failed to create branch." };
      await refreshBranches();
      return {};
    } catch (err: any) {
      return { error: err?.message || "Failed to create branch." };
    }
  }, [tenant?.tenantId, refreshBranches]);

  const updateBranch = useCallback(async (id: string, updates: Partial<Branch>) => {
    try {
      if (updates.isDefault) {
        const tenantId = tenant?.tenantId || getCurrentTenantId();
        if (tenantId) {
          await (supabase as any).from("branches").update({ is_default: false }).eq("tenant_id", tenantId);
        }
      }
      const dbUpdates: Record<string, any> = {};
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.code !== undefined) dbUpdates.code = String(updates.code).toUpperCase();
      if (updates.address !== undefined) dbUpdates.address = updates.address;
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
      if (updates.email !== undefined) dbUpdates.email = updates.email;
      if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;
      if (updates.isDefault !== undefined) dbUpdates.is_default = updates.isDefault;
      const { error: updateError } = await (supabase as any).from("branches").update(dbUpdates).eq("id", id);
      if (updateError) return { error: updateError.message || "Failed to update branch." };
      await refreshBranches();
      return {};
    } catch (err: any) {
      return { error: err?.message || "Failed to update branch." };
    }
  }, [tenant?.tenantId, refreshBranches]);

  const activeBranches = useMemo(() => branches.filter((b) => b.isActive), [branches]);
  const branchSystemReady = multiBranchEnabled && branches.length > 0 && schemaReady;

  // Non-admin staff only ever see the branches they are assigned to. A resolved
  // empty assignment list yields no branches (fail closed), never a default.
  const visibleBranches = useMemo(() => {
    if (!branchSystemReady || canViewAllBranches || branchAccess.unrestricted) return activeBranches;
    const assigned = new Set(branchAccess.branchIds || []);
    return activeBranches.filter((branch) => assigned.has(branch.id));
  }, [activeBranches, branchSystemReady, canViewAllBranches, branchAccess.unrestricted, branchAccess.branchIds]);

  const currentBranch = useMemo(
    () => visibleBranches.find((b) => b.id === currentBranchId) || null,
    [visibleBranches, currentBranchId]
  );

  const canViewBranchSwitcher = canViewAllBranches || branchAccess.unrestricted || visibleBranches.length > 1;
  const singleAssignedBranch = !canViewBranchSwitcher && visibleBranches.length === 1 ? visibleBranches[0] : null;

  const isAllBranches = currentBranchId === ALL_BRANCHES;
  const readAll = branchSystemReady && isAllBranches && canViewAllBranches;
  const fallbackBranchId = visibleBranches.find((b) => b.isDefault)?.id || visibleBranches[0]?.id || null;
  const effectiveBranchId = isAllBranches && canViewAllBranches
    ? null
    : isAllBranches
      ? fallbackBranchId
      : currentBranchId;
  const writeBranchId = branchSystemReady ? effectiveBranchId : null;
  const selectionValid = !branchSystemReady
    || (isAllBranches ? canViewAllBranches || branchAccess.unrestricted : visibleBranches.some((b) => b.id === currentBranchId));
  const canWrite = !branchSystemReady || (!readAll && selectionValid);

  const allowedBranchIds = useMemo(() => {
    if (!branchSystemReady) return null;
    if (canViewAllBranches || branchAccess.unrestricted) return null;
    const ids = visibleBranches.map((branch) => branch.id);
    if (effectiveBranchId && !ids.includes(effectiveBranchId)) ids.push(effectiveBranchId);
    return ids;
  }, [branchSystemReady, canViewAllBranches, branchAccess.unrestricted, visibleBranches, effectiveBranchId]);

  const setCurrentBranchId = useCallback((id: string) => {
    const tenantId = tenant?.tenantId || getCurrentTenantId();
    if (!tenantId) return;

    const allowAll = !branchSystemReady || canViewAllBranches || branchAccess.unrestricted;
    const allowed = id === ALL_BRANCHES
      ? allowAll
      : visibleBranches.some((branch) => branch.id === id);
    if (!allowed) return;

    setCurrentBranchIdState(id);
    localStorage.setItem(branchStorageKey(tenantId, user?.id), id);
  }, [
    tenant?.tenantId,
    user?.id,
    branchSystemReady,
    canViewAllBranches,
    branchAccess.unrestricted,
    visibleBranches,
  ]);

  useEffect(() => {
    setBranchScope({
      enabled: branchSystemReady,
      branchId: effectiveBranchId,
      readAll,
      writeBranchId,
      schemaReady,
      allowedBranchIds,
    });
  }, [branchSystemReady, effectiveBranchId, readAll, writeBranchId, schemaReady, allowedBranchIds]);

  const allowedBranchIdsKey = allowedBranchIds?.join(",") || "all";
  useEffect(() => {
    // Catch refetch errors so a failed background invalidation cannot surface
    // as an unhandled error that leaves the UI looking stuck.
    void queryClient.invalidateQueries().catch(() => undefined);

    // Global safety net: a branch switch can tear down mounted dialogs while a
    // portal/overlay is mid-transition, leaving body scroll/pointer lock behind.
    // Only clear when no dialog is actually mounted.
    const frame = requestAnimationFrame(() => {
      const mountedDialogs = document.querySelectorAll(
        '[data-slot="dialog-overlay"], [data-slot="dialog-content"], [data-slot="dialog-sheet-content"], [data-slot="sheet-content"]'
      );
      if (mountedDialogs.length === 0) {
        document.body.style.overflow = "";
        document.body.style.pointerEvents = "";
        document.documentElement.style.overflow = "";
        document.documentElement.style.pointerEvents = "";
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [currentBranchId, branchSystemReady, tenant?.tenantId, allowedBranchIdsKey, queryClient]);

  useEffect(() => () => setBranchScope({
    enabled: false,
    branchId: null,
    readAll: true,
    writeBranchId: null,
    schemaReady: false,
    allowedBranchIds: null,
  }), []);

  const value = useMemo<BranchContextType>(() => ({
    branches,
    activeBranches,
    visibleBranches,
    assignedBranchIds: branchAccess.branchIds,
    branchAccessLoading,
    currentBranchId,
    currentBranch,
    loading,
    error,
    multiBranchEnabled,
    branchSystemReady,
    canViewAllBranches,
    canViewBranchSwitcher,
    singleAssignedBranch,
    setCurrentBranchId,
    canWrite,
    refreshBranches,
    createBranch,
    updateBranch,
  }), [
    branches,
    activeBranches,
    visibleBranches,
    branchAccess.branchIds,
    branchAccessLoading,
    currentBranchId,
    currentBranch,
    loading,
    error,
    multiBranchEnabled,
    branchSystemReady,
    canViewAllBranches,
    canViewBranchSwitcher,
    singleAssignedBranch,
    setCurrentBranchId,
    canWrite,
    refreshBranches,
    createBranch,
    updateBranch,
  ]);

  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>;
};

export const useBranch = () => {
  const context = useContext(BranchContext);
  if (!context) throw new Error("useBranch must be used within BranchProvider");
  return context;
};

export function useBranchWriteGuard() {
  const { canWrite } = useBranch();
  return () => {
    if (!canWrite) throw new Error("All Branches is a read-only overview. Select a specific branch before making changes.");
  };
}

export { ALL_BRANCHES };
