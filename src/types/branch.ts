export interface Branch {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  email: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface StaffBranchAssignment {
  id?: string;
  tenantId?: string;
  staffId: string;
  branchId: string;
  isPrimary: boolean;
}
