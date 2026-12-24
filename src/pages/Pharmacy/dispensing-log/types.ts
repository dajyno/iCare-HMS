export interface DispenseLogItem {
  id: string;
  prescriptionItemId?: string | null;
  medicationId?: string | null;
  medicationName: string;
  strength?: string | null;
  unitOfMeasurement?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  duration?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface DispenseLogRow {
  id: string;
  dispenseId: string;
  dispensedAt: string;
  prescriptionId: string;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  dispensedByName: string;
  branchId?: string | null;
  branchName?: string | null;
  patientUuid: string;
  patientCode: string;
  patientName: string;
  prescriptionItemId?: string | null;
  medicationId?: string | null;
  medicationName: string;
  strength?: string | null;
  unitOfMeasurement?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  duration?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  eventItems: DispenseLogItem[];
}

export interface DispenseLogStats {
  unitsDispensed: number;
  drugLines: number;
  prescriptionsFilled: number;
}

export interface DispenseLogResult {
  rows: DispenseLogRow[];
  total: number;
  stats: DispenseLogStats;
}

export interface DispensingLogFilters {
  dateFrom?: string | null;
  dateTo?: string | null;
  patientSearch?: string;
  drugSearch?: string;
  page: number;
  pageSize: number;
}
