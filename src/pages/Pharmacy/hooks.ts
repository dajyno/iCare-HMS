import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { getCurrentTenantId, supabase, toCamel } from "@/src/lib/supabase";
import { useBranch, ALL_BRANCHES, useBranchWriteGuard } from "@/src/context/BranchContext";
import {
  getAllBranchMedicationStockMap,
  getBranchMedicationStockMap,
  upsertBranchMedicationStock,
} from "@/src/lib/branchStock";
import { logAudit } from "@/src/lib/auditLogger";
import { toast } from "sonner";
import type {
  PharmacyPrescription,
  PharmacyInventoryItem,
  AnalyticsData,
  OrderStatus,
  StockStatus,
} from "./types";

const PRESCRIPTION_QUEUE_COLUMNS = [
  "id",
  "patient_id",
  "doctor_id",
  "status",
  "date",
  "admission_id",
  "patient:patients(id, patient_id, first_name, last_name, date_of_birth)",
].join(", ");

const PRESCRIPTION_ITEM_COLUMNS = [
  "id",
  "prescription_id",
  "medication_id",
  "dosage",
  "frequency",
  "duration",
  "instructions",
  "quantity",
].join(", ");

const MEDICATION_LOOKUP_COLUMNS = [
  "id",
  "name",
  "strength",
  "dosage_form",
  "unit_of_measurement",
  "unit_price",
].join(", ");

const INVENTORY_COLUMNS = [
  "id",
  "name",
  "strength",
  "generic_name",
  "category",
  "dosage_form",
  "unit_of_measurement",
  "quantity_in_stock",
  "reorder_level",
  "unit_price",
].join(", ");

const PHARMACY_INVOICE_COLUMNS = [
  "id",
  "invoice_number",
  "status",
  "source_type",
  "prescription_id",
  "total_amount",
  "amount_paid",
  "balance",
  "created_at",
  "patient:patients(id, patient_id, first_name, last_name)",
].join(", ");

function getOrderStatus(dbStatus: string): OrderStatus {
  if (dbStatus === "Dispensed") return "All Completed";
  if (dbStatus === "PartiallyDispensed") return "Partially Completed";
  if (dbStatus === "Unpaid") return "Unpaid";
  if (dbStatus === "Paid") return "Paid";
  return "New Orders";
}

function makeSku(med: any): string {
  const prefix = (med.name ?? "GEN").replace(/\s+/g, "").slice(0, 4).toUpperCase();
  const suffix = (med.id ?? "0000").replace(/-/g, "").slice(0, 6).toUpperCase();
  return `LKDJC${prefix}${suffix}`;
}

function isMissingDispenseLogError(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (/dispense_items|dispenses|dispense_prescription|get_dispensing_log/i.test(message) &&
      /does not exist|schema cache|function/i.test(message))
  );
}

function isMissingAdmissionColumnError(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "PGRST204" ||
    code === "42703" ||
    (/admission_id/i.test(message) && /column|schema cache|could not find/i.test(message))
  );
}

function toPharmacyPrescription(
  row: any,
  dispensedByItem: Record<string, number> = {}
): PharmacyPrescription {
  const p = row.patient ?? {};
  const inv = row.invoice ?? {};
  const itemRows = row.items ?? [];
  const isInpatient = !!(row.admissionId ?? row.admission_id);
  // Inpatient orders are administered through the MAR and billed only on the
  // discharge invoice, so they are never "Paid" at the prescription stage.
  const orderStatus: OrderStatus = isInpatient
    ? "Billed at Discharge"
    : getOrderStatus(row.status);
  const hasLoggedDispensing = itemRows.some(
    (item: any) => Number(dispensedByItem[item.id] ?? 0) > 0
  );
  return {
    id: row.id,
    patientId: p.id ?? row.patientId ?? row.patient_id,
    patientCode: p.patientId ?? p.patient_id ?? "N/A",
    patientName: `${p.firstName ?? p.first_name ?? ""} ${p.lastName ?? p.last_name ?? ""}`.trim(),
    patientDob: p.dateOfBirth ?? p.date_of_birth ?? "",
    prescriptionDate: row.date ?? "",
    prescribedBy: (row.doctorName) ? `Dr. ${row.doctorName}` : `Doctor #${(row.doctorId ?? row.doctor_id ?? "?").slice(0, 6)}`,
    orderStatus,
    invoiceId: inv.id ?? undefined,
    invoiceNumber: inv.invoiceNumber ?? inv.invoice_number ?? undefined,
    admissionId: isInpatient ? (row.admissionId ?? row.admission_id) : undefined,
    items: itemRows.map((item: any) => {
      const med = item.medication ?? {};
      const qtyPrescribed = Number(item.qtyPrescribed ?? item.quantity ?? 1);
      const cumulative = Math.max(0, Number(dispensedByItem[item.id] ?? 0));
      const qtyDispensed = isInpatient
        ? cumulative
        : Math.min(qtyPrescribed, cumulative);
      const qtyRemaining = isInpatient
        ? 0
        : orderStatus === "All Completed" && !hasLoggedDispensing
          ? 0
          : Math.max(qtyPrescribed - qtyDispensed, 0);
      return {
        id: item.id,
        medicationId: med.id ?? item.medicationId ?? item.medication_id ?? "",
        sku: med.sku ?? makeSku(med),
        itemName: med.name ?? "Unknown",
        strength: med.strength ?? "",
        packageType: med.dosageForm ?? med.dosage_form ?? "Tablet",
        unitOfMeasurement: med.unitOfMeasurement ?? med.unit_of_measurement ?? "tablets",
        dosage: item.dosage,
        frequency: item.frequency,
        duration: item.duration,
        route: item.route ?? item.instructions ?? "Oral",
        qtyPrescribed,
        qtyDispensed,
        qtyRemaining,
        unitPrice: med.unitPrice ?? med.unit_price ?? 0,
      };
    }),
  };
}

