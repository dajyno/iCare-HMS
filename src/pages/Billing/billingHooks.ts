import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import { logAudit } from "@/src/lib/auditLogger";
import type { LineItem, InvoiceSummary, CatalogItem } from "./billingTypes";
import { computeLineItemAmount, computeTotalWithVat, MOCK_MEDICATIONS, MOCK_LAB_TESTS } from "./billingTypes";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { createIncomeFromPayment } from "../Accounting/hooks";
import { toast } from "sonner";

const INVOICE_LIST_COLUMNS = [
  "id",
  "invoice_number",
  "patient_id",
  "total_amount",
  "amount_paid",
  "balance",
  "status",
  "source_type",
  "prescription_id",
  "payment_method",
  "created_by",
  "paid_at",
  "created_at",
  "updated_at",
  "patient:patients(id, patient_id, first_name, last_name)",
  "items:invoice_items(id, invoice_id, description, category, quantity, unit_price, total)",
].join(", ");

function lineItemCategory(code: string): string {
  if (code.startsWith("ADM")) return "Admin";
  if (code.startsWith("CONS")) return "Consultation";
  if (code.startsWith("INP")) return "Inpatient";
  if (code.startsWith("PHM")) return "Pharmacy";
  if (code.startsWith("LAB")) return "Lab";
  if (code.startsWith("RAD")) return "Radiology";
  return "General";
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function useInvoices() {
  return useQuery<InvoiceSummary[]>({
    queryKey: ["invoices"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("invoices")
        .select(INVOICE_LIST_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) return [];
      return (toCamel(data) as InvoiceSummary[]) || [];
    },
    staleTime: 1000 * 30,
  });
}

export function usePatients(query: string) {
  return useQuery({
    queryKey: ["patients", query],
    queryFn: async () => {
      if (!query.trim() || query.trim().length < 2) return [];

      const lower = query.toLowerCase();
      const local: { id: string; patientId: string; firstName: string; lastName: string }[] = [
        { id: "mock-pt-1", patientId: "MD/0016/23", firstName: "Jerel Kevin", lastName: "Parocha" },
        { id: "mock-pt-2", patientId: "EG/0042/99", firstName: "Charity", lastName: "Enyioko" },
        { id: "mock-pt-3", patientId: "FL/0051/88", firstName: "Amara", lastName: "Okafor" },
        { id: "mock-pt-4", patientId: "AB/0033/77", firstName: "Chuka", lastName: "Okafor" },
        { id: "mock-pt-5", patientId: "CD/0022/11", firstName: "Ibrahim", lastName: "Musa" },
      ].filter(
        (p) =>
          p.firstName.toLowerCase().includes(lower) ||
          p.lastName.toLowerCase().includes(lower) ||
          p.patientId.toLowerCase().includes(lower)
      );

      try {
        const { data, error } = await (supabase as any)
          .from("patients")
          .select("id, patient_id, first_name, last_name")
          .or(
            `first_name.ilike.%${query}%,last_name.ilike.%${query}%,patient_id.ilike.%${query}%`
          )
          .limit(8);
        if (error) return local;
        const supabaseResults = toCamel(data) as {
          id: string;
          patientId: string;
          firstName: string;
          lastName: string;
        }[];
        return supabaseResults.length > 0 ? supabaseResults : local;
      } catch {
        return local;
      }
    },
    enabled: query.trim().length >= 2,
  });
}

export function useDoctors() {
  return useQuery({
    queryKey: ["doctors"],
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("staff")
          .select("staff_id, name")
          .eq("is_clinician", true)
          .neq("availability_status", "On Leave");
        if (error) return [];
        const results = toCamel(data) as { staffId: string; name: string }[];
        return results.map((d) => ({ id: d.staffId, fullName: d.name }));
      } catch {
        return [];
      }
    },
  });
}

