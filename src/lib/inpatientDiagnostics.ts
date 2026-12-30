import { getCurrentTenantId, supabase, toCamel } from "@/src/lib/supabase";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isDiagnosticUuid(value: string | undefined | null): value is string {
  return !!value && UUID_PATTERN.test(value);
}

export function isDiagnosticIntegrationError(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    (/admission_id|unit_price|attach_inpatient_diagnostics_to_invoice/i.test(message) &&
      /does not exist|schema cache|could not find|function|not found/i.test(message))
  );
}

export class DiagnosticIntegrationUnavailableError extends Error {
  constructor(
    message = "Inpatient diagnostics are not enabled in this database yet. Apply the inpatient diagnostics migration first."
  ) {
    super(message);
    this.name = "DiagnosticIntegrationUnavailableError";
  }
}

export type DiagnosticKind = "lab" | "radiology";
export type DiagnosticBillingState = "pending" | "performed" | "cancelled" | "paid";

const LAB_PERFORMED_STATUSES = new Set([
  "SampleCollected",
  "InProgress",
  "AwaitingValidation",
  "Completed",
]);
const RADIOLOGY_PERFORMED_STATUSES = new Set(["InProgress", "Completed"]);

export interface InpatientDiagnosticOrder {
  id: string;
  kind: DiagnosticKind;
  batchId: string | null;
  admissionId: string | null;
  status: string;
  paymentStatus: string;
  invoiceId: string | null;
  unitPrice: number | null;
  catalogPrice: number;
  name: string;
  category: string | null;
  createdAt: string | null;
  requestedByName: string | null;
  referredBy: string | null;
  result: any | null;
}

export interface InpatientDiagnosticCharges {
  available: boolean;
  invoiceGenerated: boolean;
  lab: InpatientDiagnosticOrder[];
  radiology: InpatientDiagnosticOrder[];
  performedOrders: InpatientDiagnosticOrder[];
  pendingOrders: InpatientDiagnosticOrder[];
  cancelledOrders: InpatientDiagnosticOrder[];
  performedCount: number;
  pendingCount: number;
  cancelledCount: number;
  /** Performed tests, including zero-priced ones. Zero-price lines are not invoiced. */
  lines: DiagnosticChargeLine[];
}

export interface DiagnosticChargeLine {
  key: string;
  requestId: string;
  kind: DiagnosticKind;
  kindLabel: "Laboratory" | "Radiology";
  name: string;
  category: string;
  unitPrice: number;
  total: number;
  orderedAt: string | null;
}

function normaliseSingle(value: any): any | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function hasDiagnosticResult(order: any): boolean {
  if (!order) return false;
  return !!normaliseSingle(order.result) || !!normaliseSingle(order.results);
}

export function isDiagnosticPerformed(kind: DiagnosticKind, order: any): boolean {
  if (!order || order.status === "Cancelled") return false;
  if (hasDiagnosticResult(order)) return true;
  const status = String(order.status || "");
  return kind === "lab"
    ? LAB_PERFORMED_STATUSES.has(status)
    : RADIOLOGY_PERFORMED_STATUSES.has(status);
}

export function getDiagnosticBillingState(
  kind: DiagnosticKind,
  order: any
): DiagnosticBillingState {
  if (!order) return "pending";
  if (order.status === "Cancelled") return "cancelled";
  if (order.paymentStatus === "Paid" || order.payment_status === "Paid") return "paid";
  if (isDiagnosticPerformed(kind, order)) return "performed";
  return "pending";
}

/** Upfront payment is not required for admission-linked diagnostics. */
export function isDiagnosticPaymentCleared(order: any): boolean {
  if (!order) return false;
  return (
    order.paymentStatus === "Paid" ||
    order.payment_status === "Paid" ||
    !!order.admissionId ||
    !!order.admission_id
  );
}

export function getDiagnosticPaymentLabel(order: any): "Paid" | "Billed at Discharge" | "Unpaid" {
  if (!order) return "Unpaid";
  if (order.paymentStatus === "Paid" || order.payment_status === "Paid") return "Paid";
  if (order.admissionId || order.admission_id) return "Billed at Discharge";
  return "Unpaid";
}