export function usePrescriptionQueue({
  page = 1,
  pageSize = 14,
  search = "",
}: {
  page?: number;
  pageSize?: number;
  search?: string;
} = {}) {
  return useQuery({
    queryKey: ["pharmacy-prescriptions", page, pageSize, search],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const searchTerm = search.trim().replace(/[,()]/g, " ").replace(/\s+/g, " ");

      let patientIds: string[] | undefined;
      if (searchTerm) {
        const tokens = searchTerm.split(" ").filter(Boolean);
        let patientQuery = supabase.from("patients").select("id");
        for (const token of tokens) {
          patientQuery = patientQuery.or(`first_name.ilike.%${token}%,last_name.ilike.%${token}%,patient_id.ilike.%${token}%`);
        }
        const { data: patientMatches, error: patientError } = await patientQuery.limit(200);
        if (patientError) throw patientError;
        patientIds = (patientMatches || []).map((patient: any) => patient.id).filter(Boolean);
        if (patientIds.length === 0) return { prescriptions: [], total: 0 };
      }

      const buildQuery = (columns: string) => {
        let next = supabase
          .from("prescriptions")
          .select(columns, { count: "exact" });
        if (patientIds) {
          next = next.in("patient_id", patientIds);
        }
        return next.order("date", { ascending: false }).range(from, to);
      };

      let { data, error, count } = await buildQuery(PRESCRIPTION_QUEUE_COLUMNS);
      if (error && isMissingAdmissionColumnError(error)) {
        const legacyColumns = PRESCRIPTION_QUEUE_COLUMNS.replace("admission_id, ", "");
        ({ data, error, count } = await buildQuery(legacyColumns));
      }
      if (error) throw error;
      if (!data || !Array.isArray(data)) return { prescriptions: [], total: count || 0 };
      const rows = data as any[];

      const rxIds = rows.map((r: any) => r.id);
      if (rxIds.length === 0) return { prescriptions: [], total: count || 0 };

      const { data: allItems, error: itemsErr } = await supabase
        .from("prescription_items")
        .select(PRESCRIPTION_ITEM_COLUMNS)
        .in("prescription_id", rxIds);
      if (itemsErr) throw itemsErr;

      const itemsByRxId: Record<string, any[]> = {};
      for (const item of (allItems as any[] ?? [])) {
        const pid = item.prescription_id;
        if (!itemsByRxId[pid]) itemsByRxId[pid] = [];
        itemsByRxId[pid].push(item);
      }

      // Cumulative dispensed quantities per prescription line. Older
      // databases without the dispensing-log migration still load normally.
      const dispensedByItem: Record<string, number> = {};
      const { data: dispensedRows, error: dispensedErr } = await (supabase as any)
        .from("dispense_items")
        .select("prescription_item_id, quantity")
        .in("prescription_id", rxIds);
      if (dispensedErr) {
        if (!isMissingDispenseLogError(dispensedErr)) throw dispensedErr;
      } else {
        for (const row of (dispensedRows ?? []) as any[]) {
          if (!row.prescription_item_id) continue;
          dispensedByItem[row.prescription_item_id] =
            (dispensedByItem[row.prescription_item_id] ?? 0) + Number(row.quantity ?? 0);
        }
      }

      const medIds = new Set<string>();
      for (const item of (allItems as any[] ?? [])) {
        if (item.medication_id) medIds.add(item.medication_id);
      }
      const medMap: Record<string, any> = {};
      if (medIds.size > 0) {
        const { data: meds } = await supabase
          .from("medications")
          .select(MEDICATION_LOOKUP_COLUMNS)
          .in("id", [...medIds]);
        if (meds) {
          for (const m of meds as any[]) medMap[m.id] = m;
        }
      }
      const { data: invoices } = await supabase
        .from("invoices")
        .select("id, invoice_number, status, prescription_id")
        .in("prescription_id", rxIds);
      const invoiceByRxId: Record<string, any> = {};
      for (const inv of (invoices as any[] ?? [])) {
        if (inv.prescription_id) invoiceByRxId[inv.prescription_id] = inv;
      }

      const enriched = rows.map((rx: any) => ({
        ...rx,
        invoice: invoiceByRxId[rx.id] ?? null,
        items: (itemsByRxId[rx.id] ?? []).map((item: any) => ({
          ...item,
          medication: medMap[item.medication_id] ?? null,
        })),
      }));

      const camel = toCamel(enriched) as any[];
      const result = (camel ?? []).map((row) => toPharmacyPrescription(row, dispensedByItem)) as PharmacyPrescription[];
      return { prescriptions: result, total: count || 0 };
    },
  });
}

