import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase, getCurrentTenantId, setBranchScope, toCamel, checkBranchScopeSchema } from "../lib/supabase";
import { useAuth } from "./AuthContext";
import { useTenant } from "./TenantContext";
import type { Branch } from "../types/branch";

const ALL_BRANCHES = "all";

interface BranchContextType {
  branches: Branch[];
  activeBranches: Branch[];
  currentBranchId: string;
  currentBranch: Branch | null;
  loading: boolean;
  error: string | null;
  multiBranchEnabled: boolean;
  branchSystemReady: boolean;
  canViewAllBranches: boolean;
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

  const multiBranchEnabled = effectiveAllowedModules.includes("multi_branch");
  const canViewAllBranches = ["SuperAdmin", "HospitalAdmin", "ChiefMedicalOfficer"].includes(user?.role || "");

  const refreshBranches = useCallback(async () => {
    const tenantId = tenant?.tenantId || getCurrentTenantId();
    if (!tenantId) {
      setBranches([]);
      setSchemaReady(false);
      return;
    }
    setLoading(true);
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

      const key = branchStorageKey(tenantId, user?.id);
      const stored = localStorage.getItem(key);
      const active = mapped.filter((b) => b.isActive);
      const storedValid = stored === ALL_BRANCHES || active.some((b) => b.id === stored);
      const fallback = canViewAllBranches ? ALL_BRANCHES : (active.find((b) => b.isDefault) || active[0])?.id || ALL_BRANCHES;
      const next = !ready
        ? ALL_BRANCHES
        : storedValid && (stored !== ALL_BRANCHES || canViewAllBranches) ? stored : fallback;
      setCurrentBranchIdState(next);
      localStorage.setItem(key, next);
    } catch (err: any) {
      setBranches([]);
      setSchemaReady(false);
      setError(err?.message || "Failed to load branches.");
    } finally {
      setLoading(false);
    }
  }, [tenant?.tenantId, user?.id, canViewAllBranches]);

  useEffect(() => {
    void refreshBranches();
  }, [refreshBranches]);

  const setCurrentBranchId = useCallback((id: string) => {
    const tenantId = tenant?.tenantId || getCurrentTenantId();
    if (!tenantId) return;
    setCurrentBranchIdState(id);
    localStorage.setItem(branchStorageKey(tenantId, user?.id), id);
  }, [tenant?.tenantId, user?.id]);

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
  const currentBranch = useMemo(
    () => activeBranches.find((b) => b.id === currentBranchId) || null,
    [activeBranches, currentBranchId]
  );
  const defaultBranch = useMemo(
    () => activeBranches.find((b) => b.isDefault) || activeBranches[0] || null,
    [activeBranches]
  );
  const branchSystemReady = multiBranchEnabled && branches.length > 0 && schemaReady;
  const isAllBranches = currentBranchId === ALL_BRANCHES;
  const readAll = branchSystemReady && isAllBranches && canViewAllBranches;
  const effectiveBranchId = isAllBranches && canViewAllBranches
    ? null
    : isAllBranches
      ? defaultBranch?.id || null
      : currentBranchId;
  const writeBranchId = branchSystemReady ? effectiveBranchId : null;
  const canWrite = !branchSystemReady || !readAll;

  useEffect(() => {
    setBranchScope({
      enabled: branchSystemReady,
      branchId: effectiveBranchId,
      readAll,
      writeBranchId,
      schemaReady,
    });
  }, [branchSystemReady, effectiveBranchId, readAll, writeBranchId, schemaReady]);

  useEffect(() => {
    void queryClient.invalidateQueries();
  }, [currentBranchId, branchSystemReady, tenant?.tenantId, queryClient]);

  useEffect(() => () => setBranchScope({ enabled: false, branchId: null, readAll: true, writeBranchId: null, schemaReady: false }), []);

  const value = useMemo<BranchContextType>(() => ({
    branches,
    activeBranches,
    currentBranchId,
    currentBranch,
    loading,
    error,
    multiBranchEnabled,
    branchSystemReady,
    canViewAllBranches,
    setCurrentBranchId,
    canWrite,
    refreshBranches,
    createBranch,
    updateBranch,
  }), [branches, activeBranches, currentBranchId, currentBranch, loading, error, multiBranchEnabled, branchSystemReady, canViewAllBranches, setCurrentBranchId, canWrite, refreshBranches, createBranch, updateBranch]);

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
