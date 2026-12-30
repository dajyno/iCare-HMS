export interface Patient {
  folderNo: string;
  name: string;
  age: number;
  allergies: string[];
  patientId?: string;
}

export interface VitalsRecord {
  timestamp: string;
  bp: string;
  pulse: number;
  temp: number;
  spo2: number;
  observations: string;
}

export interface AdministrationLogEntry {
  slot: string;
  status: "Administered" | "Pending" | "Missed" | "Skipped";
  loggedAt: string | null;
  note: string;
}

export interface MedicationSchedule {
  scheduleEntryId: string;
  drugId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  frequency: "OD" | "BD" | "TDS" | "PRN" | "Custom";
  assignedSlots: string[];
  administrationLog: AdministrationLogEntry[];
  /** Linked pharmacy prescription item when the integration migration is applied. */
  prescriptionItemId?: string;
}

export interface FluidEntry {
  itemId: string;
  timestamp: string;
  source: string;
  volume: number;
}

export interface FluidLedger {
  intake: FluidEntry[];
  output: FluidEntry[];
}

export interface ActiveAdmission {
  admissionId: string;
  wardId?: string;
  bedId?: string;
  wardCode: string;
  bedNo: string;
  patient: Patient;
  attendingPhysician: string;
  admissionDate: string;
  dischargeDate?: string;
  daysAdmitted: number;
  careStatus: "Meds Due" | "Critical Observation" | "Stable" | "Discharged";
  vitalsHistory: VitalsRecord[];
  medicationSchedule: MedicationSchedule[];
  fluidLedger: FluidLedger;
  clinicalNotes: string;
  dischargeInvoiceId?: string;
  dischargeInvoicePaid?: boolean;
}

export interface BedUnit {
  bedCode: string;
  status: "Available" | "Occupied" | "Maintenance/Sanitizing";
  price: number;
}

export interface WardConfig {
  wardId: string;
  name: string;
  department: string;
  totalBeds: number;
  beds: BedUnit[];
}

export interface InpatientMasterState {
  activeAdmissions: ActiveAdmission[];
  wardConfiguration: WardConfig[];
}

export type CareStatus = ActiveAdmission["careStatus"];
export type BedStatus = BedUnit["status"];
export type MedFrequency = MedicationSchedule["frequency"];
export type AdminStatus = AdministrationLogEntry["status"];
