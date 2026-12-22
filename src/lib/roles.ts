import { ROLES } from "../constants";

export const ROLE_VALUES = [
  ROLES.SUPER_ADMIN,
  ROLES.HOSPITAL_ADMIN,
  ROLES.CHIEF_MEDICAL_OFFICER,
  ROLES.DOCTOR,
  ROLES.NURSE,
  ROLES.LAB_TECH,
  ROLES.PHARMACIST,
  ROLES.RADIOLOGIST,
  ROLES.ACCOUNTANT,
  ROLES.FRONT_DESK,
  ROLES.ADMIN,
] as const;

export type RoleName = (typeof ROLE_VALUES)[number];

/** Senior roles allowed to see the branch switcher and All Branches. */
export const SENIOR_BRANCH_ROLES: readonly RoleName[] = [
  ROLES.SUPER_ADMIN,
  ROLES.HOSPITAL_ADMIN,
  ROLES.CHIEF_MEDICAL_OFFICER,
];

/** Roles assignable to staff in the UI (SuperAdmin is reserved). */
export const SELECTABLE_ROLES: readonly RoleName[] = ROLE_VALUES.filter(
  (role) => role !== ROLES.SUPER_ADMIN
);

const ROLE_ALIASES: Record<string, RoleName> = {
  administrator: ROLES.ADMIN,
};

/** Normalizes stored/legacy role values (including old `Administrator`) to current roles. */
export function normalizeRole(role?: string | null): RoleName | undefined {
  if (!role) return undefined;
  const trimmed = String(role).trim();
  const exact = ROLE_VALUES.find((r) => r === trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  const aliased = ROLE_ALIASES[lower];
  if (aliased) return aliased;
  return ROLE_VALUES.find((r) => r.toLowerCase() === lower);
}

export const ROLE_LABELS: Record<RoleName, string> = {
  SuperAdmin: "SuperAdmin",
  HospitalAdmin: "HospitalAdmin (Senior)",
  ChiefMedicalOfficer: "ChiefMedicalOfficer (Senior)",
  Doctor: "Doctor",
  Nurse: "Nurse",
  LabTechnician: "LabTechnician",
  Pharmacist: "Pharmacist",
  Radiologist: "Radiologist",
  Accountant: "Accountant",
  FrontDesk: "FrontDesk",
  Admin: "Admin",
};