export function getDiagnosticBatchPaymentLabel(requests: any[]): "Paid" | "Billed at Discharge" | "Unpaid" {
  const list = Array.isArray(requests) ? requests : [];
  if (list.length === 0) return "Unpaid";
  if (list.every((r) => r?.paymentStatus === "Paid" || r?.payment_status === "Paid")) {
    return "Paid";
  }
  const allLinked = list.every((r) => !!(r?.admissionId || r?.admission_id));
  if (allLinked) return "Billed at Discharge";
  return "Unpaid";
}

function mapLabOrder(row: any): InpatientDiagnosticOrder {
  const test = row.test ?? {};
  const result = normaliseSingle(row.result);
  return {
    id: row.id,
    kind: "lab",
    batchId: row.batchId ?? null,
    admissionId: row.admissionId ?? null,
    status: row.status ?? "Requested",
    paymentStatus: row.paymentStatus ?? "Unpaid",
    invoiceId: row.invoiceId ?? null,
    unitPrice:
      row.unitPrice === null || row.unitPrice === undefined
        ? null
        : Number(row.unitPrice),
    catalogPrice: Number(test.price ?? 0) || 0,
    name: test.name || "Unknown test",
    category: test.category || "Laboratory",
    createdAt: row.createdAt ?? null,
    requestedByName: row.requestedByName ?? null,
    referredBy: row.referredBy ?? null,
    result,
  };
}

function mapRadiologyOrder(row: any): InpatientDiagnosticOrder {
  const exam = row.exam ?? {};
  const result = normaliseSingle(row.result);
  return {
    id: row.id,
    kind: "radiology",
    batchId: row.batchId ?? null,
    admissionId: row.admissionId ?? null,
    status: row.status ?? "Requested",
    paymentStatus: row.paymentStatus ?? "Unpaid",
    invoiceId: row.invoiceId ?? null,
    unitPrice:
      row.unitPrice === null || row.unitPrice === undefined
        ? null
        : Number(row.unitPrice),
    catalogPrice: Number(exam.price ?? 0) || 0,
    name: exam.name || "Unknown examination",
    category: exam.category?.name || "Radiology",
    createdAt: row.createdAt ?? null,
    requestedByName: null,
    referredBy: row.referredBy ?? null,
    result,
  };
}

function chargeLineFromOrder(order: InpatientDiagnosticOrder, index: number): DiagnosticChargeLine {
  const unitPrice = Number(order.unitPrice ?? order.catalogPrice ?? 0) || 0;
  return {
    key: `${order.kind}-${order.id || index}`,
    requestId: order.id,
    kind: order.kind,
    kindLabel: order.kind === "lab" ? "Laboratory" : "Radiology",
    name: order.name,
    category: order.category || (order.kind === "lab" ? "Laboratory" : "Radiology"),
    unitPrice,
    total: unitPrice,
    orderedAt: order.createdAt,
  };
}

/**
 * Loads every laboratory/radiology request linked to an admission, with
 * results and its performed/pending/cancelled classification.
 * Returns `available: false` when the diagnostics migration has not been applied.
 */