function useBranchStockContext() {
  const { currentBranchId, canWrite, branchSystemReady } = useBranch();
  const assertBranchWritable = useBranchWriteGuard();
  const isAll = currentBranchId === ALL_BRANCHES;
  const scopedBranchId = isAll ? null : currentBranchId;
  const writeBranchId = isAll ? null : currentBranchId;
  return {
    branchStockReady: branchSystemReady,
    isAll,
    scopedBranchId,
    writeBranchId,
    canWrite,
    assertBranchWritable,
  };
}

export function usePharmacyInventory({
  page = 1,
  pageSize = 15,
  search = "",
  outOfStockOnly = false,
}: {
  page?: number;
  pageSize?: number;
  search?: string;
  outOfStockOnly?: boolean;
} = {}) {
  const { branchStockReady, isAll, scopedBranchId } = useBranchStockContext();
  return useQuery({
    queryKey: ["pharmacy-inventory", page, pageSize, search, outOfStockOnly, scopedBranchId ?? "all"],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const from = (page - 1) * pageSize;
      const searchTerm = search.trim().replace(/[,()]/g, " ").replace(/\s+/g, " ");

      let query = supabase
        .from("medications")
        .select(INVENTORY_COLUMNS, { count: "exact" });

      if (searchTerm) {
        query = query.or(`name.ilike.%${searchTerm}%,generic_name.ilike.%${searchTerm}%,category.ilike.%${searchTerm}%,dosage_form.ilike.%${searchTerm}%`);
      }
      query = query.order("name", { ascending: true });
      if (!outOfStockOnly) query = query.range(from, from + pageSize - 1);

      const { data, error, count } = await query;
      if (error) throw error;
      const camel = toCamel(data) as any[];

      let stockMap: Map<string, any> | null = null;
      if (branchStockReady) {
        stockMap = scopedBranchId
          ? await getBranchMedicationStockMap(scopedBranchId)
          : await getAllBranchMedicationStockMap();
      }
      const stockAvailable = stockMap !== null;

      let items = (camel ?? []).map((med: any): PharmacyInventoryItem => {
        const stock = stockAvailable ? stockMap!.get(med.id) : undefined;
        const remaining = stockAvailable
          ? Number(stock?.quantity ?? 0)
          : Number(med.quantityInStock ?? med.quantity_in_stock ?? 0);
        const reorder = stockAvailable
          ? Number(stock?.reorderLevel ?? stock?.reorder_level ?? 0)
          : Number(med.reorderLevel ?? med.reorder_level ?? 10);
        let status: StockStatus = "In Stock";
        if (remaining <= 0) status = "Out of Stock";
        else if (remaining <= reorder) status = "Low Stock";
        return {
          id: med.id,
          sku: makeSku(med),
          itemName: med.name ?? "Unknown",
          strength: med.strength ?? "",
          genericName: med.genericName ?? med.generic_name ?? "",
          category: med.category ?? "",
          packageType: med.dosageForm ?? med.dosage_form ?? "Bottle",
          unitOfMeasurement: med.unitOfMeasurement ?? med.unit_of_measurement ?? "tablets",
          unitsRemaining: remaining,
          reorderLevel: reorder,
          unitPrice: med.unitPrice ?? med.unit_price ?? 0,
          status,
        };
      });
      if (outOfStockOnly) items = items.filter((item) => item.unitsRemaining <= 0);
      const total = outOfStockOnly ? items.length : count || 0;
      return { items: items.slice(from, from + pageSize), total };
    },
  });
}

