import { getCurrentTenantId, supabase } from "@/src/lib/supabase";
import type { MedicationSchedule } from "./inpatientTypes";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): value is string {
  return !!value && UUID_PATTERN.test(value);
}

export function isMissingInpatientIntegrationError(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    (/admission_id|inpatient_schedule_id|prescription_item_id/i.test(message) &&
      /does not exist|schema cache|could not find|not found/i.test(message)) ||
    (/dispense_inpatient_dose|attach_inpatient_dispenses_to_invoice|dispense_items|dispenses/i.test(
      message
    ) &&
      /does not exist|schema cache|could not find|function/i.test(message))
  );
}

export function computeDaysAdmitted(
  admissionDate: string,
  dischargeDate?: string
): number {
  const admitted = new Date(admissionDate);
  if (Number.isNaN(admitted.getTime())) return 1;
  const end = dischargeDate ? new Date(dischargeDate) : new Date();
  if (Number.isNaN(end.getTime())) return 1;
  const diff = end.getTime() - admitted.getTime();
  return Math.max(1, Math.floor(diff / (1000 * 60 * 60 * 24)) + 1);
}

export interface DispensedMedicationLine {
  key: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface MedicationChargesResult {
  lines: DispensedMedicationLine[];
  /** "dispensing-log" when backed by dispense records, "mar" for legacy fallback. */
  source: "dispensing-log" | "mar";
}

/**
 * Builds medication charge lines from MAR administration logs. Used as a
 * fallback for legacy admissions recorded before the pharmacy integration.
 */
export function buildMedicationChargeLinesFromSchedule(
  schedule: MedicationSchedule[]
): DispensedMedicationLine[] {
  const lines: DispensedMedicationLine[] = [];
  for (const med of schedule || []) {
    const adminCount = (med.administrationLog || []).filter(
      (l) => l.status === "Administered"
    ).length;
    if (adminCount <= 0) continue;
    const quantity = adminCount * Math.max(1, Number(med.quantity) || 1);
    const unitPrice = Number(med.unitPrice) || 150;
    const total = quantity * unitPrice;
    lines.push({
      key: med.drugId || med.name || `med-${lines.length}`,
      name: med.name || "Unknown medication",
      quantity,
      unitPrice,
      total,
    });
  }
  return lines;
}

/** Normalises grouped lines so unit price × quantity matches the line total. */
function normaliseMedicationLines(
  lines: DispensedMedicationLine[]
): DispensedMedicationLine[] {
  return lines.map((line) => {
    const quantity = Number(line.quantity) || 0;
    const total = Number(line.total) || 0;
    const unitPrice =
      quantity > 0 ? Math.round((total / quantity) * 100) / 100 : line.unitPrice;
    return { ...line, quantity, total, unitPrice };
  });
}

/**
 * Returns the medications actually dispensed/administered for an inpatient
 * admission, aggregated per drug. Returns null when the pharmacy integration
 * migration is unavailable so callers can fall back to the MAR admin log.
 */
export async function fetchInpatientDispensedMedications(
  admissionId: string
): Promise<DispensedMedicationLine[] | null> {
  if (!admissionId) return null;
  try {
    const s = supabase as any;
    const { data: prescriptions, error: rxError } = await s
      .from("prescriptions")
      .select("id")
      .eq("admission_id", admissionId);
    if (rxError) {
      if (isMissingInpatientIntegrationError(rxError)) return null;
      console.warn("[inpatient-pharmacy] Failed to load linked prescriptions:", rxError);
      return null;
    }

    const rxIds = (prescriptions || []).map((p: any) => p.id).filter(Boolean);
    if (rxIds.length === 0) return [];

    const { data: dispensedItems, error: dispenseError } = await s
      .from("dispense_items")
      .select("medication_id, medication_name, quantity, unit_price, line_total")
      .in("prescription_id", rxIds);
    if (dispenseError) {
      if (isMissingInpatientIntegrationError(dispenseError)) return null;
      console.warn("[inpatient-pharmacy] Failed to load dispensed items:", dispenseError);
      return null;
    }

    const grouped = new Map<string, DispensedMedicationLine>();
    for (const row of (dispensedItems || []) as any[]) {
      const key = row.medication_id || row.medication_name || "unknown";
      const existing = grouped.get(key);
      const qty = Number(row.quantity ?? 0);
      const unitPrice = Number(row.unit_price ?? 0);
      const total = Number(row.line_total ?? qty * unitPrice);
      if (existing) {
        existing.quantity += qty;
        existing.total += total;
      } else {
        grouped.set(key, {
          key,
          name: row.medication_name || "Unknown medication",
          quantity: qty,
          unitPrice,
          total,
        });
      }
    }
    return normaliseMedicationLines(Array.from(grouped.values()));
  } catch (err) {
    console.warn("[inpatient-pharmacy] Failed to load dispensed medications:", err);
    return null;
  }
}

/**
 * Loads the medication charge lines used by both the discharge billing preview
 * and the generated invoice, so both always show the same itemised amounts.
 */
export async function loadInpatientMedicationCharges(
  admissionId: string,
  schedule: MedicationSchedule[]
): Promise<MedicationChargesResult> {
  const fallback = buildMedicationChargeLinesFromSchedule(schedule);
  const dispensed = await fetchInpatientDispensedMedications(admissionId);
  if (dispensed && dispensed.length > 0) {
    return { lines: dispensed, source: "dispensing-log" };
  }
  return { lines: fallback, source: "mar" };
}

/** Records one inpatient dose through the atomic dispensing RPC. */
export async function dispenseInpatientDose(
  prescriptionItemId: string,
  quantity: number,
  branchId: string | null,
  unitPrice?: number | null
): Promise<{ dispenseId?: string }> {
  const tenantId = getCurrentTenantId();
  if (!tenantId) throw new Error("No active hospital context. Please sign in again.");

  const { data, error } = await (supabase as any).rpc("dispense_inpatient_dose", {
    p_tenant_id: tenantId,
    p_prescription_item_id: prescriptionItemId,
    p_quantity: quantity,
    p_branch_id: branchId,
    p_unit_price: typeof unitPrice === "number" && Number.isFinite(unitPrice) ? unitPrice : null,
  });
  if (error) throw error;
  const result = (data ?? {}) as Record<string, any>;
  return { dispenseId: result.dispense_id };
}

/** Links inpatient dispensing log entries to the discharge invoice. */
export async function attachInpatientDispensesToInvoice(
  admissionId: string,
  invoiceId: string
): Promise<number> {
  const tenantId = getCurrentTenantId();
  if (!tenantId) return 0;
  try {
    const { data, error } = await (supabase as any).rpc(
      "attach_inpatient_dispenses_to_invoice",
      {
        p_tenant_id: tenantId,
        p_admission_id: admissionId,
        p_invoice_id: invoiceId,
      }
    );
    if (error) {
      if (!isMissingInpatientIntegrationError(error)) {
        console.warn("[inpatient-pharmacy] Failed to link dispenses to invoice:", error);
      }
      return 0;
    }
    return Number(data ?? 0) || 0;
  } catch (err) {
    console.warn("[inpatient-pharmacy] Failed to link dispenses to invoice:", err);
    return 0;
  }
}