export function useMedications(query: string) {
  return useQuery({
    queryKey: ["medications", query],
    queryFn: async () => {
      const lower = query.toLowerCase();
      const filtered = MOCK_MEDICATIONS.filter(
        (m) => m.name.toLowerCase().includes(lower)
      );

      try {
        const { data, error } = await (supabase as any)
          .from("medications")
          .select("id, name, unit_price")
          .ilike("name", `%${query}%`)
          .limit(10);
        if (error) return filtered;
        const results = ((toCamel(data) as any[]) || []).map((item) => ({
          id: item.id,
          name: item.name,
          price: item.unitPrice ?? 0,
        })) as CatalogItem[];
        return results.length > 0 ? results : filtered;
      } catch {
        return filtered;
      }
    },
    enabled: query.trim().length >= 1,
  });
}

export function useLabTests(query: string) {
  return useQuery({
    queryKey: ["labTests", query],
    queryFn: async () => {
      const lower = query.toLowerCase();
      const filtered = MOCK_LAB_TESTS.filter(
        (t) => t.name.toLowerCase().includes(lower)
      );

      try {
        const { data, error } = await (supabase as any)
          .from("lab_tests")
          .select("id, name, price")
          .ilike("name", `%${query}%`)
          .limit(10);
        if (error) return filtered;
        const results = toCamel(data) as CatalogItem[];
        return results.length > 0 ? results : filtered;
      } catch {
        return filtered;
      }
    },
    enabled: query.trim().length >= 1,
  });
}

export function useCreateInvoice() {
  const queryClient = useQueryClient();
  const { settings } = useGlobalSettings();

  return useMutation({
    mutationFn: async ({
      patientId,
      patientInfo,
      sourceType,
      lineItems,
      invoiceNumber,
    }: {
      patientId: string;
      patientInfo?: { firstName: string; lastName: string; patientId: string };
      sourceType: string;
      lineItems: LineItem[];
      invoiceNumber: string;
    }) => {
      const subtotal = lineItems.reduce(
        (sum, item) => sum + computeLineItemAmount(item.price, item.qty),
        0
      );
      const totalAmount = computeTotalWithVat(subtotal, settings.vatPercentage, settings.vatEnabled);

      const supabaseInvoicePayload: Record<string, any> = {
        invoice_number: invoiceNumber,
        patient_id: patientId,
        total_amount: totalAmount,
        amount_paid: 0,
        balance: totalAmount,
        status: "Unpaid",
        source_type: sourceType,
      };

      const { data: invoiceData, error: invoiceError } = await (supabase as any)
        .from("invoices")
        .insert(supabaseInvoicePayload)
        .select("id")
        .single();
      if (invoiceError) throw invoiceError;

      const invoiceId = invoiceData.id;

      const itemsPayload = lineItems
        .filter((item) => item.name.trim() && item.price > 0)
        .map((item) => ({
          invoice_id: invoiceId,
          description: item.name,
          category: lineItemCategory(item.code),
          quantity: item.qty,
          unit_price: item.price,
          total: computeLineItemAmount(item.price, item.qty),
        }));

      const { error: itemsError } = await (supabase as any)
        .from("invoice_items")
        .insert(itemsPayload);

      if (itemsError) throw itemsError;

      return invoiceId;
    },
    onSuccess: (invoiceId) => {
      toast.success("Invoice created successfully");
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      logAudit("Generated invoice", "Invoice", invoiceId);
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to create invoice");
    },
  });
}

