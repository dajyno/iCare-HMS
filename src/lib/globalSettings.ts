import type { GlobalSettings, RoleKey, RolePermissions } from "@/src/types/globalSettings";
import { normalizeRole } from "./roles";

const STORAGE_KEY = "icare_global_settings";

const ALL_ROUTES = [
  "/dashboard",
  "/appointments",
  "/patients",
  "/consultations",
  "/consultations/vitals",
  "/laboratory",
  "/radiology",
  "/pharmacy/prescriptions",
  "/pharmacy/dispensing-log",
  "/pharmacy/inventory",
  "/pharmacy/analytics",
  "/billing",
  "/accounting",
  "/accounting/registries",
  "/accounting/ledger",
  "/accounting/banks",
  "/accounting/reports",
  "/inventory",
  "/inpatient",
  "/staff",
  "/reports",
  "/reports/clinical",
  "/reports/revenue",
  "/reports/revenue-by-service-type",
  "/reports/referrals",
  "/messages",
  "/settings",
  "/profile",
] as const;

function fullAccess(): RolePermissions {
  return { allowedRoutes: [...ALL_ROUTES], write: true, approve: true };
}

function noAccess(): RolePermissions {
  return { allowedRoutes: [], write: false, approve: false };
}

function routeAccess(...routes: string[]): RolePermissions {
  return { allowedRoutes: [...routes], write: true, approve: false };
}

function defaultRbacMatrix(): Record<RoleKey, RolePermissions> {
  return {
    SuperAdmin: fullAccess(),
    HospitalAdmin: fullAccess(),
    ChiefMedicalOfficer: fullAccess(),
    Doctor: routeAccess(
      "/dashboard", "/appointments", "/patients", "/consultations",
      "/consultations/vitals", "/laboratory", "/radiology",
      "/pharmacy/prescriptions", "/billing", "/reports/clinical", "/messages", "/profile"
    ),
    Nurse: routeAccess(
      "/dashboard", "/appointments", "/patients", "/consultations/vitals",
      "/inpatient", "/messages", "/profile"
    ),
    LabTechnician: routeAccess(
      "/dashboard", "/laboratory", "/messages", "/profile"
    ),
    Pharmacist: routeAccess(
      "/dashboard", "/pharmacy/prescriptions", "/pharmacy/dispensing-log",
      "/pharmacy/inventory", "/pharmacy/analytics", "/messages", "/profile"
    ),
    Radiologist: routeAccess(
      "/dashboard", "/radiology", "/messages", "/profile"
    ),
    Accountant: routeAccess(
      "/dashboard", "/billing", "/messages", "/profile",
      "/accounting", "/accounting/registries", "/accounting/ledger",
      "/accounting/banks", "/accounting/reports"
    ),
    FrontDesk: routeAccess(
      "/dashboard", "/appointments", "/patients", "/billing", "/messages", "/profile"
    ),
    Admin: routeAccess(
      "/dashboard", "/appointments", "/patients", "/staff",
      "/reports", "/reports/clinical", "/messages", "/settings", "/profile"
    ),
  };
}

/** Migrates legacy RBAC matrix keys (e.g. `Administrator` → `Admin`). */
export function migrateRbacMatrix(
  matrix: Partial<Record<string, RolePermissions>> | undefined
): Record<RoleKey, RolePermissions> | undefined {
  if (!matrix) return undefined;
  const defaults = defaultRbacMatrix();
  const migrated: Record<string, RolePermissions> = { ...matrix };
  for (const [key, permissions] of Object.entries(matrix)) {
    const normalized = normalizeRole(key);
    if (!normalized) {
      delete migrated[key];
      continue;
    }
    if (normalized !== key) {
      if (!migrated[normalized]) migrated[normalized] = permissions;
      delete migrated[key];
    }
  }
  // Saved RBAC matrices predate newer routes. Roles that already had access to
  // the pharmacy workspace (including full-access roles) should automatically
  // receive the Dispensing Log without needing to reset their settings.
  for (const [key, permissions] of Object.entries(migrated)) {
    if (
      permissions &&
      Array.isArray(permissions.allowedRoutes) &&
      permissions.allowedRoutes.includes("/pharmacy/prescriptions") &&
      !permissions.allowedRoutes.includes("/pharmacy/dispensing-log")
    ) {
      migrated[key] = {
        ...permissions,
        allowedRoutes: [...permissions.allowedRoutes, "/pharmacy/dispensing-log"],
      };
    }
  }
  return { ...defaults, ...migrated } as Record<RoleKey, RolePermissions>;
}

export function getDefaultSettings(): GlobalSettings {
  return {
    hospitalName: "iCare Medical Center",
    hospitalAddress: "123 Healthcare Avenue, Medical District",
    hospitalCode: "HMS",
    systemEmail: "admin@icare.com",
    databaseLastBackup: null,

    baseCurrency: "USD",
    vatEnabled: true,
    vatPercentage: 7.5,
    invoicePaymentTerms: "Payment is due within 30 days from the date of invoice.",
    invoiceConditions: "All prices are in the stated currency. Late payments may incur additional charges.",

    rbacMatrix: defaultRbacMatrix(),
    staffRouteOverrides: {},

    pendingTransactionAlerts: true,
    lowStockAlerts: true,
    automatedPatientReminders: false,

    timezone: "UTC",
    language: "en",
    dateFormat: "YYYY-MM-DD",
    timeFormat: "24h",
  };
}

export function loadSettings(): GlobalSettings {
  if (typeof window === "undefined") return getDefaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultSettings();
    const parsed = JSON.parse(raw) as Partial<GlobalSettings>;
    const defaults = getDefaultSettings();
    return {
      ...defaults,
      ...parsed,
      rbacMatrix: migrateRbacMatrix(parsed.rbacMatrix) || defaults.rbacMatrix,
    };
  } catch {
    return getDefaultSettings();
  }
}

export function saveSettings(settings: GlobalSettings): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export function resetSettings(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}
