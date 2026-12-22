export type AvailabilityStatus = "Active" | "Off-Duty" | "On Leave";

export type StaffPosition = string;

export interface StaffRecord {
  staff_id: string;
  name: string;
  position: StaffPosition;
  department: string;
  availability_status: AvailabilityStatus;
  is_clinician: boolean;
  gender: string;
  address: string;
  email: string;
  phone: string;
  canLogin: boolean;
  password: string;
  profilePicture: string;
  authUserId?: string;
  primaryBranchId?: string | null;
  branchIds?: string[];
  /** Explicit system role (from users.role); falls back to position mapping when absent. */
  role?: string | null;
}