async function processPaymentSideEffects(
  invoice: InvoiceSummary,
  queryClient: QueryClient
) {
  const sourceType = invoice.sourceType;
  const patientId = invoice.patientId;

  if (sourceType === "Pharmacy") {
    const prescriptionId = (invoice as any).prescriptionId;
    if (prescriptionId) {
      try {
        await (supabase as any)
          .from("prescriptions")
          .update({ status: "Paid" })
          .eq("id", prescriptionId);
      } catch {
        // Prescriptions not in Supabase, skip
      }
    }
    queryClient.invalidateQueries({ queryKey: ["prescriptions"] });
    queryClient.invalidateQueries({ queryKey: ["pharmacy-prescriptions"] });
  }

  if (sourceType === "Inpatient") {
    try {
      const { data: admissions } = await (supabase as any)
        .from("admissions")
        .select("id, bed_id")
        .eq("patient_id", patientId)
        .eq("status", "Admitted")
        .limit(1)
        .single();

      if (admissions) {
        await (supabase as any)
          .from("admissions")
          .update({ status: "Cleared for Discharge" })
          .eq("id", admissions.id);

        if (admissions.bed_id) {
          await (supabase as any)
            .from("beds")
            .update({ status: "Cleaning" })
            .eq("id", admissions.bed_id);
        }
      }
    } catch {
      // Local fallback — not supported
    }

    // Settle laboratory and radiology orders bundled into this inpatient
    // discharge invoice. Only requests attached to this invoice are updated.
    try {
      await (supabase as any)
        .from("lab_requests")
        .update({ payment_status: "Paid" })
        .eq("invoice_id", invoice.id);
    } catch {
      // Local fallback
    }
    try {
      await (supabase as any)
        .from("radiology_requests")
        .update({ payment_status: "Paid" })
        .eq("invoice_id", invoice.id);
    } catch {
      // Local fallback
    }
    queryClient.invalidateQueries({ queryKey: ["admissions"] });
    queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
    queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
    queryClient.invalidateQueries({ queryKey: ["inpatient-diagnostics"] });
    queryClient.invalidateQueries({ queryKey: ["patient-labs"] });
    queryClient.invalidateQueries({ queryKey: ["patient-radiology-requests"] });
  }

  if (sourceType === "Lab" || sourceType === "Lab & Radiology") {
    try {
      await (supabase as any)
        .from("lab_requests")
        .update({ payment_status: "Paid" })
        .eq("invoice_id", invoice.id);
    } catch {
      // Local fallback
    }
    queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
  }

  if (sourceType === "Radiology" || sourceType === "Lab & Radiology") {
    try {
      await (supabase as any)
        .from("radiology_requests")
        .update({ payment_status: "Paid" })
        .eq("invoice_id", invoice.id);
    } catch {
      // Local fallback
    }
    queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
  }
}

