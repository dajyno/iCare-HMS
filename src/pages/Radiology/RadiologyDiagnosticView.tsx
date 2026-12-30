import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/src/context/AuthContext";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import { isDiagnosticPaymentCleared } from "@/src/lib/inpatientDiagnostics";
import { logAudit } from "@/src/lib/auditLogger";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
} from "@/components/ui/detail-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Save,
  Loader2,
  FileText,
  Stethoscope,
  Calendar,
  User,
  CheckCircle2,
  DollarSign,
  Printer,
} from "lucide-react";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { format } from "date-fns";
import { toast } from "sonner";

const statusConfig: Record<string, { label: string; bg: string; text: string }> = {
  Requested: { label: "Requested", bg: "bg-purple-50", text: "text-purple-700" },
  InProgress: { label: "In Progress", bg: "bg-amber-50", text: "text-amber-700" },
  Completed: { label: "Completed", bg: "bg-blue-50", text: "text-blue-700" },
  Cancelled: { label: "Cancelled", bg: "bg-red-50", text: "text-red-700" },
};

const StatusBadge = ({ status }: { status: string }) => {
  const cfg = statusConfig[status] ?? statusConfig.Requested;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${cfg.bg} ${cfg.text}`}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: "currentColor" }} />
      {cfg.label}
    </span>
  );
};

const RadiologyDiagnosticView = ({
  requests,
  open,
  onClose,
}: {
  requests: any[];
  open: boolean;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const allCompleted = requests.every((r: any) => r.status === "Completed");
  const { settings } = useGlobalSettings();
  const { user } = useAuth();
  const isPaid = requests.every((r: any) => r.paymentStatus === "Paid");
  const isPaymentCleared = requests.every((r: any) =>
    isDiagnosticPaymentCleared(r)
  );
  const hasInpatientOrder = requests.some(
    (r: any) => !!(r.admissionId || r.admission_id)
  );

  const [findingsMap, setFindingsMap] = useState<Record<string, string>>({});
  const [conclusionMap, setConclusionMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) {
      setFindingsMap({});
      setConclusionMap({});
    }
  }, [open]);

  const { data: existingResults } = useQuery({
    queryKey: ["radiology-results-batch", requests.map((r: any) => r.id).sort().join(",")],
    queryFn: async () => {
      const ids = requests.map((r: any) => r.id);
      const { data, error } = await supabase
        .from("radiology_results")
        .select("*")
        .in("request_id", ids);
      if (error) throw error;
      const mapped = (toCamel(data) as any[]).reduce((acc: Record<string, any>, r: any) => {
        acc[r.requestId] = r;
        return acc;
      }, {});
      return mapped;
    },
    enabled: open && requests.length > 0,
  });

  useEffect(() => {
    if (existingResults && open) {
      setFindingsMap((prev) => {
        const next = { ...prev };
        for (const req of requests) {
          const existing = existingResults[req.id];
          if (existing?.findings) next[req.id] = existing.findings;
        }
        return next;
      });
      setConclusionMap((prev) => {
        const next = { ...prev };
        for (const req of requests) {
          const existing = existingResults[req.id];
          if (existing?.conclusion) next[req.id] = existing.conclusion;
        }
        return next;
      });
    }
  }, [existingResults, open]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      for (const req of requests) {
        const findings = findingsMap[req.id]?.trim() ?? "";
        const conclusion = conclusionMap[req.id]?.trim() ?? "";
        const existing = existingResults?.[req.id];

        if (existing) {
          const { error } = await supabase
            .from("radiology_results")
            .update({
              findings,
              conclusion,
              technician_id: user?.id ?? null,
              radiologist_id: user?.id ?? null,
            })
            .eq("id", existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("radiology_results").insert({
            request_id: req.id,
            patient_id: req.patientId,
            findings,
            conclusion,
            technician_id: user?.id ?? null,
            radiologist_id: user?.id ?? null,
          });
          if (error) throw error;
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-results-batch"] });
      queryClient.invalidateQueries({ queryKey: ["inpatient-diagnostics"] });
      onClose();
    },
    onError: (err) => {
      toast.error("Save failed: " + err.message);
    },
  });

  const completeMutation = useMutation({
    mutationFn: async () => {
      for (const req of requests) {
        const findings = findingsMap[req.id]?.trim() ?? "";
        const conclusion = conclusionMap[req.id]?.trim() ?? "";
        const existing = existingResults?.[req.id];

        if (existing) {
          const { error } = await supabase
            .from("radiology_results")
            .update({
              findings,
              conclusion,
              technician_id: user?.id ?? null,
              radiologist_id: user?.id ?? null,
            })
            .eq("id", existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("radiology_results").insert({
            request_id: req.id,
            patient_id: req.patientId,
            findings,
            conclusion,
            technician_id: user?.id ?? null,
            radiologist_id: user?.id ?? null,
          });
          if (error) throw error;
        }
        const { error: updateError } = await supabase
          .from("radiology_requests")
          .update({ status: "Completed" })
          .eq("id", req.id);
        if (updateError) throw updateError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-results-batch"] });
      queryClient.invalidateQueries({ queryKey: ["inpatient-diagnostics"] });
      requests.forEach((req) => logAudit("Completed radiology report", "RadiologyRequest", req.id));
      onClose();
    },
    onError: (err) => {
      toast.error("Complete failed: " + err.message);
    },
  });

  const handleSave = useCallback(() => {
    saveMutation.mutate();
  }, [saveMutation]);

  const handleComplete = useCallback(() => {
    completeMutation.mutate();
  }, [completeMutation]);

  const handlePrint = useCallback(() => {
    if (!requests.length) return;
    const hospitalName = settings.hospitalName;
    const firstReq = requests[0];
    const patientName = firstReq?.patient
      ? `${firstReq.patient.firstName ?? ""} ${firstReq.patient.lastName ?? ""}`.trim()
      : "—";
    const patientId = firstReq?.patient?.patientId ?? "—";
    const requestedDate = firstReq?.createdAt
      ? format(new Date(firstReq.createdAt), "MMM dd, yyyy HH:mm")
      : "—";

    const examsHtml = requests.map((req: any, idx: number) => {
      const existing = existingResults?.[req.id];
      const findings = existing?.findings?.trim() || "No findings recorded.";
      const conclusion = existing?.conclusion?.trim() || "No conclusion recorded.";

      return `
        <div class="exam-section">
          <div class="exam-header">${idx + 1}. ${req.exam?.name ?? "Examination"}</div>
          <hr class="thin-divider" />
          <div class="section-label">Observation / Findings</div>
          <div class="section-value-plain">${findings}</div>
          <div class="section-label">Conclusion / Recommendations</div>
          <div class="section-value-plain">${conclusion}</div>
        </div>
      `;
    }).join("<hr class=\"divider\" />");

    const total = requests.reduce((sum: number, req: any) => sum + Number(req.exam?.price ?? 0), 0);

    const printWindow = window.open("", "_blank");
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Radiology Report - ${hospitalName}</title>
        <style>
          body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 40px; color: #1e293b; }
          .hospital-name { text-align: center; font-size: 22px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
          .title { text-align: center; font-size: 16px; font-weight: 600; color: #005EB8; margin-bottom: 6px; }
          .divider { border: none; border-top: 2px solid #e2e8f0; margin: 16px 0; }
          .thin-divider { border: none; border-top: 1px solid #e2e8f0; margin: 8px 0; }
          .meta-row { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
          .meta-label { color: #64748b; }
          .meta-value { font-weight: 600; }
          .exam-section { margin-top: 4px; }
          .exam-header { font-size: 15px; font-weight: 700; color: #005EB8; }
          .section-label { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 12px; margin-bottom: 3px; }
          .section-value-plain { font-size: 14px; line-height: 1.6; white-space: pre-wrap; }
          .footer { margin-top: 32px; text-align: center; font-size: 11px; color: #94a3b8; }
          .amount { font-size: 15px; font-weight: 700; font-family: 'Courier New', monospace; }
          @media print { body { padding: 20px; } }
        </style>
      </head>
      <body>
        <div class="hospital-name">${hospitalName}</div>
        <div class="title">Radiology Report</div>
        <hr class="divider" />
        <div class="meta-row"><span class="meta-label">Patient:</span><span class="meta-value">${patientName}</span></div>
        <div class="meta-row"><span class="meta-label">Patient ID:</span><span class="meta-value">${patientId}</span></div>
        <div class="meta-row"><span class="meta-label">Requested:</span><span class="meta-value">${requestedDate}</span></div>
        <div class="meta-row"><span class="meta-label">Total Examinations:</span><span class="meta-value">${requests.length}</span></div>
        <hr class="divider" />
        ${examsHtml}
        <hr class="divider" />
        <div style="text-align:right; font-size:14px; margin-top:8px;">
          <span class="meta-label">Total:</span> <span class="amount">₦${total.toFixed(2)}</span>
        </div>
        <div class="footer">This is a system-generated report from ${hospitalName}</div>
      </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 300);
  }, [requests, existingResults]);

  const first = requests[0];
  const patientName = first?.patient
    ? `${first.patient.firstName ?? ""} ${first.patient.lastName ?? ""}`.trim() || "Radiology Report"
    : "Radiology Report";
  const initials =
    `${first?.patient?.firstName?.[0] ?? ""}${first?.patient?.lastName?.[0] ?? ""}` || "RX";
  const folderNo = first?.folderNo ?? first?.patient?.patientId ?? null;
  const overallStatus = allCompleted
    ? "Completed"
    : requests.every((r: any) => r.status === "Cancelled")
      ? "Cancelled"
      : requests.some((r: any) => r.status === "InProgress" || r.status === "Completed")
        ? "InProgress"
        : "Requested";
  const totalPrice = requests.reduce(
    (sum: number, req: any) => sum + Number(req.exam?.price ?? 0),
    0
  );

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DetailDialogContent size="xl">
        <DetailDialogHeader
          leading={
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
              {initials}
            </div>
          }
          title={patientName}
          subtitle={
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {folderNo && (
                <span className="font-mono text-[11px] text-slate-500">
                  Folder No: {folderNo}
                </span>
              )}
              {first?.createdAt && (
                <>
                  <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
                  <span>{format(new Date(first.createdAt), "MMM dd, yyyy h:mm a")}</span>
                </>
              )}
              <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
              <span>
                {requests.length} examination{requests.length !== 1 ? "s" : ""}
              </span>
            </div>
          }
          badge={
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={overallStatus} />
              {hasInpatientOrder && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    isPaid
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-sky-200 bg-sky-50 text-sky-700"
                  }`}
                >
                  {isPaid ? "Paid" : "Billed at Discharge"}
                </span>
              )}
            </div>
          }
        />

        <DetailDialogBody className="space-y-4">
          {!isPaymentCleared && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-200">
                <span className="text-xs font-bold text-amber-700">!</span>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-amber-800">UNPAID — Awaiting Payment</p>
                <p className="mt-0.5 text-xs leading-relaxed text-amber-700">
                  Examination cannot be completed until payment is confirmed by the billing department.
                </p>
              </div>
            </div>
          )}

          {hasInpatientOrder && !isPaid && (
            <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3.5">
              <DollarSign className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-sky-800">INPATIENT — Billed at Discharge</p>
                <p className="mt-0.5 text-xs leading-relaxed text-sky-700">
                  Inpatient order — billed on the discharge invoice. Report entry and completion can proceed now.
                </p>
              </div>
            </div>
          )}

          {requests.map((req: any, idx: number) => (
            <div
              key={req.id}
              className="overflow-hidden rounded-xl border border-slate-200/80 bg-white"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-600">
                    {idx + 1}
                  </span>
                  <h3 className="break-words text-sm font-bold text-slate-900">
                    {req.exam?.name ?? "Examination"}
                  </h3>
                </div>
                <StatusBadge status={req.status} />
              </div>
              <div className="space-y-4 p-4">
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Observation / Findings
                  </Label>
                  {allCompleted ? (
                    <p className="whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-slate-800">
                      {findingsMap[req.id] || "No findings recorded."}
                    </p>
                  ) : (
                    <Textarea
                      value={findingsMap[req.id] ?? ""}
                      onChange={(e) =>
                        setFindingsMap((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="Enter radiological findings / observations..."
                      className="min-h-[80px] text-sm leading-relaxed sm:min-h-[100px]"
                    />
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Conclusion / Recommendations
                  </Label>
                  {allCompleted ? (
                    <p className="whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-slate-800">
                      {conclusionMap[req.id] || "No conclusion recorded."}
                    </p>
                  ) : (
                    <Textarea
                      value={conclusionMap[req.id] ?? ""}
                      onChange={(e) =>
                        setConclusionMap((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="Enter conclusion and recommendations..."
                      className="min-h-[80px] text-sm leading-relaxed sm:min-h-[100px]"
                    />
                  )}
                </div>
              </div>
            </div>
          ))}

          <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <DollarSign className="h-4 w-4 text-slate-400" />
              <span className="text-sm font-semibold text-slate-900">
                ₦{totalPrice.toFixed(2)}
              </span>
              <span className="text-[11px] text-slate-400">·</span>
              <span className="text-xs text-slate-500">
                {requests.length} examination{requests.length !== 1 ? "s" : ""}
              </span>
            </div>
            <div className="mt-3 flex flex-col gap-2 border-t border-slate-200/70 pt-3 text-xs sm:flex-row sm:flex-wrap sm:gap-x-6">
              <div className="flex min-w-0 items-start gap-2">
                <Stethoscope className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="break-words">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Performed By:
                  </span>{" "}
                  <span className="font-medium text-slate-900">
                    {user?.fullName ?? "—"}
                  </span>
                </span>
              </div>
              <div className="flex min-w-0 items-start gap-2">
                <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="break-words">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Interpreted By:
                  </span>{" "}
                  <span className="font-medium text-slate-900">
                    {user?.fullName ?? "—"}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </DetailDialogBody>

        <DetailDialogFooter>
          {allCompleted ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-10 w-full gap-1.5 px-4 text-xs font-semibold sm:w-auto"
                onClick={handlePrint}
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-10 w-full px-4 text-xs font-semibold sm:w-auto"
                onClick={onClose}
              >
                Close
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-10 w-full gap-1.5 px-4 text-xs font-semibold sm:w-auto"
                onClick={handleSave}
                disabled={saveMutation.isPending || !isPaymentCleared}
                title={!isPaymentCleared ? "Cannot save results until payment is confirmed" : undefined}
              >
                <Save className="h-3.5 w-3.5" />
                {saveMutation.isPending ? "Saving..." : "Save Draft"}
              </Button>
              <Button
                size="sm"
                className="h-10 w-full gap-2 bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700 sm:w-auto"
                onClick={handleComplete}
                disabled={completeMutation.isPending || !isPaymentCleared}
                title={!isPaymentCleared ? "Cannot complete until payment is confirmed" : undefined}
              >
                {completeMutation.isPending ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Processing...
                  </span>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Complete All
                  </>
                )}
              </Button>
            </>
          )}
        </DetailDialogFooter>
      </DetailDialogContent>
    </Dialog>
  );
};

export default RadiologyDiagnosticView;
