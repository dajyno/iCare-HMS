import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing Supabase credentials. Ensure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set " +
    "in your .env file (or as build-time environment variables on your deployment platform)."
  );
}

const rawSupabase: any = createClient(supabaseUrl, supabaseAnonKey);

// Tracks the current tenant ID for automatic tenant filtering via Proxy below.
let _currentTenantId: string | null = null;

export function setCurrentTenantId(id: string | null) {
  _currentTenantId = id;
}

/** Returns the current tenant ID, or null if no tenant context is active. */
export function getCurrentTenantId(): string | null {
  return _currentTenantId;
}

// Tables that should NOT receive automatic tenant filtering
const SKIP_TENANT_TABLES = new Set<string>();

/**
 * Tables whose rows belong to a physical branch.
 *
 * Keep this list in sync with the branch migration. Tables that are global
 * catalog/config data, or whose branch relationship is expressed differently
 * (staff, branch_inventory), are intentionally excluded.
 */
export const BRANCH_SCOPED_TABLES = new Set<string>([
  "appointments",
  "consultations",
  "vital_signs",
  "prescriptions",
  "prescription_items",
  "dispenses",
  "dispense_items",
  "lab_tests",
  "lab_requests",
  "lab_results",
  "invoices",
  "invoice_items",
  "payments",
  "suppliers",
  "purchase_orders",
  "purchase_order_items",
  "wards",
  "beds",
  "admissions",
  "discharges",
  "radiology_categories",
  "radiology_exams",
  "radiology_requests",
  "radiology_results",
  "audit_logs",
  "notifications",
  "patients",
  "accounting_income",
  "accounting_expenses",
  "bank_accounts",
  "reconciliation_sessions",
  "reconciliation_entries",
  "inpatient_vitals",
  "inpatient_medication_schedules",
  "inpatient_fluid_entries",
  "inpatient_clinical_notes",
  "messages",
  "message_conversations",
  "message_participants",
]);

/**
 * Writes that remain valid while the All Branches overview is selected.
 * Branch management and tenant/global settings are configuration, not
 * operational branch data.
 */
const READ_ONLY_WRITE_BYPASS_TABLES = new Set<string>([
  "branches",
  "global_settings",
  "users",
  "tenants",
  "notifications",
]);

interface BranchScope {
  enabled: boolean;
  branchId: string | null;
  readAll: boolean;
  writeBranchId: string | null;
  schemaReady: boolean;
  /** Null for admins; otherwise the exact branches this user may access. */
  allowedBranchIds: string[] | null;
}

let _branchScope: BranchScope = {
  enabled: false,
  branchId: null,
  readAll: true,
  writeBranchId: null,
  schemaReady: false,
  allowedBranchIds: null,
};

let _branchSchemaProbe: Promise<boolean> | null = null;

/**
 * Detects whether the operational branch-scope migration has been applied.
 * `patients.branch_id` is added by that migration, so it is a safe sentinel.
 * Until it exists, branch scoping is disabled and the app keeps its previous
 * tenant-wide behavior instead of issuing queries against missing columns.
 */
export async function checkBranchScopeSchema(force = false): Promise<boolean> {
  if (!force && _branchSchemaProbe) return _branchSchemaProbe;
  _branchSchemaProbe = (async () => {
    try {
      const response = await fetch("/api/branch-schema", { cache: "no-store" });
      if (!response.ok) return false;
      const result = await response.json();
      return result?.ready === true;
    } catch {
      return false;
    }
  })();
  const ready = await _branchSchemaProbe;
  _branchScope.schemaReady = ready;
  return ready;
}

export function setBranchScope(scope: Partial<BranchScope>) {
  _branchScope = { ..._branchScope, ...scope };
}

export function getBranchScope(): BranchScope {
  return { ..._branchScope };
}

function addBranchScopeArgs(args: any[]): any[] {
  if (!Array.isArray(args) || args.length === 0) return args;
  const data = args[0];
  const branchId = _branchScope.writeBranchId;
  if (!branchId) return args;
  if (Array.isArray(data)) {
    return [data.map((row) => (row && typeof row === "object" ? { ...row, branch_id: branchId } : row)), ...args.slice(1)];
  }
  if (data && typeof data === "object") {
    return [{ ...data, branch_id: branchId }, ...args.slice(1)];
  }
  return args;
}

const NO_BRANCH_ACCESS_ID = "00000000-0000-0000-0000-000000000000";

