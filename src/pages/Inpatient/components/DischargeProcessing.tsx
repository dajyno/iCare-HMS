import { useState, useMemo, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  FileText,
  Calculator,
  ArrowRight,
  Loader2,
  Receipt,
  Bed,
  Pill,
  FlaskConical,
  Scan,
  StickyNote,
  CreditCard,
  CheckCircle,
  AlertCircle,
  ListChecks,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { supabase } from "@/src/lib/supabase";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import {
  computeTotalWithVat,
  computeVatAmount,
} from "../../Billing/billingTypes";
import {
  buildMedicationChargeLinesFromSchedule,
  computeDaysAdmitted,
  isMissingInpatientIntegrationError,
  loadInpatientMedicationCharges,
  type DispensedMedicationLine,
} from "../inpatientPharmacy";
import { loadInpatientDiagnosticCharges } from "@/src/lib/inpatientDiagnostics";
import type { ActiveAdmission } from "../inpatientTypes";

interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
}

interface MedicationChargesState {
  lines: DispensedMedicationLine[];
  source: "dispensing-log" | "mar";
  loading: boolean;
}

const formatNaira = (value: number) =>
  `₦${Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const SectionCard = ({
  step,
  icon,
  title,
  description,
  headerRight,
  children,
}: {
  step: number;
  icon: ReactNode;
  title: string;
  description?: string;
  headerRight?: ReactNode;
  children: ReactNode;
}) => (
  <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="mb-4 flex items-start gap-3">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
        {step}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
          {icon}
          {title}
        </h3>
        {description && (
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            {description}
          </p>
        )}
      </div>
      {headerRight && <div className="shrink-0">{headerRight}</div>}
    </div>
    {children}
  </section>
);

const DischargeProcessing = ({
  admission,
  onAuthorizeDischarge,
  onGenerateInvoice,
  onSaveClinicalNotes,
  onInvoicePaid,
  onInvoiceRecovered,
  getBedPrice,
}: {
  admission: ActiveAdmission;
  onAuthorizeDischarge: (summary: string) => Promise<void> | void;
  onGenerateInvoice: () => Promise<{ invoiceNumber: string } | null>;
  onSaveClinicalNotes?: (
    notes: string
  ) => Promise<{ success: boolean; error?: string } | void> | void;
  onInvoicePaid?: (admissionId: string) => void;
  onInvoiceRecovered?: (
    admissionId: string,
    invoiceId: string,
    paid: boolean
  ) => void;
  getBedPrice?: (wardCode: string, bedNo: string) => number;
}) => {
  const { settings } = useGlobalSettings();
  const [summary, setSummary] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState(
    admission.clinicalNotes || ""
  );
  const [authorizing, setAuthorizing] = useState(false);
  const [generatingInvoice, setGeneratingInvoice] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [showInvoiceDialog, setShowInvoiceDialog] = useState(false);
  const [showDischargeSuccess, setShowDischargeSuccess] = useState(false);
  const [lastInvoiceNumber, setLastInvoiceNumber] = useState("");
  const [checklist, setChecklist] = useState<ChecklistItem[]>([
    { id: "chart", label: "Medical chart reconciled", checked: false },
    { id: "labs", label: "All laboratory results reviewed", checked: false },
    { id: "meds", label: "Medication course completed", checked: false },
    { id: "notes", label: "Clinical discharge notes prepared", checked: false },
  ]);

  const savedClinicalNotes = admission.clinicalNotes || "";
  useEffect(() => {
    setClinicalNotes(savedClinicalNotes);
  }, [admission.admissionId, savedClinicalNotes]);

  useEffect(() => {
    // Reset per-admission local state when the workspace switches patients.
    setSummary("");
    setChecklist([
      { id: "chart", label: "Medical chart reconciled", checked: false },
      { id: "labs", label: "All laboratory results reviewed", checked: false },
      { id: "meds", label: "Medication course completed", checked: false },
      { id: "notes", label: "Clinical discharge notes prepared", checked: false },
    ]);
    setShowInvoiceDialog(false);
    setShowDischargeSuccess(false);
  }, [admission.admissionId]);

  const toggleChecklist = (id: string) => {
    setChecklist((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, checked: !item.checked } : item
      )
    );
  };

  const allChecked = checklist.every((c) => c.checked);
  const completedChecks = checklist.filter((c) => c.checked).length;

  // Medication charges come from the dispensing log when available so the
  // preview matches the itemized invoice that will be generated.
  const fallbackMedLines = useMemo(
    () => buildMedicationChargeLinesFromSchedule(admission.medicationSchedule),
    [admission.medicationSchedule]
  );
  const [medCharges, setMedCharges] = useState<MedicationChargesState>(() => ({
    lines: fallbackMedLines,
    source: "mar",
    loading: true,
  }));

  useEffect(() => {
    let cancelled = false;
    setMedCharges((prev) => ({
      lines: fallbackMedLines,
      source: prev.source,
      loading: true,
    }));
    loadInpatientMedicationCharges(
      admission.admissionId,
      admission.medicationSchedule
    )
      .then((result) => {
        if (cancelled) return;
        setMedCharges({
          lines: result.lines,
          source: result.source,
          loading: false,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setMedCharges({
          lines: fallbackMedLines,
          source: "mar",
          loading: false,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [admission.admissionId, admission.medicationSchedule, fallbackMedLines]);

  const {
    data: diagnostics,
    isLoading: diagnosticsLoading,
  } = useQuery({
    queryKey: ["inpatient-diagnostics", admission.admissionId],
    queryFn: () => loadInpatientDiagnosticCharges(admission.admissionId),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
  const diagnosticsAvailable = diagnostics?.available !== false;
  const diagnosticLines = useMemo(
    () => (diagnostics?.available ? diagnostics.lines : []),
    [diagnostics]
  );
  const diagnosticPendingCount = diagnostics?.pendingCount ?? 0;

  const billingBreakdown = useMemo(() => {
    const days = computeDaysAdmitted(
      admission.admissionDate,
      admission.dischargeDate
    );
    const bedRate = getBedPrice
      ? getBedPrice(admission.wardCode, admission.bedNo)
      : 2500;
    const bedStayCost = days * bedRate;
    const medDetails = medCharges.lines;
    const medCost = medDetails.reduce((sum, d) => sum + d.total, 0);
    const diagDetails = diagnosticLines;
    const diagnosticsCost = diagDetails.reduce((sum, d) => sum + d.total, 0);
    const subtotal = bedStayCost + medCost + diagnosticsCost;
    const vatAmount = computeVatAmount(
      subtotal,
      settings.vatPercentage,
      settings.vatEnabled
    );
    const total = computeTotalWithVat(
      subtotal,
      settings.vatPercentage,
      settings.vatEnabled
    );
    return {
      days,
      bedRate,
      bedStayCost,
      medDetails,
      medCost,
      diagDetails,
      diagnosticsCost,
      subtotal,
      vatAmount,
      total,
    };
  }, [
    admission.admissionDate,
    admission.dischargeDate,
    admission.wardCode,
    admission.bedNo,
    medCharges.lines,
    diagnosticLines,
    getBedPrice,
    settings.vatPercentage,
    settings.vatEnabled,
  ]);

  // Recover invoice ID if it was lost from state. Prefer the admission-scoped
  // lookup so another admission's invoice for the same patient is never reused.
  useEffect(() => {
    if (admission.dischargeInvoiceId || admission.careStatus === "Discharged")
      return;

    let cancelled = false;
    const recoverInvoice = async () => {
      const patientId = admission.patient.patientId;
      let usedLegacyLookup = false;

      try {
        const { data, error } = await (supabase as any)
          .from("invoices")
          .select("id, status")
          .eq("admission_id", admission.admissionId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (cancelled) return;
        if (!error && data?.id) {
          onInvoiceRecovered?.(
            admission.admissionId,
            data.id,
            data.status === "Paid"
          );
          return;
        }
        if (error) {
          if (isMissingInpatientIntegrationError(error)) {
            usedLegacyLookup = true;
          } else {
            console.warn(
              "[discharge] Invoice lookup by admission failed:",
              error
            );
          }
        }
      } catch (err) {
        console.warn("[discharge] Invoice recovery exception:", err);
      }

      if (cancelled) return;

      // Only fall back to the old patient-level lookup when the schema does not
      // have invoices.admission_id yet.
      if (usedLegacyLookup && patientId) {
        try {
          const { data: legacyInvoices } = await (supabase as any)
            .from("invoices")
            .select("id, status")
            .eq("patient_id", patientId)
            .eq("source_type", "Inpatient")
            .order("created_at", { ascending: false })
            .limit(1);
          if (!cancelled && legacyInvoices?.[0]) {
            const inv = legacyInvoices[0];
            onInvoiceRecovered?.(
              admission.admissionId,
              inv.id,
              inv.status === "Paid"
            );
            return;
          }
        } catch {
          /* ignore */
        }
      }

      // Local billing fallback. Match by admission when the record carries one.
      if (usedLegacyLookup) {
        try {
          const raw = localStorage.getItem("icare_billing_local");
          if (raw) {
            const localInvoices = JSON.parse(raw);
            if (Array.isArray(localInvoices)) {
              const match = localInvoices.find(
                (inv: any) =>
                  inv.admissionId === admission.admissionId ||
                  inv.admission_id === admission.admissionId ||
                  (usedLegacyLookup &&
                    inv.patientId === patientId &&
                    inv.sourceType === "Inpatient" &&
                    !inv.admissionId &&
                    !inv.admission_id)
              );
              if (!cancelled && match) {
                onInvoiceRecovered?.(
                  admission.admissionId,
                  match.id,
                  match.status === "Paid"
                );
              }
            }
          }
        } catch {
          /* ignore */
        }
      } else {
        try {
          const raw = localStorage.getItem("icare_billing_local");
          if (raw) {
            const localInvoices = JSON.parse(raw);
            if (Array.isArray(localInvoices)) {
              const match = localInvoices.find(
                (inv: any) =>
                  inv.admissionId === admission.admissionId ||
                  inv.admission_id === admission.admissionId
              );
              if (!cancelled && match) {
                onInvoiceRecovered?.(
                  admission.admissionId,
                  match.id,
                  match.status === "Paid"
                );
              }
            }
          }
        } catch {
          /* ignore */
        }
      }
    };

    void recoverInvoice();
    return () => {
      cancelled = true;
    };
  }, [
    admission.dischargeInvoiceId,
    admission.careStatus,
    admission.admissionId,
    admission.patient.patientId,
    onInvoiceRecovered,
  ]);

  // Check invoice payment status (both Supabase and localStorage)
  useEffect(() => {
    if (
      !admission.dischargeInvoiceId ||
      admission.dischargeInvoicePaid ||
      admission.careStatus === "Discharged"
    )
      return;

    let cancelled = false;
    const checkPayment = async () => {
      // Check Supabase
      const { data } = (await (supabase as any)
        .from("invoices")
        .select("status")
        .eq("id", admission.dischargeInvoiceId)
        .single()) as { data: { status: string } | null };
      if (!cancelled && data?.status === "Paid") {
        onInvoicePaid?.(admission.admissionId);
        return;
      }

      // Check localStorage fallback from billing module
      try {
        const raw = localStorage.getItem("icare_billing_local");
        if (raw) {
          const localInvoices = JSON.parse(raw);
          const match = Array.isArray(localInvoices)
            ? localInvoices.find(
                (inv: any) => inv.id === admission.dischargeInvoiceId
              )
            : null;
          if (!cancelled && match?.status === "Paid") {
            onInvoicePaid?.(admission.admissionId);
          }
        }
      } catch {
        /* ignore */
      }
    };

    void checkPayment();
    const interval = setInterval(checkPayment, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    admission.dischargeInvoiceId,
    admission.dischargeInvoicePaid,
    admission.careStatus,
    admission.admissionId,
    onInvoicePaid,
  ]);

  const invoicePaid = admission.dischargeInvoicePaid === true;
  const hasInvoice = !!admission.dischargeInvoiceId;

  const handleSaveClinicalNotes = async () => {
    if (!onSaveClinicalNotes || savingNotes) return;
    setSavingNotes(true);
    try {
      const result = await onSaveClinicalNotes(clinicalNotes);
      if (result && result.success === false) {
        toast.error(result.error || "Failed to save clinical notes.");
        return;
      }
      setChecklist((prev) =>
        prev.map((item) =>
          item.id === "notes" ? { ...item, checked: true } : item
        )
      );
      toast.success("Clinical notes saved");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save clinical notes.");
    } finally {
      setSavingNotes(false);
    }
  };

  const handleGenerateInvoice = async () => {
    if (generatingInvoice) return;
    setGeneratingInvoice(true);
    try {
      const result = await onGenerateInvoice();
      if (result) {
        setLastInvoiceNumber(result.invoiceNumber);
        setShowInvoiceDialog(true);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate invoice.");
    } finally {
      setGeneratingInvoice(false);
    }
  };

  const handleAuthorize = async () => {
    if (!allChecked || !summary.trim() || authorizing) return;
    setAuthorizing(true);
    try {
      await onAuthorizeDischarge(summary.trim());
      setShowDischargeSuccess(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to authorize discharge.");
    } finally {
      setAuthorizing(false);
    }
  };

  let dischargeDisabledReason = "";
  if (!allChecked) dischargeDisabledReason = "Complete all checklist items";
  else if (!summary.trim()) dischargeDisabledReason = "Write a discharge summary";
  else if (!hasInvoice) dischargeDisabledReason = "Generate an invoice first";
  else if (!invoicePaid)
    dischargeDisabledReason =
      "Invoice not yet paid — direct patient to billing counter";
  const dischargeDisabled =
    !!dischargeDisabledReason ||
    authorizing ||
    admission.careStatus === "Discharged";

  const totalMedUnits = billingBreakdown.medDetails.reduce(
    (sum, line) => sum + line.quantity,
    0
  );

  const autoStatuses = [
    {
      label: "Vitals",
      value:
        admission.vitalsHistory.length > 0
          ? `${admission.vitalsHistory.length} record${admission.vitalsHistory.length === 1 ? "" : "s"} charted`
          : "No vitals recorded",
      tone:
        admission.vitalsHistory.length > 0
          ? "good"
          : ("warn" as "good" | "warn" | "neutral"),
    },
    {
      label: "Medications",
      value: medCharges.loading
        ? "Syncing dispensing log..."
        : billingBreakdown.medDetails.length > 0
          ? `${totalMedUnits} unit${totalMedUnits === 1 ? "" : "s"} dispensed (${medCharges.source === "dispensing-log" ? "dispensing log" : "MAR"})`
          : "No doses recorded",
      tone:
        billingBreakdown.medDetails.length > 0
          ? "good"
          : ("neutral" as "good" | "warn" | "neutral"),
    },
    {
      label: "Tests",
      value: diagnosticsLoading
        ? "Syncing diagnostics..."
        : !diagnosticsAvailable
          ? "Diagnostics integration unavailable"
          : `${diagnostics?.performedCount ?? 0} performed · ${diagnosticPendingCount} pending`,
      tone: diagnosticsLoading
        ? "warn"
        : !diagnosticsAvailable
          ? "neutral"
          : diagnosticPendingCount > 0
            ? "warn"
            : (diagnostics?.performedCount ?? 0) > 0
              ? "good"
              : "neutral",
    },
    {
      label: "Summary",
      value: summary.trim() ? "Discharge summary written" : "Not written yet",
      tone: summary.trim() ? "good" : ("warn" as "good" | "warn" | "neutral"),
    },
    {
      label: "Invoice",
      value: invoicePaid
        ? "Paid"
        : hasInvoice
          ? "Generated — awaiting payment"
          : "Not generated",
      tone: invoicePaid
        ? "good"
        : hasInvoice
          ? "warn"
          : ("neutral" as "good" | "warn" | "neutral"),
    },
  ];

  return (
    <div className="relative max-w-3xl space-y-4">
      {/* Invoice Generated Dialog */}
      <Dialog
        open={showInvoiceDialog}
        onOpenChange={(o) => {
          if (!o) setShowInvoiceDialog(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="mb-2 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              </div>
              <DialogTitle>Invoice Generated</DialogTitle>
            </div>
            <DialogDescription className="space-y-2 pt-2 text-sm text-slate-600">
              <p>
                Invoice{" "}
                <span className="font-bold text-slate-900">
                  #{lastInvoiceNumber}
                </span>{" "}
                has been created successfully.
              </p>
              <p>
                Please direct the patient to the billing counter to complete
                payment. Discharge can proceed once the invoice is marked as
                paid.
              </p>
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>

      {/* Discharge Success Dialog */}
      <Dialog
        open={showDischargeSuccess}
        onOpenChange={(o) => {
          if (!o) setShowDischargeSuccess(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="mb-2 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-sky-100">
                <CheckCircle className="h-5 w-5 text-sky-600" />
              </div>
              <DialogTitle>Discharge Complete</DialogTitle>
            </div>
            <DialogDescription className="space-y-2 pt-2 text-sm text-slate-600">
              <p>
                Patient{" "}
                <span className="font-semibold text-slate-900">
                  {admission.patient.name}
                </span>{" "}
                has been successfully discharged.
              </p>
              <p>
                Bed{" "}
                <span className="font-semibold text-slate-900">
                  {admission.bedNo}
                </span>{" "}
                in {admission.wardCode} is now available.
              </p>
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>

      {/* 1. Checklist */}
      <SectionCard
        step={1}
        icon={<ListChecks className="h-4 w-4 text-emerald-600" />}
        title="Discharge Checklist"
        description="Confirm each item before authorizing discharge. Automatic statuses below update as the record is completed."
        headerRight={
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
            {completedChecks}/{checklist.length} done
          </span>
        }
      >
        <div className="space-y-1">
          {checklist.map((item) => (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              onClick={() => toggleChecklist(item.id)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-50"
            >
              {item.checked ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-slate-300" />
              )}
              <span
                className={cn(
                  "text-sm",
                  item.checked ? "text-slate-700" : "text-slate-500"
                )}
              >
                {item.label}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-4 border-t border-slate-100 pt-3">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Automatic status
          </p>
          <div className="flex flex-wrap gap-2">
            {autoStatuses.map((status) => (
              <span
                key={status.label}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                  status.tone === "good"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : status.tone === "warn"
                      ? "border-amber-200 bg-amber-50 text-amber-700"
                      : "border-slate-200 bg-slate-50 text-slate-500"
                )}
              >
                {status.tone === "good" ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : status.tone === "warn" ? (
                  <Clock className="h-3 w-3" />
                ) : (
                  <Circle className="h-3 w-3" />
                )}
                <span className="font-semibold">{status.label}:</span>{" "}
                {status.value}
              </span>
            ))}
          </div>
        </div>
      </SectionCard>

      {/* 2. Clinical notes */}
      <SectionCard
        step={2}
        icon={<StickyNote className="h-4 w-4 text-violet-600" />}
        title="Clinical Discharge Notes"
        description="Internal clinical observations from the admission — treatment response, progress, and instructions. Saved separately from the formal discharge summary below."
      >
        <Textarea
          value={clinicalNotes}
          onChange={(e) => setClinicalNotes(e.target.value)}
          placeholder="Write clinical observations, treatment response, and discharge instructions..."
          rows={4}
          className="text-sm"
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            {clinicalNotes.trim()
              ? `${clinicalNotes.trim().length} characters`
              : "No clinical notes entered"}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void handleSaveClinicalNotes()}
            disabled={
              savingNotes ||
              !onSaveClinicalNotes ||
              clinicalNotes === (admission.clinicalNotes || "")
            }
            className="gap-1.5 text-xs"
          >
            {savingNotes ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <StickyNote className="h-3.5 w-3.5" />
            )}
            {savingNotes ? "Saving..." : "Save Clinical Notes"}
          </Button>
        </div>
      </SectionCard>

      {/* 3. Billing */}
      <SectionCard
        step={3}
        icon={<Calculator className="h-4 w-4 text-sky-600" />}
        title="Billing Summary & Invoice"
        description="Itemized bed stay, administered medication, and performed laboratory/radiology charges. The generated invoice uses the same itemized calculation shown here."
        headerRight={
          invoicePaid ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" /> Paid
            </span>
          ) : hasInvoice ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
              <Clock className="h-3 w-3" /> Awaiting Payment
            </span>
          ) : null
        }
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2">
            <div className="flex min-w-0 items-start gap-2">
              <Bed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
              <span className="break-words text-sm text-slate-700">
                Bed Stay ({billingBreakdown.days} day
                {billingBreakdown.days === 1 ? "" : "s"} ×{" "}
                {formatNaira(billingBreakdown.bedRate)})
              </span>
            </div>
            <span className="shrink-0 text-sm font-mono font-bold text-slate-900">
              {formatNaira(billingBreakdown.bedStayCost)}
            </span>
          </div>

          <div className="space-y-1.5 rounded-lg bg-sky-50 px-3 py-2">
            <div className="mb-1.5 flex items-center gap-2">
              <Pill className="h-3.5 w-3.5 text-sky-600" />
              <span className="text-sm font-semibold text-slate-700">
                Administered Medications
              </span>
              {medCharges.loading && (
                <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Syncing...
                </span>
              )}
            </div>
            {billingBreakdown.medDetails.length === 0 ? (
              <div className="text-sm italic text-slate-500">
                No medications administered
              </div>
            ) : (
              billingBreakdown.medDetails.map((d) => (
                <div
                  key={d.key}
                  className="flex items-start justify-between gap-2 text-sm"
                >
                  <span className="min-w-0 break-words text-slate-600">
                    {d.name}{" "}
                    <span className="text-xs text-slate-400">
                      ({d.quantity} × {formatNaira(d.unitPrice)})
                    </span>
                  </span>
                  <span className="shrink-0 font-mono font-bold text-slate-900">
                    {formatNaira(d.total)}
                  </span>
                </div>
              ))
            )}
            <div className="flex items-center justify-between gap-2 border-t border-sky-200 pt-1 text-sm">
              <span className="font-semibold text-slate-700">
                Medications Total
              </span>
              <span className="shrink-0 font-mono font-bold text-slate-900">
                {formatNaira(billingBreakdown.medCost)}
              </span>
            </div>
            <p className="pt-0.5 text-[10px] leading-relaxed text-slate-400">
              {medCharges.source === "dispensing-log"
                ? "Based on doses recorded in the Dispensing Log."
                : "Based on medication administrations recorded in the MAR."}
            </p>
          </div>

          <div className="space-y-1.5 rounded-lg bg-sky-50 px-3 py-2">
            <div className="mb-1.5 flex items-center gap-2">
              <FlaskConical className="h-3.5 w-3.5 text-sky-600" />
              <span className="text-sm font-semibold text-slate-700">
                Laboratory & Radiology Tests
              </span>
              {diagnosticsLoading && (
                <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Syncing...
                </span>
              )}
            </div>
            {!diagnosticsAvailable && !diagnosticsLoading ? (
              <div className="text-xs italic text-slate-500">
                Inpatient diagnostics integration is not enabled in this database.
              </div>
            ) : billingBreakdown.diagDetails.length === 0 ? (
              <div className="text-sm italic text-slate-500">
                No tests performed during this admission
              </div>
            ) : (
              billingBreakdown.diagDetails.map((line) => (
                <div
                  key={line.key}
                  className="flex items-start justify-between gap-2 text-sm"
                >
                  <span className="flex min-w-0 items-start gap-1.5 break-words text-slate-600">
                    {line.kind === "lab" ? (
                      <FlaskConical className="mt-0.5 h-3 w-3 shrink-0 text-sky-600" />
                    ) : (
                      <Scan className="mt-0.5 h-3 w-3 shrink-0 text-indigo-600" />
                    )}
                    <span className="min-w-0">
                      {line.name}{" "}
                      <span className="text-xs text-slate-400">
                        ({line.kind === "lab" ? "Laboratory" : "Radiology"})
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 font-mono font-bold text-slate-900">
                    {formatNaira(line.total)}
                  </span>
                </div>
              ))
            )}
            {diagnosticsAvailable && billingBreakdown.diagDetails.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-t border-sky-200 pt-1 text-sm">
                <span className="font-semibold text-slate-700">Tests Total</span>
                <span className="shrink-0 font-mono font-bold text-slate-900">
                  {formatNaira(billingBreakdown.diagnosticsCost)}
                </span>
              </div>
            )}
            {diagnosticsAvailable && diagnosticPendingCount > 0 && (
              <p className="flex items-start gap-1.5 pt-1 text-[11px] font-medium leading-relaxed text-amber-700">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                {diagnosticPendingCount} pending test
                {diagnosticPendingCount === 1 ? " is" : "s are"} not billed. Complete
                or cancel {diagnosticPendingCount === 1 ? "it" : "them"} in the
                Tests tab before generating the invoice.
              </p>
            )}
            {diagnosticsAvailable && (
              <p className="pt-0.5 text-[10px] leading-relaxed text-slate-400">
                Only performed tests are charged. Pending orders remain unbilled
                until completed or cancelled.
              </p>
            )}
          </div>

          <div className="space-y-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
            <div className="flex items-center justify-between gap-2 text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono font-semibold">
                {formatNaira(billingBreakdown.subtotal)}
              </span>
            </div>
            {settings.vatEnabled && settings.vatPercentage > 0 && (
              <div className="flex items-center justify-between gap-2 text-slate-600">
                <span>VAT ({settings.vatPercentage}%)</span>
                <span className="font-mono font-semibold">
                  {formatNaira(billingBreakdown.vatAmount)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
              <span className="font-bold text-slate-800">Total Due</span>
              <span className="font-mono text-lg font-bold text-slate-900">
                {formatNaira(billingBreakdown.total)}
              </span>
            </div>
          </div>

          {billingBreakdown.total > 0 && (
            <div className="space-y-2 pt-2">
              <Button
                size="sm"
                onClick={() => void handleGenerateInvoice()}
                disabled={
                  generatingInvoice ||
                  medCharges.loading ||
                  diagnosticsLoading ||
                  diagnosticPendingCount > 0 ||
                  hasInvoice ||
                  admission.careStatus === "Discharged"
                }
                className={cn(
                  "w-full gap-1.5 text-xs font-semibold",
                  invoicePaid
                    ? "cursor-default bg-emerald-600 text-white"
                    : hasInvoice
                      ? "cursor-default bg-emerald-100 text-emerald-700 hover:bg-emerald-100"
                      : "bg-emerald-600 text-white hover:bg-emerald-700"
                )}
              >
                {generatingInvoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating
                    Invoice...
                  </>
                ) : (medCharges.loading || diagnosticsLoading) && !hasInvoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Syncing
                    Charges...
                  </>
                ) : invoicePaid ? (
                  <>
                    <CheckCircle className="h-3.5 w-3.5" /> Invoice Paid
                  </>
                ) : hasInvoice ? (
                  <>
                    <CheckCircle className="h-3.5 w-3.5" /> Invoice Generated
                  </>
                ) : (
                  <>
                    <CreditCard className="h-3.5 w-3.5" /> Generate Invoice
                  </>
                )}
              </Button>
              {diagnosticPendingCount > 0 && !hasInvoice && (
                <p className="flex items-center justify-center gap-1.5 text-[11px] font-medium text-amber-600">
                  <AlertCircle className="h-3 w-3" />
                  Resolve {diagnosticPendingCount} pending test
                  {diagnosticPendingCount === 1 ? "" : "s"} in the Tests tab to
                  generate the invoice.
                </p>
              )}
              {hasInvoice && !invoicePaid && admission.careStatus !== "Discharged" && (
                <p className="flex items-center justify-center gap-1.5 text-[11px] text-amber-600">
                  <Clock className="h-3 w-3" />
                  Waiting for payment confirmation — status auto-checks every 5
                  seconds.
                </p>
              )}
            </div>
          )}
        </div>
      </SectionCard>

      {/* 4. Discharge Summary */}
      <SectionCard
        step={4}
        icon={<FileText className="h-4 w-4 text-slate-600" />}
        title="Discharge Summary"
        description="The formal discharge summary shared with the patient and next care provider — diagnosis, treatment course, and follow-up plan. Required before discharge can be authorized."
      >
        <Textarea
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Write a comprehensive discharge summary including diagnosis, treatment course, and follow-up instructions..."
          rows={5}
          className="text-sm"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            {summary.trim()
              ? `${summary.trim().length} characters`
              : "Required to authorize discharge"}
          </span>
          {!summary.trim() && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600">
              <AlertCircle className="h-3 w-3" /> Summary needed
            </span>
          )}
        </div>
      </SectionCard>

      {/* Sticky action footer */}
      <div className="sticky bottom-0 z-20 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              <span className="font-semibold uppercase tracking-wider text-slate-500">
                Discharge readiness
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  allChecked ? "text-emerald-600" : "text-slate-500"
                )}
              >
                {allChecked ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <Circle className="h-3 w-3" />
                )}
                {completedChecks}/{checklist.length} checks
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  summary.trim() ? "text-emerald-600" : "text-slate-500"
                )}
              >
                {summary.trim() ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <Circle className="h-3 w-3" />
                )}
                Summary
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  invoicePaid
                    ? "text-emerald-600"
                    : hasInvoice
                      ? "text-amber-600"
                      : "text-slate-500"
                )}
              >
                {invoicePaid ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : hasInvoice ? (
                  <Clock className="h-3 w-3" />
                ) : (
                  <Circle className="h-3 w-3" />
                )}
                Invoice {invoicePaid ? "paid" : hasInvoice ? "unpaid" : "pending"}
              </span>
            </div>
            {dischargeDisabledReason && admission.careStatus !== "Discharged" && (
              <p className="flex items-center gap-1 text-xs text-amber-600">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
                {dischargeDisabledReason}
              </p>
            )}
            {admission.careStatus === "Discharged" && (
              <p className="flex items-center gap-1 text-xs font-medium text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Patient discharged
                {admission.dischargeDate
                  ? ` on ${new Date(admission.dischargeDate).toLocaleString()}`
                  : ""}
              </p>
            )}
          </div>
          <Button
            size="lg"
            disabled={dischargeDisabled}
            onClick={() => void handleAuthorize()}
            className="w-full shrink-0 gap-2 bg-sky-600 px-6 text-sm font-bold hover:bg-sky-700 sm:w-auto"
          >
            {authorizing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Processing Discharge...
              </>
            ) : admission.careStatus === "Discharged" ? (
              <>
                <CheckCircle2 className="h-4 w-4" />
                Already Discharged
              </>
            ) : (
              <>
                <Receipt className="h-4 w-4" />
                Authorize Discharge
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default DischargeProcessing;
