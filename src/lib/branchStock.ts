import { supabase } from "./supabase";

const BRANCH_STOCK_COLUMNS = [
  "id",
  "tenant_id",
  "branch_id",
  "medication_id",
  "inventory_item_id",
  "quantity",
  "reorder_level",
].join(", ");

export interface BranchStockRow {
  id: string;
  tenant_id: string | null;
  branch_id: string;
  medication_id: string | null;
  inventory_item_id: string | null;
  quantity: number;
  reorder_level: number;
}

export interface AggregatedStock {
  quantity: number;
  reorderLevel: number;
}

/** True when the phase 2 migration has not been applied in the target database. */
export function isMissingBranchInventoryError(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (/branch_inventory/i.test(message) && /does not exist|not found|schema cache/i.test(message))
  );
}

async function readBranchStockRows(branchId?: string): Promise<BranchStockRow[] | null> {
  try {
    let query = (supabase as any).from("branch_inventory").select(BRANCH_STOCK_COLUMNS);
    if (branchId) query = query.eq("branch_id", branchId);
    const { data, error } = await query;
    if (error) {
      if (isMissingBranchInventoryError(error)) return null;
      throw error;
    }
    return (data || []) as BranchStockRow[];
  } catch (error) {
    if (isMissingBranchInventoryError(error)) return null;
    throw error;
  }
}

function toMedicationMap(rows: BranchStockRow[]): Map<string, BranchStockRow> {
  const map = new Map<string, BranchStockRow>();
  rows.forEach((row) => {
    if (row.medication_id) map.set(row.medication_id, row);
  });
  return map;
}

function toInventoryItemMap(rows: BranchStockRow[]): Map<string, BranchStockRow> {
  const map = new Map<string, BranchStockRow>();
  rows.forEach((row) => {
    if (row.inventory_item_id) map.set(row.inventory_item_id, row);
  });
  return map;
}

/** Returns null when branch_inventory is unavailable; an empty map means no stock rows exist. */
export async function getBranchMedicationStockMap(branchId: string): Promise<Map<string, BranchStockRow> | null> {
  const rows = await readBranchStockRows(branchId);
  if (!rows) return null;
  return toMedicationMap(rows.filter((row) => !!row.medication_id));
}

export async function getBranchInventoryItemStockMap(branchId: string): Promise<Map<string, BranchStockRow> | null> {
  const rows = await readBranchStockRows(branchId);
  if (!rows) return null;
  return toInventoryItemMap(rows.filter((row) => !!row.inventory_item_id));
}

export async function getAllBranchMedicationStockMap(): Promise<Map<string, AggregatedStock> | null> {
  const rows = await readBranchStockRows();
  if (!rows) return null;
  const map = new Map<string, AggregatedStock>();
  rows.forEach((row) => {
    if (!row.medication_id) return;
    const current = map.get(row.medication_id) || { quantity: 0, reorderLevel: 0 };
    current.quantity += Number(row.quantity || 0);
    current.reorderLevel = Math.max(current.reorderLevel, Number(row.reorder_level || 0));
    map.set(row.medication_id, current);
  });
  return map;
}

export async function getAllBranchMedicationStockRows(): Promise<BranchStockRow[] | null> {
  const rows = await readBranchStockRows();
  if (!rows) return null;
  return rows.filter((row) => !!row.medication_id);
}

export async function getAllBranchInventoryItemStockMap(): Promise<Map<string, AggregatedStock> | null> {
  const rows = await readBranchStockRows();
  if (!rows) return null;
  const map = new Map<string, AggregatedStock>();
  rows.forEach((row) => {
    if (!row.inventory_item_id) return;
    const current = map.get(row.inventory_item_id) || { quantity: 0, reorderLevel: 0 };
    current.quantity += Number(row.quantity || 0);
    current.reorderLevel = Math.max(current.reorderLevel, Number(row.reorder_level || 0));
    map.set(row.inventory_item_id, current);
  });
  return map;
}

