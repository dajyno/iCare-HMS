import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import { generateInvoiceNumber } from "@/src/lib/invoiceNumber";
import { computeTotalWithVat } from "../Billing/billingTypes";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { useBranch, ALL_BRANCHES } from "@/src/context/BranchContext";
import { adjustBranchMedicationStock } from "@/src/lib/branchStock";
import { toast } from "sonner";
import {
  isUuid,
  isMissingInpatientIntegrationError,
  computeDaysAdmitted,
  loadInpatientMedicationCharges,
  dispenseInpatientDose,
  attachInpatientDispensesToInvoice,
} from "./inpatientPharmacy";
import {
  attachInpatientDiagnosticsToInvoice,
  loadInpatientDiagnosticCharges,
} from "@/src/lib/inpatientDiagnostics";
import type {
  InpatientMasterState,
  ActiveAdmission,
  VitalsRecord,
  MedicationSchedule,
  FluidEntry,
  WardConfig,
  BedUnit,
} from "./inpatientTypes";

export const INITIAL_STATE: InpatientMasterState = {
  activeAdmissions: [],
  wardConfiguration: [],
};

const PERSIST_KEY = "icare-inpatient-state";

function loadPersistedState(): InpatientMasterState {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (raw) {
      return JSON.parse(raw) as InpatientMasterState;
    }
  } catch {
    /* corrupted data – ignore */
  }
  return INITIAL_STATE;
}

const FALLBACK_DOCTOR_ID = "00000000-0000-0000-0000-000000000000";

function prescriptionItemFields(med: MedicationSchedule) {
  return {
    medication_id: med.drugId,
    dosage: `${med.quantity} dose${med.quantity === 1 ? "" : "s"}`,
    frequency: med.frequency,
    duration: "During admission",
    instructions: "Inpatient MAR",
    quantity: med.quantity,
  };
}

/**
 * Creates or updates the linked pharmacy prescription item for an inpatient
 * MAR schedule. Returns null when the integration migration is unavailable or
 * the sync fails, so the MAR can continue working gracefully.
 */
async function syncInpatientPrescriptionItem(
  admissionId: string,
  patientId: string,
  scheduleId: string,
  med: MedicationSchedule,
  existingItemId?: string
): Promise<string | null> {
  if (
    !isUuid(admissionId) ||
    !isUuid(patientId) ||
    !isUuid(scheduleId) ||
    !isUuid(med.drugId)
  ) {
    return null;
  }

  const s = supabase as any;
  try {
    let prescriptionId: string | null = null;
    const { data: existingRx, error: findRxError } = await s
      .from("prescriptions")
      .select("id")
      .eq("admission_id", admissionId)
      .maybeSingle();
    if (findRxError) {
      if (isMissingInpatientIntegrationError(findRxError)) return null;
      console.warn("[meds] Failed to find linked inpatient prescription:", findRxError);
      return null;
    }
    prescriptionId = existingRx?.id ?? null;

    if (!prescriptionId) {
      let doctorId: string = FALLBACK_DOCTOR_ID;
      try {
        const { data } = await supabase.auth.getUser();
        if (data?.user?.id) doctorId = data.user.id;
      } catch {
        /* use fallback */
      }
      const { data: insertedRx, error: insertRxError } = await s
        .from("prescriptions")
        .insert({
          patient_id: patientId,
          doctor_id: doctorId,
          // Inpatient orders are not paid upfront; billing happens on the
          // discharge invoice. Keep the order pending until then.
          status: "Pending",
          admission_id: admissionId,
        })
        .select("id")
        .single();
      if (insertRxError || !insertedRx?.id) {
        if (insertRxError && isMissingInpatientIntegrationError(insertRxError)) {
          return null;
        }
        // Another concurrent sync may have created the admission prescription
        // first (unique admission_id index); reuse it when present.
        const { data: retryRx } = await s
          .from("prescriptions")
          .select("id")
          .eq("admission_id", admissionId)
          .maybeSingle();
        if (!retryRx?.id) {
          if (insertRxError) {
            console.warn("[meds] Failed to create linked inpatient prescription:", insertRxError);
          }
          return null;
        }
        prescriptionId = retryRx.id;
      } else {
        prescriptionId = insertedRx.id;
      }
    }

    let itemId = existingItemId ?? null;
    if (!itemId) {
      const { data: linkedItem, error: linkedItemError } = await s
        .from("prescription_items")
        .select("id")
        .eq("inpatient_schedule_id", scheduleId)
        .maybeSingle();
      if (linkedItemError) {
        if (isMissingInpatientIntegrationError(linkedItemError)) return null;
        console.warn("[meds] Failed to look up linked prescription item:", linkedItemError);
      } else if (linkedItem?.id) {
        itemId = linkedItem.id;
      }
    }

    if (itemId) {
      const { error: updateItemError } = await s
        .from("prescription_items")
        .update(prescriptionItemFields(med))
        .eq("id", itemId);
      if (updateItemError) {
        console.warn("[meds] Failed to update linked prescription item:", updateItemError);
      }
    } else {
      const { data: insertedItem, error: insertItemError } = await s
        .from("prescription_items")
        .insert({
          prescription_id: prescriptionId,
          ...prescriptionItemFields(med),
          inpatient_schedule_id: scheduleId,
        })
        .select("id")
        .single();
      if (insertItemError || !insertedItem?.id) {
        if (insertItemError && !isMissingInpatientIntegrationError(insertItemError)) {
          console.warn("[meds] Failed to create linked prescription item:", insertItemError);
        }
        return null;
      }
      itemId = insertedItem.id;
    }

    const { error: linkError } = await s
      .from("inpatient_medication_schedules")
      .update({ prescription_item_id: itemId })
      .eq("id", scheduleId);
    if (linkError && !isMissingInpatientIntegrationError(linkError)) {
      console.warn("[meds] Failed to link schedule to prescription item:", linkError);
    }
    return itemId;
  } catch (err) {
    if (!isMissingInpatientIntegrationError(err)) {
      console.warn("[meds] Prescription sync exception:", err);
    }
    return null;
  }
}

async function getDefaultDepartmentId(): Promise<string | null> {
  try {
    const { data } = await supabase.from("departments").select("id").limit(1).maybeSingle();
    if (data?.id) return data.id;
    const { data: newDept } = await supabase
      .from("departments")
      .insert({ name: "General", description: "General Department" })
      .select("id")
      .single();
    return newDept?.id ?? null;
  } catch {
    return null;
  }
}