export async function loadInpatientDiagnostics(
  admissionId: string
): Promise<InpatientDiagnosticCharges> {
  const empty: InpatientDiagnosticCharges = {
    available: true,
    invoiceGenerated: false,
    lab: [],
    radiology: [],
    performedOrders: [],
    pendingOrders: [],
    cancelledOrders: [],
    performedCount: 0,
    pendingCount: 0,
    cancelledCount: 0,
    lines: [],
  };
  if (!isDiagnosticUuid(admissionId)) return empty;

  const s = supabase as any;
  // Use `*` for the request/result/catalog rows so optional legacy columns
  // (for example requested_by_name or attachment_url) never make an otherwise
  // migrated database look unavailable. The admission_id filter below still
  // detects when the diagnostics migration has not been applied.
  const labColumns =
    "*, test:lab_tests(*), result:lab_results(*)";
  const radiologyColumns =
    "*, exam:radiology_exams(*, category:radiology_categories(*)), result:radiology_results(*)";

  let labRows: any[] = [];
  let radiologyRows: any[] = [];

  try {
    const [labRes, radRes] = await Promise.all([
      s
        .from("lab_requests")
        .select(labColumns)
        .eq("admission_id", admissionId)
        .order("created_at", { ascending: false }),
      s
        .from("radiology_requests")
        .select(radiologyColumns)
        .eq("admission_id", admissionId)
        .order("created_at", { ascending: false }),
    ]);

    const missingError = [labRes.error, radRes.error].find((e: any) =>
      isDiagnosticIntegrationError(e)
    );
    if (missingError) {
      return { ...empty, available: false };
    }
    if (labRes.error) throw labRes.error;
    if (radRes.error) throw radRes.error;

    labRows = toCamel(labRes.data ?? []);
    radiologyRows = toCamel(radRes.data ?? []);
  } catch (err) {
    if (isDiagnosticIntegrationError(err)) {
      return { ...empty, available: false };
    }
    throw err;
  }

  let invoiceGenerated = false;
  try {
    const { data: invoiceRow, error: invoiceError } = await s
      .from("invoices")
      .select("id")
      .eq("admission_id", admissionId)
      .limit(1)
      .maybeSingle();
    if (!invoiceError && invoiceRow?.id) invoiceGenerated = true;
    if (invoiceError && !isDiagnosticIntegrationError(invoiceError)) {
      console.warn("[inpatient-diagnostics] Failed to check admission invoice:", invoiceError);
    }
  } catch (err) {
    console.warn("[inpatient-diagnostics] Failed to check admission invoice:", err);
  }

  const lab = labRows.map(mapLabOrder);
  const radiology = radiologyRows.map(mapRadiologyOrder);
  const all = [...lab, ...radiology];
  const performedOrders = all.filter((o) => isDiagnosticPerformed(o.kind, o));
  const cancelledOrders = all.filter((o) => o.status === "Cancelled");
  const pendingOrders = all.filter(
    (o) => o.status !== "Cancelled" && !isDiagnosticPerformed(o.kind, o)
  );
  const lines = performedOrders.map(chargeLineFromOrder);

  return {
    available: true,
    invoiceGenerated,
    lab,
    radiology,
    performedOrders,
    pendingOrders,
    cancelledOrders,
    performedCount: performedOrders.length,
    pendingCount: pendingOrders.length,
    cancelledCount: cancelledOrders.length,
    lines,
  };
}

export async function loadInpatientDiagnosticCharges(
  admissionId: string
): Promise<InpatientDiagnosticCharges> {
  return loadInpatientDiagnostics(admissionId);
}

export interface InpatientDiagnosticOrderInput {
  testId?: string;
  examId?: string;
  name?: string;
  price?: number;
}

export interface CreateInpatientDiagnosticOrderParams {
  kind: DiagnosticKind;
  admissionId: string;
  patientId: string;
  items: InpatientDiagnosticOrderInput[];
  orderedByName?: string | null;
  orderedById?: string | null;
  referredBy?: string | null;
  folderNo?: string | null;
}