async function adjustLegacyMedicationStock(medicationId: string, quantityDelta: number): Promise<void> {
  const { data: med, error: readError } = await (supabase as any)
    .from("medications")
    .select("quantity_in_stock")
    .eq("id", medicationId)
    .single();
  if (readError) throw new Error(readError.message);
  const next = Math.max(Number(med?.quantity_in_stock ?? 0) + quantityDelta, 0);
  const { error } = await (supabase as any)
    .from("medications")
    .update({ quantity_in_stock: next })
    .eq("id", medicationId);
  if (error) throw new Error(error.message);
}

/** Returns true when stock was saved per branch, false when legacy stock was used. */
export async function upsertBranchMedicationStock(
  writeBranchId: string,
  medicationId: string,
  quantity: number,
  reorderLevel?: number
): Promise<boolean> {
  try {
    const { data: existing, error: readError } = await (supabase as any)
      .from("branch_inventory")
      .select("id, reorder_level")
      .eq("branch_id", writeBranchId)
      .eq("medication_id", medicationId)
      .maybeSingle();
    if (readError) {
      if (isMissingBranchInventoryError(readError)) return false;
      throw readError;
    }

    if (existing?.id) {
      const payload: Record<string, number> = { quantity };
      if (reorderLevel !== undefined) payload.reorder_level = reorderLevel;
      const { error } = await (supabase as any)
        .from("branch_inventory")
        .update(payload)
        .eq("id", existing.id);
      if (error) {
        if (isMissingBranchInventoryError(error)) return false;
        throw error;
      }
      return true;
    }

    const { error } = await (supabase as any).from("branch_inventory").insert({
      branch_id: writeBranchId,
      medication_id: medicationId,
      quantity,
      reorder_level: reorderLevel ?? Number(existing?.reorder_level ?? 0),
    });
    if (error) {
      if (isMissingBranchInventoryError(error)) return false;
      throw error;
    }
    return true;
  } catch (error) {
    if (isMissingBranchInventoryError(error)) return false;
    throw error;
  }
}

/** Adjusts stock in the selected branch, falling back to legacy stock before migration. */
export async function adjustBranchMedicationStock(
  medicationId: string,
  quantityDelta: number,
  writeBranchId: string | null,
  branchStockReady: boolean
): Promise<boolean> {
  if (!branchStockReady) {
    await adjustLegacyMedicationStock(medicationId, quantityDelta);
    return false;
  }
  if (!writeBranchId) throw new Error("Select a specific branch before adjusting stock.");

  try {
    const { data: stock, error: readError } = await (supabase as any)
      .from("branch_inventory")
      .select("id, quantity")
      .eq("branch_id", writeBranchId)
      .eq("medication_id", medicationId)
      .maybeSingle();
    if (readError) {
      if (isMissingBranchInventoryError(readError)) {
        await adjustLegacyMedicationStock(medicationId, quantityDelta);
        return false;
      }
      throw readError;
    }

    const next = Math.max(Number(stock?.quantity ?? 0) + quantityDelta, 0);
    if (stock?.id) {
      const { error } = await (supabase as any)
        .from("branch_inventory")
        .update({ quantity: next })
        .eq("id", stock.id);
      if (error) {
        if (isMissingBranchInventoryError(error)) {
          await adjustLegacyMedicationStock(medicationId, quantityDelta);
          return false;
        }
        throw error;
      }
      return true;
    }

    const { error } = await (supabase as any).from("branch_inventory").insert({
      branch_id: writeBranchId,
      medication_id: medicationId,
      quantity: next,
      reorder_level: 0,
    });
    if (error) {
      if (isMissingBranchInventoryError(error)) {
        await adjustLegacyMedicationStock(medicationId, quantityDelta);
        return false;
      }
      throw error;
    }
    return true;
  } catch (error) {
    if (isMissingBranchInventoryError(error)) {
      await adjustLegacyMedicationStock(medicationId, quantityDelta);
      return false;
    }
    throw error;
  }
}