export function useInpatientState() {
  const { settings } = useGlobalSettings();
  const queryClient = useQueryClient();
  const { currentBranchId, branchSystemReady } = useBranch();
  const [state, setState] = useState<InpatientMasterState>(loadPersistedState);
  const [loading, setLoading] = useState(true);
  const [loadingWards, setLoadingWards] = useState(true);
  const [loadingAdmissions, setLoadingAdmissions] = useState(true);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [admissionTotalCount, setAdmissionTotalCount] = useState(0);
  const [searchQuery, setSearchQueryState] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const hasLoadedOnceRef = useRef(false);
  const realtimeRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const invoiceGenerationRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const setSearchQuery = useCallback((value: string) => {
    setSearchQueryState(value);
    setPage(1);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PERSIST_KEY, JSON.stringify(state));
    } catch {
      /* quota exceeded – ignore */
    }
  }, [state]);

  useEffect(() => {
    let cancelled = false;

    async function fetchWards(): Promise<any[] | null> {
      try {
        let { data, error } = await supabase
          .from("wards")
          .select("*, department:departments(name), beds(*)")
          .order("name", { ascending: true });
        if (error) {
          console.warn("[wards] Join query failed, trying without department join:", error);
          const fallback = await supabase
            .from("wards")
            .select("*, beds(*)")
            .order("name", { ascending: true });
          if (fallback.error) {
            console.warn("[wards] Fallback also failed:", fallback.error);
            return null;
          }
          data = fallback.data;
        }
        if (cancelled) return null;
        console.log(`[wards] Fetched ${data?.length ?? 0} wards from Supabase`, data);
        return (data || []).map((w: any) => ({
          wardId: w.id,
          name: w.name,
          department: w.department?.name ?? w.type ?? "General",
          totalBeds: w.beds?.length ?? 0,
          beds: (w.beds || []).map((b: any) => ({
            bedCode: b.bed_number,
            status: (b.status === "Occupied"
              ? "Occupied"
              : b.status === "Cleaning" || b.status === "Maintenance"
              ? "Maintenance/Sanitizing"
              : "Available") as BedUnit["status"],
            price: b.price ?? 2500,
          })),
        }));
      } catch (err) {
        console.warn("[wards] Fetch exception:", err);
        return null;
      }
    }

    async function fetchAdmissions(fetchPage?: number, fetchPageSize?: number, search?: string): Promise<{ data: any[] | null; count: number } | null> {
      try {
        const from = fetchPage && fetchPageSize ? (fetchPage - 1) * fetchPageSize : 0;
        const to = fetchPageSize ? from + fetchPageSize - 1 : 0;
        const hasPagination = !!fetchPageSize;
        const safeSearch = (search || "").replace(/[,()]/g, " ").replace(/\s+/g, " ").trim();

        let matchedPatientIds: string[] = [];
        let matchedWardIds: string[] = [];
        let matchedBedIds: string[] = [];
        let hasSearchFilter = false;

        if (safeSearch) {
          hasSearchFilter = true;
          const patientTokens = safeSearch.split(" ").filter(Boolean);
          let patientQuery = (supabase as any)
            .from("patients")
            .select("id");
          for (const token of patientTokens) {
            patientQuery = patientQuery.or(`first_name.ilike.%${token}%,last_name.ilike.%${token}%,patient_id.ilike.%${token}%`);
          }
          const [patientRes, wardRes, bedRes] = await Promise.all([
            patientQuery.limit(200),
            (supabase as any)
              .from("wards")
              .select("id")
              .ilike("name", `%${safeSearch}%`)
              .limit(100),
            (supabase as any)
              .from("beds")
              .select("id")
              .ilike("bed_number", `%${safeSearch}%`)
              .limit(200),
          ]);
          if (cancelled) return null;
          matchedPatientIds = (patientRes.data || []).map((r: any) => r.id).filter(Boolean);
          matchedWardIds = (wardRes.data || []).map((r: any) => r.id).filter(Boolean);
          matchedBedIds = (bedRes.data || []).map((r: any) => r.id).filter(Boolean);
          if (matchedPatientIds.length === 0 && matchedWardIds.length === 0 && matchedBedIds.length === 0) {
            return { data: [], count: 0 };
          }
        }

        const applySearchOr = (q: any) => {
          if (!hasSearchFilter) return q;
          const clauses: string[] = [];
          if (matchedPatientIds.length > 0) clauses.push(`patient_id.in.(${matchedPatientIds.join(",")})`);
          if (matchedWardIds.length > 0) clauses.push(`ward_id.in.(${matchedWardIds.join(",")})`);
          if (matchedBedIds.length > 0) clauses.push(`bed_id.in.(${matchedBedIds.join(",")})`);
          return q.or(clauses.join(","));
        };

        const countPromise = applySearchOr(
          (supabase as any)
            .from("admissions")
            .select("id", { count: "exact", head: true })
            .in("status", ["Admitted", "Discharged"])
        );

        const BASE_SELECT = "*, patient:patients(patient_id, id, first_name, last_name, date_of_birth, allergies), ward:wards(name), bed:beds(bed_number), discharge:discharges!left(discharge_date)";
        const DOCTOR_SELECT = "*, admitting_doctor:admitting_doctor_id(full_name)," + BASE_SELECT.slice(1);

        function queryAdmissions(selectCols: string) {
          let q = applySearchOr(
            (supabase as any)
              .from("admissions")
              .select(selectCols)
              .in("status", ["Admitted", "Discharged"])
          ).order("admission_date", { ascending: false });
          if (hasPagination) q = q.range(from, to);
          return q;
        }

        let [{ count }, rawResult] = await Promise.all([
          countPromise,
          queryAdmissions(DOCTOR_SELECT),
        ]);
        if (cancelled) return null;

        if (rawResult.error) {
          // FK join likely doesn't exist; retry without it
          console.warn("[admissions] FK join failed, retrying without:", rawResult.error);
          rawResult = await queryAdmissions(BASE_SELECT);
          if (cancelled || rawResult.error) return null;
        }

        const { data, error } = rawResult;
        if (error) {
          console.warn("[admissions] Supabase query error:", error);
          return null;
        }
        console.log(`[admissions] Fetched ${data?.length ?? 0} rows (total: ${count})`, data);
        if (!data || data.length === 0) {
          return { data: [], count: count ?? 0 };
        }

        // Batch-resolve doctor names (only for IDs not resolved by FK join)
        const unresolvedIds = data
          .filter((a: any) => a.admitting_doctor_id && !a.admitting_doctor?.full_name)
          .map((a: any) => a.admitting_doctor_id);
        const doctorMap = new Map<string, string>();
        if (unresolvedIds.length > 0) {
          const uniqueIds = [...new Set(unresolvedIds)];
          const { data: users } = await (supabase as any)
            .from("users")
            .select("id, full_name")
            .in("id", uniqueIds);
          if (users) {
            for (const u of users) {
              if (u.full_name) doctorMap.set(u.id, u.full_name);
            }
          }
          // Fallback: try staff table for IDs not found in users
          const unmatched = uniqueIds.filter((id: string) => !doctorMap.has(id));
          if (unmatched.length > 0) {
            const { data: staff } = await (supabase as any)
              .from("staff")
              .select("auth_user_id, name")
              .in("auth_user_id", unmatched);
            if (staff) {
              for (const s of staff) {
                if (s.name) doctorMap.set(s.auth_user_id, s.name);
              }
            }
          }
        }

        const mapped = (data).map((a: any) => ({
          admissionId: a.id,
          wardId: a.ward_id ?? undefined,
          bedId: a.bed_id ?? undefined,
          wardCode: a.ward?.name ?? "Unknown",
          bedNo: a.bed?.bed_number ?? "Unknown",
          patient: {
            folderNo: a.patient?.patient_id ?? "",
            patientId: a.patient?.id ?? "",
            name: `${a.patient?.first_name ?? ""} ${a.patient?.last_name ?? ""}`.trim(),
            age: a.patient?.date_of_birth
              ? Math.floor(
                  (Date.now() - new Date(a.patient.date_of_birth).getTime()) /
                    (1000 * 60 * 60 * 24 * 365.25)
                )
              : 0,
            allergies: a.patient?.allergies
              ? a.patient.allergies.split(",").map((s: string) => s.trim()).filter(Boolean)
              : [],
          },
          attendingPhysician: a.admitting_doctor?.full_name ?? doctorMap.get(a.admitting_doctor_id) ?? "Unassigned",
          admissionDate: a.admission_date,
          dischargeDate: a.discharge?.discharge_date ?? undefined,
          daysAdmitted: computeDaysAdmitted(a.admission_date, a.discharge?.discharge_date ?? undefined),
          careStatus: a.status === "Discharged" ? "Discharged" : "Stable",
          vitalsHistory: [],
          medicationSchedule: [],
          fluidLedger: { intake: [], output: [] },
        }));
        return { data: mapped, count: count ?? 0 };
      } catch (err) {
        console.warn("[admissions] Fetch exception:", err);
        return null;
      }
    }

    async function migrateLegacyWards(wardConfig: any[]) {
      try {
        const legacy = loadPersistedState();
        if (legacy.wardConfiguration.length === 0) return wardConfig;
        const deptId = await getDefaultDepartmentId();
        for (const legacyWard of legacy.wardConfiguration) {
          const exists = wardConfig?.some((w) => w.name === legacyWard.name);
          if (exists) continue;
          const { data: wardData, error: wardError } = await supabase
            .from("wards")
            .insert({ name: legacyWard.name, type: legacyWard.department, beds_count: legacyWard.beds.length, department_id: deptId })
            .select()
            .single();
          if (wardError) { console.warn("Legacy ward migration failed:", wardError); continue; }
          const bedInserts = legacyWard.beds.map((b: any) => ({
            ward_id: wardData.id,
            bed_number: b.bedCode,
            status: b.status === "Maintenance/Sanitizing" ? "Maintenance" : b.status,
          }));
          const { error: bedsError } = await supabase.from("beds").insert(bedInserts);
          if (bedsError) console.warn("Legacy bed migration failed:", bedsError);
        }
        try { localStorage.removeItem(PERSIST_KEY); } catch {}
        return fetchWards();
      } catch (err) {
        console.warn("Legacy ward migration exception:", err);
        return wardConfig;
      }
    }

    async function fetchClinicalData(admissions: any[]): Promise<Map<string, any>> {
      const result = new Map<string, any>();
      if (!admissions || admissions.length === 0) return result;

      const ids = admissions.map((a: any) => a.admissionId);
      const s = supabase as any;

      admissions.forEach((a: any) => {
        result.set(a.admissionId, {
          vitalsHistory: [],
          medicationSchedule: [],
          fluidLedger: { intake: [], output: [] },
          clinicalNotes: "",
        });
      });

      await Promise.all([
        (async () => {
          const { data } = await s
            .from("inpatient_vitals")
            .select("*")
            .in("admission_id", ids)
            .order("recorded_at", { ascending: true });
          if (data) {
            for (const v of data) {
              const r = result.get(v.admission_id);
              if (r) r.vitalsHistory.push({
                timestamp: v.recorded_at,
                bp: v.bp,
                pulse: v.pulse,
                temp: Number(v.temp),
                spo2: v.spo2,
                observations: v.observations || "",
              });
            }
          }
        })(),
        (async () => {
          const { data } = await s
            .from("inpatient_medication_schedules")
            .select("*")
            .in("admission_id", ids)
            .order("created_at", { ascending: true });
          if (data) {
            for (const m of data) {
              const r = result.get(m.admission_id);
              if (r) r.medicationSchedule.push({
                scheduleEntryId: m.id,
                drugId: m.drug_id,
                name: m.drug_name,
                quantity: m.quantity,
                unitPrice: Number(m.unit_price),
                frequency: m.frequency,
                assignedSlots: m.assigned_slots || [],
                administrationLog: m.admin_log || [],
                prescriptionItemId: m.prescription_item_id || undefined,
              });
            }
          }
        })(),
        (async () => {
          const { data } = await s
            .from("inpatient_fluid_entries")
            .select("*")
            .in("admission_id", ids)
            .order("recorded_at", { ascending: true });
          if (data) {
            for (const f of data) {
              const r = result.get(f.admission_id);
              if (r) {
                const entry = { itemId: f.id, timestamp: f.recorded_at, source: f.source, volume: Number(f.volume) };
                if (f.type === "intake") r.fluidLedger.intake.push(entry);
                else r.fluidLedger.output.push(entry);
              }
            }
          }
        })(),
        (async () => {
          const { data } = await s
            .from("inpatient_clinical_notes")
            .select("admission_id, content")
            .in("admission_id", ids);
          if (data) {
            for (const n of data) {
              const r = result.get(n.admission_id);
              if (r) r.clinicalNotes = n.content;
            }
          }
        })(),
      ]);

      return result;
    }

    async function fetchInitialData() {
      const isInitialLoad = !hasLoadedOnceRef.current;
      if (isInitialLoad) {
        setLoading(true);
        setLoadingWards(true);
      }
      setLoadingAdmissions(true);
      setDiagnostic(null);
      try {
        let [wardConfig, admissionResult] = await Promise.all([
          fetchWards(),
          fetchAdmissions(page, pageSize, debouncedSearch),
        ]);
        if (isInitialLoad) setLoadingWards(false);
        setLoadingAdmissions(false);
        if (cancelled) return;
        wardConfig = await migrateLegacyWards(wardConfig);
        if (cancelled) return;

        const activeAdmissions = admissionResult?.data ?? null;
        if (admissionResult) setAdmissionTotalCount(admissionResult.count);
        const persisted = loadPersistedState();

        if (activeAdmissions === null) {
          setDiagnostic(
            "Failed to load admissions from database. Check console for details. " +
            "Falling back to locally saved data."
          );
          setState({
            wardConfiguration: wardConfig ?? [],
            activeAdmissions: persisted.activeAdmissions,
          });
          return;
        } else if (activeAdmissions.length === 0 && !debouncedSearch && !persisted.activeAdmissions.length) {
          setDiagnostic(
            "No admitted patients found in the database. " +
            "Use \"+ New Admission\" to admit a patient, or check the admissions table in your Supabase dashboard."
          );
        }

        if (wardConfig === null) {
          setDiagnostic((prev) =>
            (prev ?? "") + " Failed to load ward configuration from database."
          );
          wardConfig = persisted.wardConfiguration;
        }

        // Merge persisted clinical data (if any) for admissions that exist in DB
        const mergePersistedClinical = (admissions: any[]) =>
          admissions.map((a: any) => {
            const persistedAdm = persisted.activeAdmissions.find((p: any) => p.admissionId === a.admissionId);
            if (persistedAdm) return { ...a, careStatus: persistedAdm.careStatus, vitalsHistory: persistedAdm.vitalsHistory, medicationSchedule: persistedAdm.medicationSchedule, fluidLedger: persistedAdm.fluidLedger, clinicalNotes: persistedAdm.clinicalNotes };
            return a;
          });

        setState({
          wardConfiguration: wardConfig ?? [],
          activeAdmissions: mergePersistedClinical(activeAdmissions),
        });
      } catch (err) {
        console.error("fetchInitialData failed:", err);
        setDiagnostic("Unexpected error loading inpatient data. See console for details.");
        if (!cancelled) {
          setState(loadPersistedState());
        }
      } finally {
        if (!cancelled) {
          hasLoadedOnceRef.current = true;
          setLoading(false);
          setupRealtimeSubscription();
        }
      }
    }

    function setupRealtimeSubscription() {
      try {
        const channel = supabase
          .channel("inpatient-admissions")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "admissions" },
            async (payload: any) => {
              if (cancelled) return;
              console.log("[realtime] admissions change:", payload.eventType);

              // Re-fetch admissions in background (current page & search)
              const result = await fetchAdmissions(page, pageSize, debouncedSearch);
              if (cancelled || result === null) return;
              if (result) setAdmissionTotalCount(result.count);

              setState((prev) => {
                // Preserve any already-loaded clinical data for each admission
                const merged = (result?.data ?? []).map((a: any) => {
                  const p = prev.activeAdmissions.find((pa: any) => pa.admissionId === a.admissionId);
                  if (p) return { ...a, vitalsHistory: p.vitalsHistory, medicationSchedule: p.medicationSchedule, fluidLedger: p.fluidLedger, clinicalNotes: p.clinicalNotes };
                  return a;
                });
                return { ...prev, activeAdmissions: merged };
              });
            }
          )
          .subscribe();

        realtimeRef.current = channel;
      } catch (e) {
        console.warn("[realtime] Failed to set up subscription:", e);
      }
    }

    fetchInitialData().catch((err) => console.error("fetchInitialData unhandled:", err));
    return () => {
      cancelled = true;
      if (realtimeRef.current) {
        supabase.removeChannel(realtimeRef.current);
        realtimeRef.current = null;
      }
    };
  }, [page, pageSize, debouncedSearch]);

  const loadAdmissionClinicalData = useCallback(async (admissionId: string) => {
    const s = supabase as any;

    const clinical: any = { vitalsHistory: [], medicationSchedule: [], fluidLedger: { intake: [], output: [] }, clinicalNotes: "" };

    await Promise.all([
      (async () => {
        const { data } = await s
          .from("inpatient_vitals")
          .select("*")
          .eq("admission_id", admissionId)
          .order("recorded_at", { ascending: true });
        if (data) {
          clinical.vitalsHistory = data.map((v: any) => ({
            timestamp: v.recorded_at,
            bp: v.bp,
            pulse: v.pulse,
            temp: Number(v.temp),
            spo2: v.spo2,
            observations: v.observations || "",
          }));
        }
      })(),
      (async () => {
        const { data } = await s
          .from("inpatient_medication_schedules")
          .select("*")
          .eq("admission_id", admissionId)
          .order("created_at", { ascending: true });
        if (data) {
          clinical.medicationSchedule = data.map((m: any) => ({
            scheduleEntryId: m.id,
            drugId: m.drug_id,
            name: m.drug_name,
            quantity: m.quantity,
            unitPrice: Number(m.unit_price),
            frequency: m.frequency,
            assignedSlots: m.assigned_slots || [],
            administrationLog: m.admin_log || [],
            prescriptionItemId: m.prescription_item_id || undefined,
          }));
        }
      })(),
      (async () => {
        const { data } = await s
          .from("inpatient_fluid_entries")
          .select("*")
          .eq("admission_id", admissionId)
          .order("recorded_at", { ascending: true });
        if (data) {
          for (const f of data) {
            const entry = { itemId: f.id, timestamp: f.recorded_at, source: f.source, volume: Number(f.volume) };
            if (f.type === "intake") clinical.fluidLedger.intake.push(entry);
            else clinical.fluidLedger.output.push(entry);
          }
        }
      })(),
      (async () => {
        const { data } = await s
          .from("inpatient_clinical_notes")
          .select("admission_id, content")
          .eq("admission_id", admissionId);
        if (data && data.length > 0) {
          clinical.clinicalNotes = data[0].content;
        }
      })(),
    ]);

    setState((prev) => ({
      ...prev,
      activeAdmissions: prev.activeAdmissions.map((a) =>
        a.admissionId === admissionId ? { ...a, ...clinical } : a
      ),
    }));
  }, []);

  const computeFluidBalance = useCallback(
    (admissionId: string) => {
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      if (!admission) return 0;
      const totalIntake = admission.fluidLedger.intake.reduce((s, e) => s + e.volume, 0);
      const totalOutput = admission.fluidLedger.output.reduce((s, e) => s + e.volume, 0);
      return totalIntake - totalOutput;
    },
    [state.activeAdmissions]
  );

  const searchPatients = useCallback(
    async (query: string) => {
      if (!query.trim()) return [];
      try {
        const { data, error } = await supabase
          .from("patients")
          .select("patient_id, first_name, last_name, date_of_birth, allergies")
          .or(
            `first_name.ilike.%${query}%,last_name.ilike.%${query}%,patient_id.ilike.%${query}%`
          )
          .limit(10);
        if (error) throw error;
        return (data || []).map((p: any) => ({
          folderNo: p.patient_id,
          name: `${p.first_name} ${p.last_name}`.trim(),
          age: p.date_of_birth
            ? Math.floor(
                (Date.now() - new Date(p.date_of_birth).getTime()) /
                  (1000 * 60 * 60 * 24 * 365.25)
              )
            : 0,
          allergies: p.allergies
            ? p.allergies.split(",").map((s: string) => s.trim()).filter(Boolean)
            : [],
        }));
      } catch {
        return [];
      }
    },
    []
  );

  const searchMedications = useCallback(
    async (query: string) => {
      try {
        const { data, error } = await supabase
          .from("medications")
          .select("id, name, strength, unit_price")
          .ilike("name", `%${query}%`)
          .limit(10);
        if (error) throw error;
        return (data || []).map((m: any) => ({
          drugId: m.id,
          name: `${m.name}${m.strength ? ` - ${m.strength}` : ""}`,
          unitPrice: Number(m.unit_price) || 150,
        }));
      } catch {
        const fallback = [
          { drugId: "D-99", name: "Amoxicillin - 500mg Capsule", unitPrice: 0.5 },
          { drugId: "D-12", name: "Ceftriaxone - 1g Injection", unitPrice: 1.2 },
          { drugId: "D-45", name: "Paracetamol - 500mg Tablet", unitPrice: 0.5 },
          { drugId: "D-78", name: "Metronidazole - 400mg Tablet", unitPrice: 0.8 },
          { drugId: "D-33", name: "Omeprazole - 20mg Capsule", unitPrice: 45.0 },
        ];
        return fallback.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));
      }
    },
    []
  );

  const finalizeAdmission = useCallback(
    async (payload: {
      patient: { folderNo: string; name: string; age: number; allergies: string[] };
      wardCode: string;
      bedNo: string;
      provisionalDiagnosis: string;
      chiefComplaints: string;
      attendingPhysician: string;
    }) => {
      const now = new Date().toISOString();

      const s = supabase as any;

      // Validate patient exists in DB
      const { data: patientData, error: patientErr } = await s
        .from("patients")
        .select("id")
        .eq("patient_id", payload.patient.folderNo)
        .maybeSingle();
      if (patientErr || !patientData) {
        toast.error("Patient not found in database. Please register the patient first.");
        return;
      }

      // Validate ward exists
      const { data: wardData, error: wardErr } = await s
        .from("wards")
        .select("id")
        .eq("name", payload.wardCode)
        .maybeSingle();
      if (wardErr || !wardData) {
        toast.error("Ward not found. Please configure wards in Inpatient Settings.");
        return;
      }

      // Validate bed exists and is not already occupied
      const { data: bedData, error: bedErr } = await s
        .from("beds")
        .select("id, status")
        .eq("bed_number", payload.bedNo)
        .eq("ward_id", wardData.id)
        .maybeSingle();
      if (bedErr || !bedData) {
        toast.error("Bed not found. Please configure beds in Inpatient Settings.");
        return;
      }
      if (bedData.status === "Occupied") {
        toast.error("This bed is already occupied. Please select a different bed.");
        return;
      }

      // Look up doctor — optional, doesn't block admission
      let doctorId: string | null = null;
      const { data: userData } = await s
        .from("users")
        .select("id")
        .ilike("full_name", `%${payload.attendingPhysician.replace(/^Dr\.\s*/i, "")}%`)
        .maybeSingle();
      if (userData) {
        doctorId = userData.id;
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) doctorId = user.id;
      }

      // Insert admission into Supabase
      const { error: admError, data: newAdm } = await s
        .from("admissions")
        .insert({
          patient_id: patientData.id,
          ward_id: wardData.id,
          bed_id: bedData.id,
          admission_date: now,
          status: "Admitted",
          admitting_doctor_id: doctorId,
          diagnosis: payload.provisionalDiagnosis || null,
          notes: payload.chiefComplaints || null,
        })
        .select("id")
        .single();

      if (admError || !newAdm) {
        console.error("Failed to create admission:", admError);
        toast.error("Failed to save admission to database: " + (admError?.message || admError));
        return;
      }

      // Update bed status
      await s.from("beds").update({ status: "Occupied" }).eq("id", bedData.id);

      // Build admission object for state
      const newAdmission: ActiveAdmission = {
        admissionId: newAdm.id,
        wardId: wardData.id,
        bedId: bedData.id,
        wardCode: payload.wardCode,
        bedNo: payload.bedNo,
        patient: { ...payload.patient, patientId: patientData.id },
        attendingPhysician: payload.attendingPhysician,
        admissionDate: now,
        daysAdmitted: 0,
        careStatus: "Stable",
        vitalsHistory: [],
        medicationSchedule: [],
        fluidLedger: { intake: [], output: [] },
        clinicalNotes: "",
      };

      setState((prev) => ({
        ...prev,
        activeAdmissions: [...prev.activeAdmissions, newAdmission],
        wardConfiguration: prev.wardConfiguration.map((ward) => {
          if (ward.wardId && ward.wardId !== wardData.id) return ward;
          if (!ward.wardId && ward.name !== payload.wardCode) return ward;
          return {
            ...ward,
            beds: ward.beds.map((bed) =>
              bed.bedCode === payload.bedNo ? { ...bed, status: "Occupied" as const } : bed
            ),
          };
        }),
      }));
      setDiagnostic(null);
      return true;
    },
    []
  );

  const commitVitals = useCallback(
    async (admissionId: string, vitals: Omit<VitalsRecord, "timestamp">) => {
      const now = new Date().toISOString();
      const record: VitalsRecord = { ...vitals, timestamp: now };

      try {
        const s = supabase as any;
        const { error } = await s.from("inpatient_vitals").insert({
          admission_id: admissionId,
          bp: vitals.bp,
          pulse: vitals.pulse,
          temp: vitals.temp,
          spo2: vitals.spo2,
          observations: vitals.observations || null,
          recorded_at: now,
        });
        if (error) {
          console.warn("[vitals] DB insert failed (table may not exist yet), saving locally:", error);
        }
      } catch (e) {
        console.warn("[vitals] DB insert exception, saving locally:", e);
      }

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? { ...a, vitalsHistory: [...a.vitalsHistory, record] }
            : a
        ),
      }));
    },
    []
  );

  const s = supabase as any;

  const persistMedSchedule = useCallback(
    async (admissionId: string, med: MedicationSchedule) => {
      try {
        const { data, error } = await s.from("inpatient_medication_schedules").insert({
          admission_id: admissionId,
          drug_id: med.drugId,
          drug_name: med.name,
          quantity: med.quantity,
          unit_price: med.unitPrice,
          frequency: med.frequency,
          assigned_slots: med.assignedSlots,
          admin_log: med.administrationLog,
        }).select("id").single();
        if (error || !data) {
          console.warn("[meds] DB insert failed:", error);
          return null;
        }
        return data.id as string;
      } catch (e) {
        console.warn("[meds] DB insert exception:", e);
        return null;
      }
    },
    [s]
  );

  const assignMedication = useCallback(
    async (admissionId: string, med: MedicationSchedule) => {
      const dbId = await persistMedSchedule(admissionId, med);
      let prescriptionItemId: string | undefined;
      if (dbId) {
        const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
        const linkedItemId = await syncInpatientPrescriptionItem(
          admissionId,
          admission?.patient.patientId || "",
          dbId,
          med
        );
        if (linkedItemId) prescriptionItemId = linkedItemId;
      }
      const entry: MedicationSchedule = dbId
        ? { ...med, scheduleEntryId: dbId, prescriptionItemId }
        : { ...med, scheduleEntryId: med.scheduleEntryId || `med-${Date.now()}` };

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                medicationSchedule: a.medicationSchedule.some(
                  (m) => m.drugId === med.drugId
                )
                  ? a.medicationSchedule.map((m) =>
                      m.drugId === med.drugId ? entry : m
                    )
                  : [...a.medicationSchedule, entry],
              }
            : a
        ),
      }));
    },
    [persistMedSchedule, state.activeAdmissions]
  );

  const updateMedication = useCallback(
    async (admissionId: string, drugId: string, updated: MedicationSchedule) => {
      let prescriptionItemId = updated.prescriptionItemId;
      if (updated.scheduleEntryId && !updated.scheduleEntryId.startsWith("med-")) {
        try {
          await s.from("inpatient_medication_schedules").update({
            drug_id: updated.drugId,
            drug_name: updated.name,
            quantity: updated.quantity,
            unit_price: updated.unitPrice,
            frequency: updated.frequency,
            assigned_slots: updated.assignedSlots,
            admin_log: updated.administrationLog,
          }).eq("id", updated.scheduleEntryId);
        } catch (e) {
          console.warn("[meds] DB update failed:", e);
        }

        if (isUuid(updated.drugId)) {
          const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
          const linkedItemId = await syncInpatientPrescriptionItem(
            admissionId,
            admission?.patient.patientId || "",
            updated.scheduleEntryId,
            updated,
            updated.prescriptionItemId
          );
          if (linkedItemId) prescriptionItemId = linkedItemId;
        }
      }

      const nextUpdated: MedicationSchedule = { ...updated, prescriptionItemId };

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                medicationSchedule: a.medicationSchedule.map((m) =>
                  m.scheduleEntryId === updated.scheduleEntryId || m.drugId === drugId
                    ? nextUpdated
                    : m
                ),
              }
            : a
        ),
      }));
    },
    [s, state.activeAdmissions]
  );

  const removeMedication = useCallback(
    async (admissionId: string, drugId: string) => {
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      const targets =
        admission?.medicationSchedule.filter(
          (m) => m.scheduleEntryId === drugId || m.drugId === drugId
        ) ?? [];

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                medicationSchedule: a.medicationSchedule.filter(
                  (m) => m.scheduleEntryId !== drugId && m.drugId !== drugId
                ),
              }
            : a
        ),
      }));

      for (const target of targets) {
        if (!target.scheduleEntryId || target.scheduleEntryId.startsWith("med-")) continue;

        let prescriptionItemId =
          target.prescriptionItemId && isUuid(target.prescriptionItemId)
            ? target.prescriptionItemId
            : undefined;
        let prescriptionId: string | undefined;
        let keepLinkedOrder = false;

        if (!prescriptionItemId) {
          try {
            const { data: linkedItem, error: linkedError } = await s
              .from("prescription_items")
              .select("id, prescription_id")
              .eq("inpatient_schedule_id", target.scheduleEntryId)
              .maybeSingle();
            if (linkedError) {
              if (!isMissingInpatientIntegrationError(linkedError)) {
                console.warn("[meds] Linked prescription item lookup failed:", linkedError);
              }
            } else if (linkedItem?.id) {
              prescriptionItemId = linkedItem.id;
              prescriptionId = linkedItem.prescription_id || undefined;
            }
          } catch (e) {
            if (!isMissingInpatientIntegrationError(e)) {
              console.warn("[meds] Linked prescription item lookup exception:", e);
            }
          }
        }

        if (prescriptionItemId) {
          try {
            if (!prescriptionId) {
              const { data: itemRow } = await s
                .from("prescription_items")
                .select("prescription_id")
                .eq("id", prescriptionItemId)
                .maybeSingle();
              prescriptionId = itemRow?.prescription_id || undefined;
            }

            const { count: dispensedCount, error: dispensedError } = await s
              .from("dispense_items")
              .select("id", { count: "exact", head: true })
              .eq("prescription_item_id", prescriptionItemId);
            // If dispense history exists (or the check failed for an unexpected
            // reason), keep the linked order item so audit history is preserved.
            const hasDispensed = dispensedError
              ? !isMissingInpatientIntegrationError(dispensedError)
              : (dispensedCount ?? 0) > 0;

            if (hasDispensed) {
              keepLinkedOrder = true;
            } else {
              const { error: itemDeleteError } = await s
                .from("prescription_items")
                .delete()
                .eq("id", prescriptionItemId);
              if (itemDeleteError && !isMissingInpatientIntegrationError(itemDeleteError)) {
                console.warn("[meds] Linked prescription item delete failed:", itemDeleteError);
              }
            }
          } catch (e) {
            if (!isMissingInpatientIntegrationError(e)) {
              console.warn("[meds] Linked prescription item delete exception:", e);
            }
          }
        }

        try {
          const { error: scheduleDeleteError } = await s
            .from("inpatient_medication_schedules")
            .delete()
            .eq("id", target.scheduleEntryId);
          if (scheduleDeleteError) {
            console.warn("[meds] DB delete failed:", scheduleDeleteError);
          }
        } catch (e) {
          console.warn("[meds] DB delete exception:", e);
        }

        if (prescriptionId && !keepLinkedOrder) {
          try {
            const { count } = await s
              .from("prescription_items")
              .select("id", { count: "exact", head: true })
              .eq("prescription_id", prescriptionId);
            if (count === 0) {
              const { count: rxDispenseCount } = await s
                .from("dispense_items")
                .select("id", { count: "exact", head: true })
                .eq("prescription_id", prescriptionId);
              if ((rxDispenseCount ?? 0) === 0) {
                // Delete the empty linked prescription so it leaves the pharmacy queue.
                const { error: rxDeleteError } = await s
                  .from("prescriptions")
                  .delete()
                  .eq("id", prescriptionId);
                if (rxDeleteError) {
                  console.warn("[meds] Linked prescription cleanup skipped:", rxDeleteError);
                }
              }
            }
          } catch {
            /* ignore cleanup failure */
          }
        }
      }
    },
    [s, state.activeAdmissions]
  );

  const recordAdministration = useCallback(
    async (
      admissionId: string,
      drugId: string,
      slot: string,
      status: "Administered" | "Missed" | "Skipped",
      note: string
    ): Promise<{ success: boolean; error?: string }> => {
      const now = new Date().toISOString();
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      const target =
        admission?.medicationSchedule.find(
          (m) => m.scheduleEntryId && m.scheduleEntryId === drugId
        ) ?? admission?.medicationSchedule.find((m) => m.drugId === drugId);
      if (!admission || !target) {
        return {
          success: false,
          error: "Medication schedule not found. Please reload and try again.",
        };
      }

      let linkedItemId = target.prescriptionItemId;
      let dispensedViaIntegration = false;

      if (status === "Administered") {
        const branchId = branchSystemReady
          ? currentBranchId === ALL_BRANCHES
            ? null
            : currentBranchId
          : null;
        if (branchSystemReady && !branchId) {
          const message = "Select a specific branch before administering medications.";
          toast.error(message);
          return { success: false, error: message };
        }

        const quantity = Math.max(1, Number(target.quantity) || 1);

        // Lazily link legacy MAR schedules to the pharmacy prescription when
        // the integration schema is available.
        if (
          target.scheduleEntryId &&
          !target.scheduleEntryId.startsWith("med-") &&
          isUuid(target.scheduleEntryId) &&
          (!linkedItemId || !isUuid(linkedItemId))
        ) {
          const syncedItemId = await syncInpatientPrescriptionItem(
            admissionId,
            admission.patient.patientId || "",
            target.scheduleEntryId,
            target,
            linkedItemId
          );
          if (syncedItemId) linkedItemId = syncedItemId;
        }

        if (linkedItemId && isUuid(linkedItemId)) {
          try {
            await dispenseInpatientDose(
              linkedItemId,
              quantity,
              branchId,
              target.unitPrice
            );
            dispensedViaIntegration = true;
          } catch (err: any) {
            const message = isMissingInpatientIntegrationError(err)
              ? "Inpatient pharmacy integration migration has not been applied. Apply it and try again."
              : String(err?.message || err || "Failed to record dispensed dose");
            toast.error(message);
            return { success: false, error: message };
          }
        } else {
          // Legacy fallback when the integration schema is unavailable: adjust
          // stock directly, matching the previous MAR behaviour.
          try {
            await adjustBranchMedicationStock(
              drugId,
              -quantity,
              branchId,
              branchSystemReady
            );
          } catch (err: any) {
            const message = String(
              err?.message || err || "Failed to update medication stock"
            );
            toast.error(message);
            return { success: false, error: message };
          }
        }
      }

      const updatedLog = target.administrationLog.map((log) =>
        log.slot === slot ? { ...log, status, loggedAt: now, note } : log
      );

      if (target.scheduleEntryId && !target.scheduleEntryId.startsWith("med-")) {
        try {
          const payload: Record<string, any> = { admin_log: updatedLog };
          if (linkedItemId) payload.prescription_item_id = linkedItemId;
          let { error } = await s
            .from("inpatient_medication_schedules")
            .update(payload)
            .eq("id", target.scheduleEntryId);
          if (
            error &&
            payload.prescription_item_id &&
            isMissingInpatientIntegrationError(error)
          ) {
            // Legacy schema without prescription_item_id: still persist the log.
            ({ error } = await s
              .from("inpatient_medication_schedules")
              .update({ admin_log: updatedLog })
              .eq("id", target.scheduleEntryId));
          }
          if (error) {
            console.warn("[meds] Admin log DB update failed:", error);
          }
        } catch (e) {
          console.warn("[meds] Admin log DB update exception:", e);
        }
      }

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                medicationSchedule: a.medicationSchedule.map((m) => {
                  const isTarget = target.scheduleEntryId
                    ? m.scheduleEntryId === target.scheduleEntryId
                    : m.drugId === drugId;
                  return isTarget
                    ? {
                        ...m,
                        administrationLog: m.administrationLog.map((log) =>
                          log.slot === slot
                            ? { ...log, status, loggedAt: now, note }
                            : log
                        ),
                        prescriptionItemId: linkedItemId || m.prescriptionItemId,
                      }
                    : m;
                }),
              }
            : a
        ),
      }));

      if (dispensedViaIntegration) {
        queryClient.invalidateQueries({ queryKey: ["pharmacy-prescriptions"] });
        queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
        queryClient.invalidateQueries({ queryKey: ["dispensing-log"] });
        toast.success("Dose administered and recorded in the dispensing log");
      } else if (status === "Administered") {
        queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
      }

      return { success: true };
    },
    [s, state.activeAdmissions, branchSystemReady, currentBranchId, queryClient]
  );

  const recordFluidEntry = useCallback(
    async (admissionId: string, type: "intake" | "output", entry: Omit<FluidEntry, "itemId" | "timestamp">) => {
      const now = new Date().toISOString();
      const fluidEntry: FluidEntry = {
        ...entry,
        itemId: `${type === "intake" ? "IN" : "OUT"}-${Date.now()}`,
        timestamp: now,
      };

      try {
        const { data, error } = await s
          .from("inpatient_fluid_entries")
          .insert({
            admission_id: admissionId,
            type,
            source: entry.source,
            volume: entry.volume,
            recorded_at: now,
          })
          .select("id")
          .single();
        if (error) {
          console.warn("[fluids] DB insert failed:", error);
        } else if (data?.id) {
          // Use the persisted row id so the entry can be deleted later.
          fluidEntry.itemId = data.id;
        }
      } catch (e) {
        console.warn("[fluids] DB insert exception:", e);
      }

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                fluidLedger: {
                  ...a.fluidLedger,
                  [type]: [...a.fluidLedger[type], fluidEntry],
                },
              }
            : a
        ),
      }));
    },
    [s]
  );

  const deleteFluidEntry = useCallback(
    async (admissionId: string, type: "intake" | "output", itemId: string) => {
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      const removedEntry = admission?.fluidLedger[type].find((e) => e.itemId === itemId);

      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                fluidLedger: {
                  ...a.fluidLedger,
                  [type]: a.fluidLedger[type].filter((e) => e.itemId !== itemId),
                },
              }
            : a
        ),
      }));

      if (!isUuid(itemId)) return;

      const restoreEntry = () => {
        if (!removedEntry) return;
        setState((prev) => ({
          ...prev,
          activeAdmissions: prev.activeAdmissions.map((a) =>
            a.admissionId === admissionId &&
            !a.fluidLedger[type].some((e) => e.itemId === itemId)
              ? {
                  ...a,
                  fluidLedger: {
                    ...a.fluidLedger,
                    [type]: [...a.fluidLedger[type], removedEntry].sort(
                      (x, y) =>
                        new Date(x.timestamp).getTime() - new Date(y.timestamp).getTime()
                    ),
                  },
                }
              : a
          ),
        }));
      };

      try {
        const { error } = await s
          .from("inpatient_fluid_entries")
          .delete()
          .eq("id", itemId);
        if (error) {
          console.warn("[fluids] DB delete failed:", error);
          toast.error("Could not remove the fluid entry. Please try again.");
          restoreEntry();
        }
      } catch (e) {
        console.warn("[fluids] DB delete exception:", e);
        toast.error("Could not remove the fluid entry. Please try again.");
        restoreEntry();
      }
    },
    [s, state.activeAdmissions]
  );

  const getBedPrice = useCallback(
    (wardCode: string, bedNo: string): number => {
      for (const ward of state.wardConfiguration) {
        if (ward.name === wardCode || ward.wardId === wardCode) {
          const bed = ward.beds.find((b) => b.bedCode === bedNo);
          if (bed) return bed.price;
        }
      }
      return 2500;
    },
    [state.wardConfiguration]
  );

  const generateDischargeInvoice = useCallback(
    async (admissionId: string): Promise<{ invoiceNumber: string } | null> => {
      const s2 = supabase as any;
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      if (!admission) return null;
      if (invoiceGenerationRef.current.has(admissionId)) return null;
      invoiceGenerationRef.current.add(admissionId);

      try {
        // If this admission already has an invoice, reuse it instead of
        // creating a duplicate when the local state lost the reference.
        if (admission.dischargeInvoiceId) {
          const { data: existingById } = await s2
            .from("invoices")
            .select("invoice_number")
            .eq("id", admission.dischargeInvoiceId)
            .maybeSingle();
          if (existingById?.invoice_number) {
            return { invoiceNumber: existingById.invoice_number };
          }
        } else {
          const { data: existingForAdmission, error: existingError } = await s2
            .from("invoices")
            .select("id, invoice_number, status")
            .eq("admission_id", admissionId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (existingForAdmission?.id) {
            setState((prev) => ({
              ...prev,
              activeAdmissions: prev.activeAdmissions.map((a) =>
                a.admissionId === admissionId
                  ? {
                      ...a,
                      dischargeInvoiceId: existingForAdmission.id,
                      dischargeInvoicePaid: existingForAdmission.status === "Paid",
                    }
                  : a
              ),
            }));
            return { invoiceNumber: existingForAdmission.invoice_number };
          }
          if (existingError && !isMissingInpatientIntegrationError(existingError)) {
            throw existingError;
          }
        }

        const bedStayDays = computeDaysAdmitted(admission.admissionDate);
        const bedRatePerDay = getBedPrice(admission.wardCode, admission.bedNo);
        const bedStayCost = bedStayDays * bedRatePerDay;

        // Bill exactly what was dispensed/administered (same source used by
        // the discharge preview), falling back to the MAR log for legacy data.
        const medicationCharges = await loadInpatientMedicationCharges(
          admissionId,
          admission.medicationSchedule
        );
        const medLines = medicationCharges.lines.filter(
          (line) => line.quantity > 0 && line.total > 0
        );
        const medsTotal = medLines.reduce((sum, line) => sum + line.total, 0);

        // Inpatient diagnostics are billed on the discharge invoice, and only
        // once they have actually been performed. Pending orders must be
        // completed or cancelled first so the invoice snapshot is final.
        const diagnosticCharges = await loadInpatientDiagnosticCharges(admissionId);
        if (diagnosticCharges.available && diagnosticCharges.pendingCount > 0) {
          const count = diagnosticCharges.pendingCount;
          toast.error(
            `Cannot generate the discharge invoice while ${count} inpatient test${count === 1 ? " is" : "s are"} still pending. Complete or cancel ${count === 1 ? "it" : "them"} in the Tests tab first.`
          );
          return null;
        }
        const diagnosticLines = diagnosticCharges.lines.filter(
          (line) => line.total > 0
        );
        const diagnosticsTotal = diagnosticLines.reduce(
          (sum, line) => sum + line.total,
          0
        );

        const subtotal = bedStayCost + medsTotal + diagnosticsTotal;
        if (subtotal <= 0) {
          toast.error("Nothing to bill for this admission yet.");
          return null;
        }
        const totalAmount = computeTotalWithVat(
          subtotal,
          settings.vatPercentage,
          settings.vatEnabled
        );

        const invoiceNumber = await generateInvoiceNumber(supabase);
        const invoicePayload: Record<string, any> = {
          invoice_number: invoiceNumber,
          patient_id: admission.patient.patientId,
          total_amount: totalAmount,
          amount_paid: 0,
          balance: totalAmount,
          status: "Unpaid",
          source_type: "Inpatient",
          admission_id: admissionId,
        };

        let { data: invoice, error: invError } = await s2
          .from("invoices")
          .insert([invoicePayload])
          .select("id")
          .single();

        if (invError && isMissingInpatientIntegrationError(invError)) {
          // Legacy schema without invoices.admission_id.
          const { admission_id: _admissionId, ...legacyPayload } = invoicePayload;
          const legacyResult = await s2
            .from("invoices")
            .insert([legacyPayload])
            .select("id")
            .single();
          invoice = legacyResult.data;
          invError = legacyResult.error;
        }

        if (invError) throw invError;
        if (!invoice?.id) throw new Error("Invoice was not returned by the database.");

        const invoiceItems = [
          {
            invoice_id: invoice.id,
            description: `Bed Stay - ${admission.wardCode} ${admission.bedNo} (${bedStayDays} day${bedStayDays === 1 ? "" : "s"} @ ₦${bedRatePerDay.toLocaleString()}/day)`,
            category: "Inpatient",
            quantity: bedStayDays,
            unit_price: bedRatePerDay,
            total: bedStayCost,
          },
          ...medLines.map((line) => ({
            invoice_id: invoice.id,
            description: `Administered Medication - ${line.name} (${line.quantity} × ₦${Number(line.unitPrice).toLocaleString(undefined, { maximumFractionDigits: 2 })})`,
            category: "Inpatient",
            quantity: line.quantity,
            unit_price: line.unitPrice,
            total: line.total,
          })),
          ...diagnosticLines.map((line) => ({
            invoice_id: invoice.id,
            description: `${line.kind === "lab" ? "Laboratory Test" : "Radiology Examination"} - ${line.name}`,
            category: line.kind === "lab" ? "Laboratory" : "Radiology",
            quantity: 1,
            unit_price: line.unitPrice,
            total: line.total,
          })),
        ].filter((item) => item.total > 0);

        if (invoiceItems.length > 0) {
          const { error: itemsError } = await s2.from("invoice_items").insert(invoiceItems);
          if (itemsError) throw itemsError;
        }

        if (medLines.length > 0) {
          await attachInpatientDispensesToInvoice(admissionId, invoice.id);
        }
        if (diagnosticCharges.available && diagnosticCharges.performedCount > 0) {
          await attachInpatientDiagnosticsToInvoice(admissionId, invoice.id);
        }
        queryClient.invalidateQueries({
          queryKey: ["inpatient-diagnostics", admissionId],
        });
        queryClient.invalidateQueries({ queryKey: ["invoices"] });
        queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
        queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
        queryClient.invalidateQueries({ queryKey: ["patient-labs"] });
        queryClient.invalidateQueries({ queryKey: ["patient-radiology-requests"] });

        // Store invoice ID on the admission in local state
        setState((prev) => ({
          ...prev,
          activeAdmissions: prev.activeAdmissions.map((a) =>
            a.admissionId === admissionId
              ? { ...a, dischargeInvoiceId: invoice.id, dischargeInvoicePaid: false }
              : a
          ),
        }));

        return { invoiceNumber };
      } catch (err: any) {
        console.error("Failed to create discharge invoice:", err);
        toast.error("Failed to generate discharge invoice: " + (err?.message || err));
        return null;
      } finally {
        invoiceGenerationRef.current.delete(admissionId);
      }
    },
    [
      state.activeAdmissions,
      getBedPrice,
      settings.vatPercentage,
      settings.vatEnabled,
      queryClient,
    ]
  );

  const authorizeDischarge = useCallback(
    async (admissionId: string, dischargeSummary: string) => {
      const s2 = supabase as any;
      const admission = state.activeAdmissions.find((a) => a.admissionId === admissionId);
      if (!admission) return;

      const now = new Date().toISOString();
      const summaryText = dischargeSummary.trim();
      const updatedNotes = admission.clinicalNotes
        ? `${admission.clinicalNotes}\n[${new Date().toLocaleString()}] Discharged: ${summaryText}`
        : `[${new Date().toLocaleString()}] Discharged: ${summaryText}`;

      // Resolve the exact bed row so we never release another ward's bed that
      // happens to share the same bed number.
      const configuredWardId = state.wardConfiguration.find(
        (w) => w.name === admission.wardCode
      )?.wardId;
      let wardId = admission.wardId || configuredWardId || undefined;
      let bedId = admission.bedId;

      if (!bedId) {
        try {
          let bedQuery = s2
            .from("beds")
            .select("id, ward_id")
            .eq("bed_number", admission.bedNo);
          if (wardId) bedQuery = bedQuery.eq("ward_id", wardId);
          const { data: bedRows } = await bedQuery;
          const matches = ((bedRows || []) as any[]).filter(Boolean);
          const match =
            matches.find((b) => !wardId || b.ward_id === wardId) ||
            (matches.length === 1 ? matches[0] : null);
          if (match?.id) {
            bedId = match.id;
            wardId = wardId || match.ward_id || undefined;
          }
        } catch (e) {
          console.warn("[discharge] Failed to resolve bed for discharge:", e);
        }
      }

      // Persist discharge to Supabase
      try {
        const bedUpdate = bedId
          ? s2.from("beds").update({ status: "Available" }).eq("id", bedId)
          : s2
              .from("beds")
              .update({ status: "Available" })
              .eq("bed_number", admission.bedNo);
        const results = await Promise.all([
          s2.from("admissions").update({ status: "Discharged" }).eq("id", admissionId),
          bedUpdate,
          s2.from("discharges").insert({
            admission_id: admissionId,
            discharge_date: now,
            summary: summaryText,
            status: "Completed",
          }),
          s2.from("inpatient_clinical_notes").upsert(
            { admission_id: admissionId, content: updatedNotes, recorded_at: now },
            { onConflict: "admission_id" }
          ),
        ]);
        for (const result of results) {
          if (result?.error) {
            console.warn("[discharge] DB persistence step failed:", result.error);
          }
        }
      } catch (err) {
        console.warn("[discharge] DB persistence failed:", err);
      }

      // Update local state
      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId
            ? {
                ...a,
                careStatus: "Discharged" as const,
                dischargeDate: now,
                clinicalNotes: updatedNotes,
              }
            : a
        ),
        wardConfiguration: prev.wardConfiguration.map((ward) => {
          if (wardId && ward.wardId !== wardId) return ward;
          if (!wardId && ward.name !== admission.wardCode) return ward;
          return {
            ...ward,
            beds: ward.beds.map((bed) =>
              bed.bedCode === admission.bedNo
                ? { ...bed, status: "Available" as const }
                : bed
            ),
          };
        }),
      }));
    },
    [state.activeAdmissions, state.wardConfiguration]
  );

  const updateWardConfig = useCallback(
    (wardId: string, updates: Partial<WardConfig>) => {
      setState((prev) => ({
        ...prev,
        wardConfiguration: prev.wardConfiguration.map((w) =>
          w.wardId === wardId ? { ...w, ...updates } : w
        ),
      }));
    },
    []
  );

  const updateBedStatus = useCallback(
    (wardId: string, bedCode: string, status: BedUnit["status"]) => {
      setState((prev) => ({
        ...prev,
        wardConfiguration: prev.wardConfiguration.map((w) =>
          w.wardId === wardId
            ? {
                ...w,
                beds: w.beds.map((b) =>
                  b.bedCode === bedCode ? { ...b, status } : b
                ),
              }
            : w
        ),
      }));
    },
    []
  );

  const addWard = useCallback(
    async (ward: Omit<WardConfig, "beds"> & { bedCount: number }) => {
      try {
        const deptId = await getDefaultDepartmentId();
        const { data: wardData, error: wardError } = await supabase
          .from("wards")
          .insert({ name: ward.name, type: ward.department, beds_count: ward.bedCount, department_id: deptId })
          .select()
          .single();
        if (wardError) throw wardError;
        const bedInserts = Array.from({ length: ward.bedCount }, (_, i) => ({
          ward_id: wardData.id,
          bed_number: `${ward.wardId || wardData.id.slice(0, 8)}-B${String(i + 1).padStart(2, "0")}`,
          status: "Available",
        }));
        const { error: bedsError } = await supabase.from("beds").insert(bedInserts);
        if (bedsError) throw bedsError;
        setState((prev) => ({
          ...prev,
          wardConfiguration: [
            ...prev.wardConfiguration,
            {
              wardId: wardData.id,
              name: ward.name,
              department: ward.department,
              totalBeds: ward.bedCount,
              beds: bedInserts.map((b) => ({
                bedCode: b.bed_number,
                status: "Available" as const,
                price: 2500,
              })),
            },
          ],
        }));
        toast.success("Ward added successfully.");
      } catch (err: any) {
        toast.error("Failed to add ward: " + (err?.message || err));
      }
    },
    []
  );

  const deleteWard = useCallback(
    async (wardId: string) => {
      try {
        const { error } = await supabase.from("wards").delete().eq("id", wardId);
        if (error) throw error;
        setState((prev) => ({
          ...prev,
          wardConfiguration: prev.wardConfiguration.filter((w) => w.wardId !== wardId),
          activeAdmissions: prev.activeAdmissions.filter(
            (a) => {
              const ward = prev.wardConfiguration.find((w) => w.wardId === wardId);
              return ward ? a.wardCode !== ward.name : true;
            }
          ),
        }));
        toast.success("Ward deleted successfully.");
      } catch (err: any) {
        toast.error("Failed to delete ward: " + (err?.message || err));
      }
    },
    []
  );

  const saveClinicalNotes = useCallback(
    async (
      admissionId: string,
      notes: string
    ): Promise<{ success: boolean; error?: string }> => {
      let errorMessage: string | undefined;
      try {
        const { error } = await s.from("inpatient_clinical_notes").upsert(
          { admission_id: admissionId, content: notes, recorded_at: new Date().toISOString() },
          { onConflict: "admission_id" }
        );
        if (error) {
          console.warn("[notes] DB upsert failed:", error);
          errorMessage = error.message || "Failed to save clinical notes.";
        }
      } catch (e: any) {
        console.warn("[notes] DB upsert exception:", e);
        errorMessage = e?.message || "Failed to save clinical notes.";
      }
      setState((prev) => ({
        ...prev,
        activeAdmissions: prev.activeAdmissions.map((a) =>
          a.admissionId === admissionId ? { ...a, clinicalNotes: notes } : a
        ),
      }));
      return errorMessage ? { success: false, error: errorMessage } : { success: true };
    },
    [s]
  );

  const liveAdmissions = state.activeAdmissions
    .map((a) => ({
      ...a,
      daysAdmitted: a.admissionDate
        ? computeDaysAdmitted(a.admissionDate, a.dischargeDate)
        : 1,
    }))
    .sort((a, b) => {
      if (a.careStatus === "Discharged" && b.careStatus !== "Discharged") return 1;
      if (a.careStatus !== "Discharged" && b.careStatus === "Discharged") return -1;
      return 0;
    });

  const wards = Array.from(new Set(liveAdmissions.map((a) => a.wardCode)))
    .sort()
    .map((code) => ({
      code,
      admissions: liveAdmissions.filter((a) => a.wardCode === code),
    }));

  return {
    state: { ...state, activeAdmissions: liveAdmissions },
    wards,
    loading,
    loadingAdmissions,
    diagnostic,
    page,
    pageSize,
    admissionTotalCount,
    searchQuery,
    setSearchQuery,
    setPage,
    setPageSize,
    loadAdmissionClinicalData,
    computeFluidBalance,
    searchPatients,
    searchMedications,
    finalizeAdmission,
    commitVitals,
    assignMedication,
    updateMedication,
    removeMedication,
    recordAdministration,
    recordFluidEntry,
    deleteFluidEntry,
    authorizeDischarge,
    generateDischargeInvoice,
    saveClinicalNotes,
    updateWardConfig,
    updateBedStatus,
    addWard,
    deleteWard,
    getBedPrice,
    setState,
  };
}