function generateDiagnosticBatchId(): string {
  return `BATCH-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

async function resolveLabTest(
  s: any,
  item: InpatientDiagnosticOrderInput
): Promise<{ id: string; name: string; price: number }> {
  const columns = "id, name, price";
  if (item.testId) {
    const { data, error } = await s
      .from("lab_tests")
      .select(columns)
      .eq("id", item.testId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("The selected laboratory test no longer exists.");
    return { id: data.id, name: data.name, price: Number(data.price ?? 0) || 0 };
  }

  const name = (item.name || "").trim();
  if (!name) throw new Error("A test name is required.");
  let { data: existing, error: existingError } = await s
    .from("lab_tests")
    .select(columns)
    .eq("name", name)
    .maybeSingle();
  if (existingError) throw existingError;

  if (!existing) {
    const price = Number(item.price ?? 0) || 0;
    const { error: rpcError } = await supabase.rpc("ensure_lab_test", {
      test_name: name,
      test_price: price,
    });
    if (rpcError) {
      const { error: insertError } = await s
        .from("lab_tests")
        .insert({ name, status: "active", price });
      if (insertError) throw insertError;
    }
    const { data: found, error: foundError } = await s
      .from("lab_tests")
      .select(columns)
      .eq("name", name)
      .maybeSingle();
    if (foundError) throw foundError;
    if (!found) throw new Error("Could not register the custom laboratory test.");
    existing = found;
  }

  return { id: existing.id, name: existing.name, price: Number(existing.price ?? 0) || 0 };
}

async function resolveRadiologyExam(
  s: any,
  item: InpatientDiagnosticOrderInput
): Promise<{ id: string; name: string; price: number }> {
  const columns = "id, name, price";
  if (item.examId) {
    const { data, error } = await s
      .from("radiology_exams")
      .select(columns)
      .eq("id", item.examId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("The selected radiology examination no longer exists.");
    return { id: data.id, name: data.name, price: Number(data.price ?? 0) || 0 };
  }

  const name = (item.name || "").trim();
  if (!name) throw new Error("An examination name is required.");
  let { data: existing, error: existingError } = await s
    .from("radiology_exams")
    .select(columns)
    .eq("name", name)
    .maybeSingle();
  if (existingError) throw existingError;

  if (!existing) {
    const price = Number(item.price ?? 0) || 0;
    const { data: categories, error: categoryError } = await s
      .from("radiology_categories")
      .select("id")
      .limit(1);
    if (categoryError) throw categoryError;
    const categoryId = categories?.[0]?.id;
    if (!categoryId) {
      throw new Error("Configure a radiology category before adding custom examinations.");
    }
    const { error: insertError } = await s
      .from("radiology_exams")
      .insert({ name, category_id: categoryId, price, status: "active" });
    if (insertError) throw insertError;
    const { data: found, error: foundError } = await s
      .from("radiology_exams")
      .select(columns)
      .eq("name", name)
      .maybeSingle();
    if (foundError) throw foundError;
    if (!found) throw new Error("Could not register the custom radiology examination.");
    existing = found;
  }

  return { id: existing.id, name: existing.name, price: Number(existing.price ?? 0) || 0 };
}

/**
 * Creates one laboratory or radiology order batch linked to an admission.
 * No invoice is created: bills are produced only when the discharge invoice
 * is generated, and only for performed tests.
 */
export async function createInpatientDiagnosticOrder(
  params: CreateInpatientDiagnosticOrderParams
): Promise<{ batchId: string; count: number }> {
  const { kind, admissionId, patientId, items } = params;
  if (!isDiagnosticUuid(admissionId) || !isDiagnosticUuid(patientId)) {
    throw new Error("A valid admission and patient are required.");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Select at least one test or examination.");
  }

  const s = supabase as any;
  const table = kind === "lab" ? "lab_requests" : "radiology_requests";

  try {
    const { data: admission, error: admissionError } = await s
      .from("admissions")
      .select("id, patient_id, status")
      .eq("id", admissionId)
      .maybeSingle();
    if (admissionError) throw admissionError;
    if (!admission || admission.patient_id !== patientId) {
      throw new Error("The admission does not belong to this patient.");
    }
    if (admission.status !== "Admitted") {
      throw new Error("Tests can only be ordered while the patient is admitted.");
    }

    const { data: invoiceRow, error: invoiceError } = await s
      .from("invoices")
      .select("id")
      .eq("admission_id", admissionId)
      .limit(1)
      .maybeSingle();
    if (invoiceError) {
      if (isDiagnosticIntegrationError(invoiceError)) {
        throw new DiagnosticIntegrationUnavailableError();
      }
      throw invoiceError;
    }
    if (invoiceRow?.id) {
      throw new Error(
        "A discharge invoice has already been generated for this admission. New test orders can no longer be added."
      );
    }

    const batchId = generateDiagnosticBatchId();
    const seen = new Set<string>();
    let rows: Record<string, any>[] = [];

    if (kind === "lab") {
      for (const item of items) {
        const resolved = await resolveLabTest(s, item);
        if (seen.has(resolved.id)) continue;
        seen.add(resolved.id);
        rows.push({
          patient_id: patientId,
          test_id: resolved.id,
          batch_id: batchId,
          admission_id: admissionId,
          status: "Requested",
          payment_status: "Unpaid",
          invoice_id: null,
          unit_price: resolved.price,
          requested_by_name: params.orderedByName ?? null,
          referred_by: params.referredBy?.trim() ? params.referredBy.trim() : null,
        });
      }
    } else {
      for (const item of items) {
        const resolved = await resolveRadiologyExam(s, item);
        if (seen.has(resolved.id)) continue;
        seen.add(resolved.id);
        rows.push({
          patient_id: patientId,
          exam_id: resolved.id,
          folder_no: params.folderNo ?? null,
          batch_id: batchId,
          admission_id: admissionId,
          status: "Requested",
          payment_status: "Unpaid",
          invoice_id: null,
          unit_price: resolved.price,
          requested_by_id: params.orderedById ?? null,
          referred_by: params.referredBy?.trim() ? params.referredBy.trim() : null,
        });
      }
    }

    if (rows.length === 0) throw new Error("Select at least one test or examination.");

    const { error: insertError } = await s.from(table).insert(rows);
    if (insertError) {
      if (isDiagnosticIntegrationError(insertError)) {
        throw new DiagnosticIntegrationUnavailableError();
      }
      throw insertError;
    }

    return { batchId, count: rows.length };
  } catch (err) {
    if (err instanceof DiagnosticIntegrationUnavailableError) throw err;
    if (isDiagnosticIntegrationError(err)) throw new DiagnosticIntegrationUnavailableError();
    throw err;
  }
}

/** Cancels an unperformed admission-linked request before invoicing. */
export async function cancelInpatientDiagnosticRequest(
  kind: DiagnosticKind,
  requestId: string
): Promise<void> {
  const s = supabase as any;
  const table = kind === "lab" ? "lab_requests" : "radiology_requests";
  const resultTable = kind === "lab" ? "lab_results" : "radiology_results";

  const { data: row, error } = await s
    .from(table)
    .select("id, admission_id, status, invoice_id")
    .eq("id", requestId)
    .maybeSingle();
  if (error) {
    if (isDiagnosticIntegrationError(error)) throw new DiagnosticIntegrationUnavailableError();
    throw error;
  }
  if (!row) throw new Error("Request not found.");
  if (!row.admission_id) {
    throw new Error("Only tests ordered during this admission can be cancelled here.");
  }
  if (row.invoice_id) {
    throw new Error("The discharge invoice has already been generated and this test is attached to it.");
  }
  if (row.status !== "Requested") {
    throw new Error("Only unperformed requested tests can be cancelled.");
  }

  const { data: resultRow, error: resultError } = await s
    .from(resultTable)
    .select("id")
    .eq("request_id", requestId)
    .limit(1)
    .maybeSingle();
  if (resultError) throw resultError;
  if (resultRow?.id) {
    throw new Error("A result has already been recorded for this test; it can no longer be cancelled.");
  }

  const { error: updateError } = await s
    .from(table)
    .update({ status: "Cancelled" })
    .eq("id", requestId)
    .eq("status", "Requested")
    .is("invoice_id", null);
  if (updateError) {
    if (isDiagnosticIntegrationError(updateError)) throw new DiagnosticIntegrationUnavailableError();
    throw updateError;
  }
}

/** Links performed admission diagnostics to the generated discharge invoice. */
export async function attachInpatientDiagnosticsToInvoice(
  admissionId: string,
  invoiceId: string
): Promise<{ lab: number; radiology: number }> {
  const tenantId = getCurrentTenantId();
  if (!tenantId) return { lab: 0, radiology: 0 };
  try {
    const { data, error } = await (supabase as any).rpc(
      "attach_inpatient_diagnostics_to_invoice",
      {
        p_tenant_id: tenantId,
        p_admission_id: admissionId,
        p_invoice_id: invoiceId,
      }
    );
    if (error) {
      if (!isDiagnosticIntegrationError(error)) {
        console.warn("[inpatient-diagnostics] Failed to attach tests to invoice:", error);
      }
      return { lab: 0, radiology: 0 };
    }
    const payload = (data ?? {}) as Record<string, any>;
    return {
      lab: Number(payload.lab_count ?? 0) || 0,
      radiology: Number(payload.radiology_count ?? 0) || 0,
    };
  } catch (err) {
    console.warn("[inpatient-diagnostics] Failed to attach tests to invoice:", err);
    return { lab: 0, radiology: 0 };
  }
}