export function useDispense() {
  const queryClient = useQueryClient();
  const { branchStockReady, writeBranchId, assertBranchWritable } = useBranchStockContext();
  return useMutation({
    mutationFn: async (prescription: PharmacyPrescription) => {
      assertBranchWritable();
      if (prescription.orderStatus !== "Paid" && prescription.orderStatus !== "Partially Completed") {
        throw new Error("Prescription must be marked as Paid before dispensing");
      }
      if (branchStockReady && !writeBranchId) {
        throw new Error("Select a specific branch before dispensing.");
      }

      const dispensedItems = prescription.items.filter((i) => i.qtyDispensed > 0);
      if (dispensedItems.length === 0) throw new Error("No items selected for dispensing");
      for (const item of dispensedItems) {
        if (!item.id) throw new Error("Prescription item reference is missing");
        if (item.qtyDispensed > item.qtyRemaining) {
          throw new Error(`Cannot dispense more than the remaining quantity for ${item.itemName}`);
        }
      }

      const tenantId = getCurrentTenantId();
      if (!tenantId) throw new Error("No active hospital context. Please sign in again.");

      const { data, error } = await (supabase as any).rpc("dispense_prescription", {
        p_tenant_id: tenantId,
        p_prescription_id: prescription.id,
        p_branch_id: branchStockReady ? writeBranchId : null,
        p_items: dispensedItems.map((item) => ({
          prescription_item_id: item.id,
          quantity: item.qtyDispensed,
        })),
      });

      if (error) {
        if (isMissingDispenseLogError(error)) {
          throw new Error(
            "The Dispensing Log database migration has not been applied yet. Run supabase/migrations/20261224000001_dispensing_log.sql and try again."
          );
        }
        throw new Error(error.message || "Failed to dispense prescription");
      }

      const result = toCamel(data) ?? {};
      return {
        prescriptionId: prescription.id,
        dispenseId: result.dispenseId as string | undefined,
        status: (result.status as string | undefined) ?? "Dispensed",
      };
    },
    onSuccess: (data, prescription) => {
      toast.success(
        data.status === "PartiallyDispensed"
          ? "Selected items dispensed. Remaining items can be dispensed later."
          : "Prescription dispensed successfully"
      );
      queryClient.invalidateQueries({ queryKey: ["pharmacy-prescriptions"] });
      queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["dispensing-log"] });
      logAudit("Dispensed prescription", "Prescription", prescription.id);
    },
  });
}

export function useAddInventoryItem() {
  const queryClient = useQueryClient();
  const { branchStockReady, writeBranchId, assertBranchWritable } = useBranchStockContext();
  return useMutation({
    mutationFn: async (item: {
      name: string;
      sku: string;
      strength?: string;
      genericName?: string;
      category?: string;
      packageType: string;
      unitOfMeasurement: string;
      unitPrice: number;
      initialStock: number;
      reorderLevel: number;
    }) => {
      assertBranchWritable();
      const catalogPayload: Record<string, any> = {
        name: item.name,
        strength: item.strength || null,
        generic_name: item.genericName || null,
        category: item.category || null,
        dosage_form: item.packageType,
        unit_of_measurement: item.unitOfMeasurement,
        unit_price: item.unitPrice,
        status: "available",
      };
      if (!branchStockReady) {
        catalogPayload.quantity_in_stock = item.initialStock;
        catalogPayload.reorder_level = item.reorderLevel;
      }
      const { data: inserted, error } = await (supabase as any).from("medications").insert(catalogPayload).select("id").single();
      if (error) throw new Error(error.message || "Failed to add item");
      if (branchStockReady && inserted?.id) {
        if (!writeBranchId) throw new Error("Select a specific branch before adding stock.");
        const saved = await upsertBranchMedicationStock(writeBranchId, inserted.id, item.initialStock, item.reorderLevel);
        if (!saved) {
          const { error: legacyError } = await (supabase as any)
            .from("medications")
            .update({ quantity_in_stock: item.initialStock, reorder_level: item.reorderLevel })
            .eq("id", inserted.id);
          if (legacyError) throw new Error(legacyError.message || "Item added but stock could not be saved");
        }
      }
    },
    onSuccess: () => {
      toast.success("Inventory item added successfully");
      queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
    },
  });
}