function assertBranchWritesAllowed(table: string) {
  if (!_branchScope.enabled || !_branchScope.schemaReady) return;
  if (_branchScope.readAll) {
    if (READ_ONLY_WRITE_BYPASS_TABLES.has(table)) return;
    throw new Error(`All Branches is a read-only overview. Select a specific branch before changing ${table}.`);
  }
  const allowed = _branchScope.allowedBranchIds;
  if (allowed && allowed.length === 0) {
    throw new Error("You are not assigned to any branch.");
  }
  if (BRANCH_SCOPED_TABLES.has(table) && !_branchScope.writeBranchId) {
    throw new Error(`Select a specific branch before changing ${table}.`);
  }
  const branchId = _branchScope.writeBranchId;
  if (allowed && branchId && !allowed.includes(branchId)) {
    throw new Error("You are not assigned to the selected branch.");
  }
}

/** Wraps a query builder in a nested Proxy that auto-adds tenant/branch filtering. */
function addTenantFilter(table: string, builder: any): any {
  const tenantId = _currentTenantId;
  const branchScope = _branchScope;
  const schemaReady = branchScope.enabled && branchScope.schemaReady;
  const requestedBranchId = schemaReady && !branchScope.readAll ? branchScope.branchId : null;
  const allowed = branchScope.allowedBranchIds;
  const branchTable = schemaReady && BRANCH_SCOPED_TABLES.has(table);
  // Fail closed: a user with zero assigned branches must never fall back to
  // tenant-wide reads. An impossible UUID yields empty result sets safely.
  const branchId = allowed && allowed.length === 0 && branchTable
    ? NO_BRANCH_ACCESS_ID
    : requestedBranchId && allowed && !allowed.includes(requestedBranchId)
      ? allowed[0] || NO_BRANCH_ACCESS_ID
      : requestedBranchId;
  const tenantActive = !!tenantId && !SKIP_TENANT_TABLES.has(table);
  if (!tenantActive && !branchTable) return builder;

  const scopedSelect = (...args: any[]) => {
    let next = (builder as any).select(...args);
    if (tenantId && !SKIP_TENANT_TABLES.has(table)) next = next.eq("tenant_id", tenantId);
    if (branchId && branchTable) next = next.eq("branch_id", branchId);
    return next;
  };

  return new Proxy(builder, {
    get(bTarget, bProp, bReceiver) {
      if (bProp === "select") return scopedSelect;
      if (bProp === "update") {
        assertBranchWritesAllowed(table);
        return (...args: any[]) => {
          let next = (bTarget as any).update(...args);
          if (tenantId && !SKIP_TENANT_TABLES.has(table)) next = next.eq("tenant_id", tenantId);
          if (branchId && branchTable) next = next.eq("branch_id", branchId);
          return next;
        };
      }
      if (bProp === "delete") {
        assertBranchWritesAllowed(table);
        return (...args: any[]) => {
          let next = (bTarget as any).delete(...args);
          if (tenantId && !SKIP_TENANT_TABLES.has(table)) next = next.eq("tenant_id", tenantId);
          if (branchId && branchTable) next = next.eq("branch_id", branchId);
          return next;
        };
      }
      if (bProp === "insert") {
        assertBranchWritesAllowed(table);
        return (...args: any[]) => {
          let nextArgs = args;
          if (tenantId && !SKIP_TENANT_TABLES.has(table)) nextArgs = addTenantArgs(nextArgs, tenantId);
          if (branchTable) nextArgs = addBranchScopeArgs(nextArgs);
          return (bTarget as any).insert(...nextArgs);
        };
      }
      if (bProp === "upsert") {
        assertBranchWritesAllowed(table);
        return (...args: any[]) => {
          let nextArgs = args;
          if (tenantId && !SKIP_TENANT_TABLES.has(table)) nextArgs = addTenantArgs(nextArgs, tenantId);
          if (branchTable) nextArgs = addBranchScopeArgs(nextArgs);
          return (bTarget as any).upsert(...nextArgs);
        };
      }
      return Reflect.get(bTarget, bProp, bReceiver);
    },
  });
}

function addTenantArgs(args: any[], tenantId: string): any[] {
  if (!Array.isArray(args) || args.length === 0) return args;
  const data = args[0];
  if (Array.isArray(data)) {
    return [data.map((row) => (row && typeof row === "object" ? { ...row, tenant_id: tenantId } : row)), ...args.slice(1)];
  }
  if (data && typeof data === "object") {
    return [{ ...data, tenant_id: tenantId }, ...args.slice(1)];
  }
  return args;
}

export const supabase: any = new Proxy(rawSupabase, {
  get(target, prop, receiver) {
    if (prop === "from") {
      return (table: string) => addTenantFilter(table, target.from(table));
    }
    return Reflect.get(target, prop, receiver);
  },
}) as any;

// Converts snake_case DB rows to camelCase (frontend expects camelCase from original Prisma API)
export function toCamel(obj: any): any {
  if (Array.isArray(obj)) return obj.map(toCamel);
  if (obj && typeof obj === "object" && obj.constructor === Object) {
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(obj)) {
      const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      result[camelKey] = toCamel(value);
    }
    return result;
  }
  return obj;
}
