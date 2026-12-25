import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  AlertCircle,
  Bone,
  FileText,
  FlaskConical,
  Pill,
} from "lucide-react";
import { supabase, toCamel } from "@/src/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
  DetailSection,
} from "@/components/ui/detail-dialog";

export type SavedOrderTarget =
  | { kind: "lab"; id: string }
  | { kind: "radiology"; id: string }
  | { kind: "prescription"; id: string };

const LAB_ORDER_RESULT_COLUMNS =
  "id, status, created_at, test:lab_tests(name, category), results:lab_results(result_value, unit, reference_range, interpretation, attachment_url, date)";
const RADIOLOGY_ORDER_RESULT_COLUMNS =
  "id, status, created_at, exam:radiology_exams(name, category:radiology_categories(name)), result:radiology_results(findings, conclusion, report_date)";
const PRESCRIPTION_ORDER_RESULT_COLUMNS =
  "id, status, date, items:prescription_items(id, dosage, frequency, duration, instructions, quantity, medication:medications(name, strength))";

const STATUS_STYLES: Record<string, string> = {
  Requested: "bg-amber-50 text-amber-700",
  SampleCollected: "bg-blue-50 text-blue-700",
  InProgress: "bg-blue-50 text-blue-700",
  AwaitingValidation: "bg-purple-50 text-purple-700",
  Completed: "bg-emerald-50 text-emerald-700",
  Cancelled: "bg-red-50 text-red-700",
  Pending: "bg-slate-100 text-slate-600",
  Unpaid: "bg-amber-50 text-amber-700",
  Paid: "bg-emerald-50 text-emerald-700",
  Dispensed: "bg-blue-50 text-blue-700",
  PartiallyDispensed: "bg-blue-50 text-blue-700",
};

const STATUS_LABELS: Record<string, string> = {
  SampleCollected: "Sample Collected",
  InProgress: "In Progress",
  AwaitingValidation: "Awaiting Validation",
  PartiallyDispensed: "Partially Dispensed",
};

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM dd, yyyy · h:mm a");
}

function asSingle<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  const label = STATUS_LABELS[status] || status;
  return (
    <Badge className={`${STATUS_STYLES[status] || "bg-slate-100 text-slate-600"} border-0 text-[10px] font-semibold`}>
      {label}
    </Badge>
  );
}

function EmptyResultNote({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-sm text-slate-500">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <span>{message}</span>
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-1 break-words text-sm text-slate-700">{value || "—"}</p>
    </div>
  );
}

