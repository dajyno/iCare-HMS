import type { RoleName } from "@/src/lib/roles";

export type RoleKey = RoleName;

export interface RolePermissions {
  allowedRoutes: string[];
  write: boolean;
  approve: boolean;
}

export interface GlobalSettings {
  hospitalName: string;
  hospitalAddress: string;
  hospitalCode: string;
  systemEmail: string;
  databaseLastBackup: string | null;

  baseCurrency: string;
  vatEnabled: boolean;
  vatPercentage: number;
  invoicePaymentTerms: string;
  invoiceConditions: string;

  rbacMatrix: Record<RoleKey, RolePermissions>;
  staffRouteOverrides: Record<string, string[]>; // auth_user_id → additional allowed routes

  pendingTransactionAlerts: boolean;
  lowStockAlerts: boolean;
  automatedPatientReminders: boolean;

  timezone: string;
  language: string;
  dateFormat: string;
  timeFormat: string;
}
