import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/src/lib/supabase";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
  DetailSection,
} from "@/components/ui/detail-dialog";
import { Button } from "@/components/ui/button";
import { Printer, Edit3, CalendarClock, FileText, User, FlaskConical } from "lucide-react";
import { format } from "date-fns";
import StatusBadge from "./StatusBadge";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";


const mapStatus = (dbStatus: string) => {
  const map: Record<string, string> = {
    Requested: "To Do",
    SampleCollected: "In Progress",
    InProgress: "In Progress",
    AwaitingValidation: "Waiting for Results",
    Completed: "Done",
    Cancelled: "Failed",
  };
  return map[dbStatus] ?? dbStatus;
};

const LabResultDialog = ({
  order,
  open,
  onClose,
  onEdit,
}: {
  order: any;
  open: boolean;
  onClose: () => void;
  onEdit: () => void;
}) => {
  const { data: result, isLoading: resultLoading } = useQuery({
    queryKey: ["lab-result", order?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lab_results")
        .select("*")
        .eq("request_id", order.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: open,
  });

  const { settings } = useGlobalSettings();

  const handlePrint = useCallback(() => {
    if (!order || !result) return;
    const hospitalName = settings.hospitalName;
    const orderId = `REQ-${order.id?.slice(-6)?.toUpperCase() ?? "—"}`;
    const patientName = order?.patient
      ? `${order.patient.firstName ?? ""} ${order.patient.lastName ?? ""}`.trim()
      : "—";
    const testName = order?.test?.name ?? "Lab Test";
    const resultValue = result.result_value ?? "—";
    const unit = result.unit ?? "—";
    const refRange = result.reference_range ?? null;
    const interpretation = result.interpretation
      ? result.interpretation.replace(/^\[ATTACHMENT:.+?\]\n?/, "")
      : null;
    const requestedDate = order?.createdAt
      ? format(new Date(order.createdAt), "MMM dd, yyyy HH:mm")
      : "—";
    const completedDate = result?.date
      ? format(new Date(result.date), "MMM dd, yyyy HH:mm")
      : "—";

    const printWindow = window.open("", "_blank");
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Lab Result - ${hospitalName}</title>
        <style>
          body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 40px; color: #1e293b; }
          .hospital-name { text-align: center; font-size: 22px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
          .title { text-align: center; font-size: 16px; font-weight: 600; color: #005EB8; margin-bottom: 6px; }
          .divider { border: none; border-top: 2px solid #e2e8f0; margin: 16px 0; }
          .meta-row { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
          .meta-label { color: #64748b; }
          .meta-value { font-weight: 600; }
          .section-label { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 14px; margin-bottom: 4px; }
          .section-value { font-size: 16px; font-weight: 700; font-family: 'Courier New', monospace; }
          .section-value-plain { font-size: 14px; }
          .footer { margin-top: 32px; text-align: center; font-size: 11px; color: #94a3b8; }
          .meta-grid { display: flex; gap: 32px; flex-wrap: wrap; }
          .meta-grid .col { flex: 1; min-width: 120px; }
          @media print { body { padding: 20px; } }
        </style>
      </head>
      <body>
        <div class="hospital-name">${hospitalName}</div>
        <div class="title">Laboratory Result</div>
        <hr class="divider" />
        <div class="meta-row"><span class="meta-label">Order:</span><span class="meta-value">${orderId}</span></div>
        <div class="meta-row"><span class="meta-label">Test:</span><span class="meta-value">${testName}</span></div>
        <div class="meta-row"><span class="meta-label">Patient:</span><span class="meta-value">${patientName}</span></div>
        <hr class="divider" />
        <div class="section-label">Result Value</div>
        <div class="section-value">${resultValue}</div>
        <div class="section-label">Unit</div>
        <div class="section-value-plain">${unit}</div>
        ${refRange ? `<div class="section-label">Reference Range</div><div class="section-value-plain">${refRange}</div>` : ""}
        ${interpretation ? `<div class="section-label">Interpretation</div><div class="section-value-plain">${interpretation}</div>` : ""}
        <hr class="divider" />
        <div class="meta-grid">
          <div class="col"><div class="meta-label">Requested</div><div class="meta-value" style="font-size:13px">${requestedDate}</div></div>
          <div class="col"><div class="meta-label">Completed</div><div class="meta-value" style="font-size:13px">${completedDate}</div></div>
        </div>
        <div class="footer">This is a system-generated report from ${hospitalName}</div>
      </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 300);
  }, [order, result]);

  const patient = order?.patient;
  const patientName =
    `${patient?.firstName ?? ""} ${patient?.lastName ?? ""}`.trim() || "Lab Result";
  const orderCode = `REQ-${order?.id?.slice(-6)?.toUpperCase() ?? "—"}`;
  const initials =
    `${patient?.firstName?.[0] ?? ""}${patient?.lastName?.[0] ?? ""}` || "LR";

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DetailDialogContent size="sm">
        <DetailDialogHeader
          leading={
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-xs font-bold text-sky-700">
              {initials}
            </div>
          }
          title={patientName}
          subtitle={
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-slate-700">
                {order?.test?.name ?? "Lab Test"}
              </span>
              <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
              <span className="font-mono text-[11px] text-slate-500">{orderCode}</span>
            </div>
          }
          badge={<StatusBadge status={mapStatus(order?.status)} />}
        />

        <DetailDialogBody className="space-y-5">
          {resultLoading ? (
            <div className="space-y-4 py-4">
              <Skeleton className="h-10 w-48" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Skeleton className="h-16 rounded-lg" />
                <Skeleton className="h-16 rounded-lg" />
              </div>
            </div>
          ) : result ? (
            <>
              <DetailSection
                title="Result"
                icon={<FlaskConical className="h-3.5 w-3.5 text-sky-500" />}
              >
                <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 p-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Result Value
                      </p>
                      <p className="break-words font-mono text-lg font-bold text-slate-900">
                        {result.result_value ?? "—"}
                      </p>
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Unit
                      </p>
                      <p className="break-words text-sm text-slate-700">
                        {result.unit ?? "—"}
                      </p>
                    </div>
                  </div>

                  {result.reference_range && (
                    <div className="mt-4 border-t border-slate-200/70 pt-3">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Reference Range
                      </p>
                      <p className="break-words text-sm text-slate-700">
                        {result.reference_range}
                      </p>
                    </div>
                  )}

                  {result.interpretation && (
                    <div className="mt-4 border-t border-slate-200/70 pt-3">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Interpretation
                      </p>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                        {result.interpretation.replace(/^\[ATTACHMENT:.+?\]\n?/, "") || "—"}
                      </p>
                    </div>
                  )}
                </div>
              </DetailSection>

              {result.interpretation?.startsWith("[ATTACHMENT:") && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  {(result as any).attachment_url ? (
                    <a
                      href={(result as any).attachment_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-w-0 items-center gap-2 text-[#005EB8] hover:underline"
                    >
                      <FileText className="h-4 w-4 shrink-0" />
                      <span className="break-words text-xs font-medium">
                        {result.interpretation.match(/\[ATTACHMENT:(.+?)\]/)?.[1] ?? "Attached file"}
                      </span>
                    </a>
                  ) : (
                    <>
                      <FileText className="h-4 w-4 shrink-0 text-[#005EB8]" />
                      <span className="break-words text-xs font-medium text-slate-700">
                        {result.interpretation.match(/\[ATTACHMENT:(.+?)\]/)?.[1] ?? "Attached file"}
                      </span>
                    </>
                  )}
                </div>
              )}

              <DetailSection title="Timestamps">
                <div className="space-y-2 rounded-xl border border-slate-200/70 bg-white p-3">
                  <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
                    <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      Requested: {order?.createdAt ? format(new Date(order.createdAt), "MMM dd, yyyy HH:mm") : "—"}
                      {order?.requestedByName && (
                        <>
                          <span className="mx-1 text-slate-300">·</span>
                          <User className="mr-1 inline h-3 w-3 text-slate-400" />
                          <span className="font-medium text-slate-600">{order.requestedByName}</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
                    <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      Completed: {result?.date ? format(new Date(result.date), "MMM dd, yyyy HH:mm") : "—"}
                      {order?.completedByName && (
                        <>
                          <span className="mx-1 text-slate-300">·</span>
                          <User className="mr-1 inline h-3 w-3 text-slate-400" />
                          <span className="font-medium text-slate-600">{order.completedByName}</span>
                        </>
                      )}
                    </span>
                  </div>
                  {(result as any)?.edited_at || (result as any)?.edited_by ? (
                    <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
                      <Edit3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="min-w-0 break-words">
                        Edited by{" "}
                        <span className="font-medium text-slate-700">
                          {(result as any)?.edited_by ?? "Lab Technician"}
                        </span>
                        {(result as any)?.edited_at && (
                          <span>
                            {" "}
                            on {format(new Date((result as any).edited_at), "MMM dd, yyyy HH:mm")}
                          </span>
                        )}
                      </span>
                    </div>
                  ) : null}
                </div>
              </DetailSection>
            </>
          ) : (
            <div className="py-8 text-center text-sm text-slate-400">
              No results recorded yet. Click Edit to add results.
            </div>
          )}
        </DetailDialogBody>

        <DetailDialogFooter>
          <Button
            size="sm"
            variant="outline"
            className="h-10 w-full sm:w-auto"
            onClick={handlePrint}
          >
            <Printer className="mr-1.5 h-3.5 w-3.5" />
            Print
          </Button>
          <Button
            size="sm"
            className="h-10 w-full gap-1.5 bg-[#005EB8] px-4 text-xs font-semibold text-white hover:bg-[#004d9a] sm:w-auto"
            onClick={() => {
              onClose();
              onEdit();
            }}
          >
            <Edit3 className="w-3.5 h-3.5" />
            Edit
          </Button>
        </DetailDialogFooter>
      </DetailDialogContent>
    </Dialog>
  );
};

export default LabResultDialog;