export function useUpdateInvoiceStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: async ({ id, amountPaid }) => {
      await queryClient.cancelQueries({ queryKey: ["invoices"] });
      const previousInvoices = queryClient.getQueryData<InvoiceSummary[]>(["invoices"]);

      // Optimistic UI only: the persisted totals are always recomputed from
      // the database row inside mutationFn.
      const currentInvoice = previousInvoices?.find((inv) => inv.id === id);
      if (currentInvoice) {
        const currentPaid = Number(currentInvoice.amountPaid || 0);
        const paymentAmount = Number.isFinite(amountPaid) ? amountPaid : 0;
        const newAmountPaid = roundCurrency(currentPaid + paymentAmount);
        const newBalance = roundCurrency(
          Math.max(0, Number(currentInvoice.balance || 0) - paymentAmount)
        );
        const status =
          newBalance <= 0 ? "Paid" : paymentAmount > 0 ? "PartiallyPaid" : currentInvoice.status;

        queryClient.setQueryData<InvoiceSummary[]>(["invoices"], (old) =>
          old?.map((inv) =>
            inv.id === id
              ? { ...inv, amountPaid: newAmountPaid, balance: newBalance, status }
              : inv
          )
        );
      }

      return { previousInvoices };
    },
    mutationFn: async ({
      id,
      amountPaid,
      paymentMethod,
      bankAccountId,
    }: {
      id: string;
      amountPaid: number;
      paymentMethod: "Cash" | "Card" | "Bank Transfer" | "Insurance Split";
      bankAccountId?: string | null;
    }) => {
      if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
        throw new Error("Payment amount must be greater than zero.");
      }
      const paymentAmount = roundCurrency(amountPaid);
      if (paymentAmount <= 0) {
        throw new Error("Payment amount must be greater than zero.");
      }

      // Never compute the new total from the query cache: onMutate has already
      // applied the payment optimistically, so reading it here double-counts the
      // payment. Read the authoritative row from the database instead.
      const { data: freshInvoice, error: fetchError } = await (supabase as any)
        .from("invoices")
        .select(INVOICE_LIST_COLUMNS)
        .eq("id", id)
        .single();
      if (fetchError || !freshInvoice) {
        throw new Error(fetchError?.message || "Invoice not found");
      }

      const serverInvoice = toCamel(freshInvoice) as InvoiceSummary;
      if (serverInvoice.status === "Paid") {
        throw new Error("This invoice is already paid.");
      }

      const dbPaid = Number(serverInvoice.amountPaid || 0);
      const dbTotal = Number(serverInvoice.totalAmount || 0);
      const dbBalance = Number(serverInvoice.balance ?? Math.max(0, dbTotal - dbPaid));
      const remainingBalance = roundCurrency(
        Math.max(0, Math.min(dbBalance, dbTotal - dbPaid))
      );

      if (paymentAmount > remainingBalance + 0.000001) {
        throw new Error(
          `Payment exceeds the remaining balance of ₦${remainingBalance.toFixed(2)}.`
        );
      }

      const newAmountPaid = roundCurrency(dbPaid + paymentAmount);
      const newBalance = roundCurrency(Math.max(0, dbTotal - newAmountPaid));
      const status =
        newBalance <= 0
          ? "Paid"
          : paymentAmount > 0
            ? "PartiallyPaid"
            : serverInvoice.status;

      const paidAt = status === "Paid" ? new Date().toISOString() : null;

      const updatePayload: Record<string, any> = {
        amount_paid: newAmountPaid,
        balance: newBalance,
        status,
        payment_method: paymentMethod,
      };
      if (paidAt) updatePayload.paid_at = paidAt;

      // Optimistic concurrency guard: if another payment changed this invoice
      // after we read it, update nothing and ask the user to retry.
      const { data: updatedRows, error } = await (supabase as any)
        .from("invoices")
        .update(updatePayload)
        .eq("id", id)
        .eq("amount_paid", dbPaid)
        .eq("balance", dbBalance)
        .select("id");
      if (error) throw error;
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error(
          "This invoice was updated by another payment. Refresh the page and try again."
        );
      }

      const patientName = serverInvoice.patient
        ? `${serverInvoice.patient.firstName} ${serverInvoice.patient.lastName}`
        : undefined;
      await createIncomeFromPayment({
        amount: paymentAmount,
        category: serverInvoice.sourceType,
        bankAccountId: bankAccountId ?? null,
        paymentMethod,
        patientId: serverInvoice.patientId,
        patientName,
        invoiceNumber: serverInvoice.invoiceNumber,
      });

      if (status === "Paid") {
        await processPaymentSideEffects(serverInvoice, queryClient);
      }

      return {
        id,
        amountPaid: newAmountPaid,
        balance: newBalance,
        status,
        paymentMethod,
        paidAt,
        patientId: serverInvoice.patientId,
      };
    },
    onSuccess: (updatedInvoice: { id: string; amountPaid: number; balance: number; status: InvoiceSummary["status"]; paymentMethod: string; paidAt: string | null; patientId?: string }) => {
      queryClient.setQueryData<InvoiceSummary[]>(["invoices"], (old) =>
        old?.map((inv) =>
          inv.id === updatedInvoice.id
            ? {
                ...inv,
                amountPaid: updatedInvoice.amountPaid,
                balance: updatedInvoice.balance,
                status: updatedInvoice.status,
                paymentMethod: updatedInvoice.paymentMethod as any,
                paidAt: updatedInvoice.paidAt ?? inv.paidAt,
              }
            : inv
        )
      );
      if (updatedInvoice.patientId) {
        queryClient.invalidateQueries({ queryKey: ["patient-invoices", updatedInvoice.patientId] });
      }
      toast.success("Invoice payment updated successfully");
    },
    onError: (err: any, _vars, context) => {
      if (context?.previousInvoices) {
        queryClient.setQueryData(["invoices"], context.previousInvoices);
      }
      toast.error(err?.message || "Failed to update invoice payment");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
      queryClient.invalidateQueries({ queryKey: ["revenue"] });
    },
  });
}
