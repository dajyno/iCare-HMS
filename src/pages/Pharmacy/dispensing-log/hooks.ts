import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { getCurrentTenantId, supabase, toCamel } from "@/src/lib/supabase";
import { ALL_BRANCHES, useBranch } from "@/src/context/BranchContext";
import type {
  DispenseLogResult,
  DispensingLogFilters,
} from "./types";

export function isMissingDispensingLogRpc(error: any): boolean {
  const code = error?.code;
  const message = String(error?.message || "");
  return (
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42P01" ||
    code === "42883" ||
    (/get_dispensing_log/i.test(message) &&
      /does not exist|schema cache|function/i.test(message))
  );
}

const EMPTY_RESULT: DispenseLogResult = {
  rows: [],
  total: 0,
  stats: { unitsDispensed: 0, drugLines: 0, prescriptionsFilled: 0 },
};

/**
 * Convert a local calendar date (YYYY-MM-DD) into an ISO timestamp at the
 * start of that day in the browser's timezone. `endOfDay` returns the start of
 * the following day so callers can use a half-open [from, to) range.
 */
export function localDateToIso(value: string | null | undefined, endOfDay = false): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = endOfDay
    ? new Date(year, month - 1, day + 1, 0, 0, 0, 0)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function useDispensingLog({
  dateFrom,
  dateTo,
  patientSearch = "",
  drugSearch = "",
  page,
  pageSize,
}: DispensingLogFilters) {
  const { branchSystemReady, currentBranchId } = useBranch();
  const scopedBranchId =
    branchSystemReady && currentBranchId && currentBranchId !== ALL_BRANCHES
      ? currentBranchId
      : null;

  return useQuery({
    queryKey: [
      "dispensing-log",
      getCurrentTenantId() ?? "no-tenant",
      scopedBranchId ?? "all",
      dateFrom ?? "",
      dateTo ?? "",
      patientSearch.trim(),
      drugSearch.trim(),
      page,
      pageSize,
    ],
    placeholderData: keepPreviousData,
    retry: (failureCount, error) =>
      !isMissingDispensingLogRpc(error) && failureCount < 2,
    queryFn: async (): Promise<DispenseLogResult> => {
      const tenantId = getCurrentTenantId();
      if (!tenantId) return EMPTY_RESULT;

      const { data, error } = await (supabase as any).rpc("get_dispensing_log", {
        p_tenant_id: tenantId,
        p_branch_id: scopedBranchId,
        p_date_from: localDateToIso(dateFrom),
        p_date_to: localDateToIso(dateTo, true),
        p_patient_search: patientSearch.trim() || null,
        p_drug_search: drugSearch.trim() || null,
        p_page: page,
        p_page_size: pageSize,
      });
      if (error) throw error;

      const camel = (toCamel(data) ?? {}) as Partial<DispenseLogResult>;
      return {
        rows: Array.isArray(camel.rows) ? camel.rows : [],
        total: Number(camel.total ?? 0),
        stats: {
          unitsDispensed: Number(camel.stats?.unitsDispensed ?? 0),
          drugLines: Number(camel.stats?.drugLines ?? 0),
          prescriptionsFilled: Number(camel.stats?.prescriptionsFilled ?? 0),
        },
      };
    },
  });
}