export function useDeleteInventoryItem() {
  const queryClient = useQueryClient();
  const { assertBranchWritable } = useBranchStockContext();
  return useMutation({
    mutationFn: async (id: string) => {
      assertBranchWritable();
      const { error } = await (supabase as any)
        .from("medications")
        .delete()
        .eq("id", id);
      if (error) throw new Error(error.message || "Failed to delete item");
    },
    onSuccess: () => {
      toast.success("Inventory item deleted successfully");
      queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
    },
  });
}

export function useBulkAddInventory() {
  const queryClient = useQueryClient();
  const { branchStockReady, writeBranchId, assertBranchWritable } = useBranchStockContext();
  return useMutation({
    mutationFn: async (items: Array<{
      name: string;
      strength?: string;
      generic_name?: string;
      category?: string;
      dosage_form: string;
      unit_of_measurement?: string;
      unit_price: number;
      quantity_in_stock: number;
      reorder_level: number;
    }>) => {
      assertBranchWritable();
      if (branchStockReady && !writeBranchId) throw new Error("Select a specific branch before adding stock.");
      let count = 0;
      for (const item of items) {
        const catalogPayload: Record<string, any> = {
          name: item.name,
          strength: item.strength || null,
          generic_name: item.generic_name || null,
          category: item.category || null,
          dosage_form: item.dosage_form,
          unit_of_measurement: item.unit_of_measurement || null,
          unit_price: item.unit_price,
          status: "available",
        };
        if (!branchStockReady) {
          catalogPayload.quantity_in_stock = item.quantity_in_stock;
          catalogPayload.reorder_level = item.reorder_level;
        }
        const { data: inserted, error } = await (supabase as any).from("medications").insert(catalogPayload).select("id").single();
        if (error) throw new Error(error.message || "Failed to bulk add items");
        if (branchStockReady && inserted?.id) {
          const saved = await upsertBranchMedicationStock(writeBranchId, inserted.id, item.quantity_in_stock, item.reorder_level);
          if (!saved) {
            const { error: legacyError } = await (supabase as any)
              .from("medications")
              .update({ quantity_in_stock: item.quantity_in_stock, reorder_level: item.reorder_level })
              .eq("id", inserted.id);
            if (legacyError) throw new Error(legacyError.message || "Item added but stock could not be saved");
          }
        }
        count += 1;
      }
      return count;
    },
    onSuccess: (_data) => {
      toast.success(`${_data} inventory items added successfully`);
      queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
    },
  });
}

export function usePharmacyInvoices() {
  return useQuery({
    queryKey: ["pharmacy-invoices"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select(PHARMACY_INVOICE_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return toCamel(data) as any[];
    },
  });
}

export function useAnalyticsData(): AnalyticsData {
  return {
    totalRevenue: 284750.00,
    totalPrescriptions: 1248,
    avgOrderValue: 228.17,
    revenueByMonth: [
      { month: "Jan", revenue: 18500, prescriptions: 89 },
      { month: "Feb", revenue: 22300, prescriptions: 102 },
      { month: "Mar", revenue: 19800, prescriptions: 95 },
      { month: "Apr", revenue: 26100, prescriptions: 118 },
      { month: "May", revenue: 24200, prescriptions: 111 },
      { month: "Jun", revenue: 28900, prescriptions: 134 },
      { month: "Jul", revenue: 32100, prescriptions: 147 },
      { month: "Aug", revenue: 27500, prescriptions: 128 },
      { month: "Sep", revenue: 29400, prescriptions: 136 },
      { month: "Oct", revenue: 31200, prescriptions: 142 },
      { month: "Nov", revenue: 28450, prescriptions: 130 },
      { month: "Dec", revenue: 34100, prescriptions: 156 },
    ],
    topDrugs: [
      { name: "Paracetamol 500mg", count: 312, revenue: 15600 },
      { name: "Amoxicillin 250mg", count: 245, revenue: 29400 },
      { name: "Salbutamol Inhaler", count: 187, revenue: 42075 },
      { name: "Metformin 500mg", count: 156, revenue: 3900 },
      { name: "Amlodipine 5mg", count: 134, revenue: 6700 },
    ],
  };
}