const OrderResultDialog = ({
  target,
  onClose,
}: {
  target: SavedOrderTarget | null;
  onClose: () => void;
}) => {
  const labId = target?.kind === "lab" ? target.id : null;
  const radiologyId = target?.kind === "radiology" ? target.id : null;
  const prescriptionId = target?.kind === "prescription" ? target.id : null;

  const labQuery = useQuery({
    queryKey: ["consultation-saved-order", "lab", labId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lab_requests")
        .select(LAB_ORDER_RESULT_COLUMNS)
        .eq("id", labId)
        .maybeSingle();
      if (error) throw error;
      return data ? toCamel(data) : null;
    },
    enabled: !!labId,
    staleTime: 0,
  });

  const radiologyQuery = useQuery({
    queryKey: ["consultation-saved-order", "radiology", radiologyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("radiology_requests")
        .select(RADIOLOGY_ORDER_RESULT_COLUMNS)
        .eq("id", radiologyId)
        .maybeSingle();
      if (error) throw error;
      return data ? toCamel(data) : null;
    },
    enabled: !!radiologyId,
    staleTime: 0,
  });

  const prescriptionQuery = useQuery({
    queryKey: ["consultation-saved-order", "prescription", prescriptionId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("prescriptions")
        .select(PRESCRIPTION_ORDER_RESULT_COLUMNS)
        .eq("id", prescriptionId)
        .maybeSingle();
      if (error) throw error;
      return data ? toCamel(data) : null;
    },
    enabled: !!prescriptionId,
    staleTime: 0,
  });

  if (!target) return null;

  const kind = target.kind;
  const isLoading =
    (kind === "lab" && labQuery.isLoading) ||
    (kind === "radiology" && radiologyQuery.isLoading) ||
    (kind === "prescription" && prescriptionQuery.isLoading);
  const error =
    (kind === "lab" && labQuery.error) ||
    (kind === "radiology" && radiologyQuery.error) ||
    (kind === "prescription" && prescriptionQuery.error);

  const labOrder = kind === "lab" ? labQuery.data : null;
  const labResult = labOrder ? asSingle<any>(labOrder.results) : null;
  const radiologyOrder = kind === "radiology" ? radiologyQuery.data : null;
  const radiologyResult = radiologyOrder ? asSingle<any>(radiologyOrder.result) : null;
  const prescription = kind === "prescription" ? prescriptionQuery.data : null;

  const status =
    kind === "lab"
      ? labOrder?.status
      : kind === "radiology"
        ? radiologyOrder?.status
        : prescription?.status;

  const title =
    kind === "lab"
      ? labOrder?.test?.name || "Lab Request"
      : kind === "radiology"
        ? radiologyOrder?.exam?.name || "Radiology Request"
        : "Prescription";

  const subtitle =
    kind === "lab"
      ? "Laboratory Request"
      : kind === "radiology"
        ? "Radiology Request"
        : "Prescription Order";

  const leading =
    kind === "lab" ? (
      <FlaskConical className="h-5 w-5 text-purple-600" />
    ) : kind === "radiology" ? (
      <Bone className="h-5 w-5 text-orange-600" />
    ) : (
      <Pill className="h-5 w-5 text-blue-600" />
    );

  const attachmentMatch =
    kind === "lab" && labResult?.interpretation
      ? String(labResult.interpretation).match(/^\[ATTACHMENT:(.+?)\]\n?/)
      : null;
  const interpretationText =
    kind === "lab" && labResult?.interpretation
      ? String(labResult.interpretation).replace(/^\[ATTACHMENT:.+?\]\n?/, "")
      : "";

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DetailDialogContent size="md">
        <DetailDialogHeader
          leading={
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100">
              {leading}
            </div>
          }
          title={title}
          subtitle={<span className="font-medium text-slate-600">{subtitle}</span>}
          badge={<StatusBadge status={status} />}
        />

        <DetailDialogBody className="space-y-5">
          {isLoading ? (
            <div className="space-y-4 py-2">
              <Skeleton className="h-5 w-40" />
              <div className="grid grid-cols-2 gap-3">
                <Skeleton className="h-16 rounded-lg" />
                <Skeleton className="h-16 rounded-lg" />
              </div>
              <Skeleton className="h-24 rounded-xl" />
            </div>
          ) : error ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {error instanceof Error ? error.message : "Unable to load this request."}
              </span>
            </div>
          ) : kind === "lab" ? (
            labOrder ? (
              <>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                  <MetaRow label="Test" value={labOrder.test?.name || "—"} />
                  <MetaRow label="Category" value={labOrder.test?.category || "—"} />
                  <MetaRow label="Requested" value={formatDateTime(labOrder.createdAt)} />
                </div>

                <DetailSection title="Result">
                  {labResult ? (
                    <div className="rounded-xl border border-purple-100 bg-purple-50/40 p-4">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Result Value
                          </p>
                          <p className="break-words font-mono text-lg font-bold text-slate-900">
                            {labResult.resultValue ?? "—"}
                          </p>
                        </div>
                        <div>
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Unit
                          </p>
                          <p className="break-words text-sm text-slate-700">
                            {labResult.unit ?? "—"}
                          </p>
                        </div>
                      </div>

                      {labResult.referenceRange && (
                        <div className="mt-4 border-t border-purple-100 pt-3">
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Reference Range
                          </p>
                          <p className="break-words text-sm text-slate-700">
                            {labResult.referenceRange}
                          </p>
                        </div>
                      )}

                      {interpretationText && (
                        <div className="mt-4 border-t border-purple-100 pt-3">
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Interpretation
                          </p>
                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                            {interpretationText}
                          </p>
                        </div>
                      )}

                      {(attachmentMatch || labResult.attachmentUrl) && (
                        <div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
                          <FileText className="h-4 w-4 shrink-0 text-purple-500" />
                          {labResult.attachmentUrl ? (
                            <a
                              href={labResult.attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="break-words text-xs font-medium text-blue-600 hover:underline"
                            >
                              {attachmentMatch?.[1] || "View attachment"}
                            </a>
                          ) : (
                            <span className="break-words text-xs font-medium text-slate-600">
                              {attachmentMatch?.[1] || "Attached file"}
                            </span>
                          )}
                        </div>
                      )}

                      {labResult.date && (
                        <p className="mt-4 border-t border-purple-100 pt-3 text-[11px] text-slate-500">
                          Result recorded: {formatDateTime(labResult.date)}
                        </p>
                      )}
                    </div>
                  ) : (
                    <EmptyResultNote
                      message={`No result has been recorded for this test yet. Current status: ${STATUS_LABELS[labOrder.status] || labOrder.status || "Requested"}.`}
                    />
                  )}
                </DetailSection>
              </>
            ) : (
              <EmptyResultNote message="This lab request could not be found." />
            )
          ) : kind === "radiology" ? (
            radiologyOrder ? (
              <>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                  <MetaRow label="Exam" value={radiologyOrder.exam?.name || "—"} />
                  <MetaRow label="Category" value={radiologyOrder.exam?.category?.name || "—"} />
                  <MetaRow label="Requested" value={formatDateTime(radiologyOrder.createdAt)} />
                </div>

                <DetailSection title="Report">
                  {radiologyResult ? (
                    <div className="space-y-4 rounded-xl border border-orange-100 bg-orange-50/40 p-4">
                      <div>
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Findings
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                          {radiologyResult.findings || "No findings recorded."}
                        </p>
                      </div>
                      <div className="border-t border-orange-100 pt-3">
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Conclusion
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                          {radiologyResult.conclusion || "No conclusion recorded."}
                        </p>
                      </div>
                      {radiologyResult.reportDate && (
                        <p className="border-t border-orange-100 pt-3 text-[11px] text-slate-500">
                          Report date: {formatDateTime(radiologyResult.reportDate)}
                        </p>
                      )}
                    </div>
                  ) : (
                    <EmptyResultNote
                      message={`No report has been recorded for this exam yet. Current status: ${STATUS_LABELS[radiologyOrder.status] || radiologyOrder.status || "Requested"}.`}
                    />
                  )}
                </DetailSection>
              </>
            ) : (
              <EmptyResultNote message="This radiology request could not be found." />
            )
          ) : prescription ? (
            <>
              <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                <MetaRow label="Prescribed" value={formatDateTime(prescription.date)} />
                <MetaRow label="Status" value={STATUS_LABELS[prescription.status] || prescription.status || "—"} />
              </div>

              <DetailSection title="Medications">
                {(prescription.items || []).length > 0 ? (
                  <div className="space-y-2">
                    {(prescription.items || []).map((item: any) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="break-words text-sm font-semibold text-slate-900">
                            {item.medication?.name || "Unknown medication"}
                            {item.medication?.strength && (
                              <span className="font-normal text-slate-500">
                                {" "}
                                {item.medication.strength}
                              </span>
                            )}
                          </p>
                          <span className="whitespace-nowrap text-xs font-medium text-slate-600">
                            Qty: {item.quantity ?? 1}
                          </span>
                        </div>
                        <p className="mt-1.5 break-words text-xs text-slate-600">
                          {[item.dosage, item.frequency, item.duration]
                            .filter(Boolean)
                            .join(" · ") || "No dosage instructions"}
                        </p>
                        {item.instructions && (
                          <p className="mt-1 break-words text-xs text-slate-500">
                            Instructions: {item.instructions}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyResultNote message="No medications are recorded on this prescription." />
                )}
              </DetailSection>
            </>
          ) : (
            <EmptyResultNote message="This prescription could not be found." />
          )}
        </DetailDialogBody>

        <DetailDialogFooter>
          <Button type="button" variant="outline" className="h-10 w-full sm:w-auto" onClick={onClose}>
            Close
          </Button>
        </DetailDialogFooter>
      </DetailDialogContent>
    </Dialog>
  );
};

export default OrderResultDialog;
