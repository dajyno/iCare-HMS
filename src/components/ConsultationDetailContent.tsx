import {
  Activity,
  Bone,
  ClipboardList,
  FileText,
  FlaskConical,
  Pill,
  Stethoscope,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DetailSection } from "@/components/ui/detail-dialog";

const rxStatusConfig: Record<string, { label: string; color: string; bg: string }> = {
  Pending: { label: "Pending", color: "text-slate-500", bg: "bg-slate-50" },
  Unpaid: { label: "Unpaid", color: "text-amber-600", bg: "bg-amber-50" },
  Paid: { label: "Paid", color: "text-emerald-600", bg: "bg-emerald-50" },
  Dispensed: { label: "Dispensed", color: "text-blue-600", bg: "bg-blue-50" },
  PartiallyDispensed: { label: "Partially Dispensed", color: "text-blue-600", bg: "bg-blue-50" },
  Cancelled: { label: "Cancelled", color: "text-red-600", bg: "bg-red-50" },
};

interface ConsultationDetailContentProps {
  consultation: any;
  prescriptions?: any[];
  labRequests?: any[];
  radiologyRequests?: any[];
  includeSummary?: boolean;
}

export default function ConsultationDetailContent({
  consultation,
  prescriptions = [],
  labRequests = [],
  radiologyRequests = [],
  includeSummary = true,
}: ConsultationDetailContentProps) {
  const vs = consultation.vitalSigns || consultation.vital_signs;

  const hasVitals = Boolean(
    vs &&
      (vs.temperature != null ||
        vs.bloodPressure ||
        vs.pulseRate != null ||
        vs.oxygenSaturation != null ||
        vs.weight != null ||
        vs.respiratoryRate != null ||
        vs.bmi != null)
  );

  const summaryItems = [
    vs?.temperature != null && { label: "Temp", value: `${vs.temperature}°C` },
    vs?.bloodPressure && { label: "BP", value: vs.bloodPressure },
    vs?.pulseRate != null && { label: "Pulse", value: `${vs.pulseRate} bpm` },
    vs?.oxygenSaturation != null && { label: "SpO₂", value: `${vs.oxygenSaturation}%` },
    vs?.weight != null && { label: "Weight", value: `${vs.weight} kg` },
    vs?.respiratoryRate != null && { label: "RR", value: `${vs.respiratoryRate} /min` },
    vs?.bmi != null && { label: "BMI", value: String(vs.bmi) },
  ].filter(Boolean) as { label: string; value: string }[];

  const hasSummary =
    includeSummary && Boolean(consultation.chiefComplaint || consultation.diagnosis);
  const hasContent =
    hasSummary ||
    hasVitals ||
    Boolean(consultation.clinicalNotes) ||
    Boolean(consultation.treatmentPlan) ||
    prescriptions.length > 0 ||
    labRequests.length > 0 ||
    radiologyRequests.length > 0;

  if (!hasContent) {
    return (
      <p className="py-8 text-center text-sm text-slate-400">
        No additional details recorded
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {hasSummary && (
        <DetailSection title="Visit Summary" icon={<Stethoscope className="h-3.5 w-3.5 text-blue-500" />}>
          <div className="space-y-2.5 rounded-xl border border-slate-200/70 bg-slate-50/60 p-3.5">
            {consultation.chiefComplaint && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Chief Complaint
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-800">
                  {consultation.chiefComplaint}
                </p>
              </div>
            )}
            {consultation.diagnosis && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Diagnosis
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-800">
                  {consultation.diagnosis}
                </p>
              </div>
            )}
          </div>
        </DetailSection>
      )}

      {hasVitals && (
        <DetailSection title="Vital Signs" icon={<Activity className="h-3.5 w-3.5 text-rose-500" />}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {summaryItems.map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-200/70 bg-white px-3 py-2"
              >
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {item.label}
                </p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-slate-800">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        </DetailSection>
      )}

      {consultation.clinicalNotes && (
        <DetailSection title="Clinical Notes" icon={<FileText className="h-3.5 w-3.5 text-slate-400" />}>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
            {consultation.clinicalNotes}
          </p>
        </DetailSection>
      )}

      {consultation.treatmentPlan && (
        <DetailSection title="Treatment Plan" icon={<ClipboardList className="h-3.5 w-3.5 text-slate-400" />}>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
            {consultation.treatmentPlan}
          </p>
        </DetailSection>
      )}

      {prescriptions.length > 0 && (
        <DetailSection title="Prescriptions" icon={<Pill className="h-3.5 w-3.5 text-blue-500" />}>
          <div className="space-y-2">
            {prescriptions.map((rx: any) => {
              const items = rx.items || rx.prescriptionItems || [];
              const rxStatus = rxStatusConfig[rx.status] || rxStatusConfig.Pending;
              return (
                <div
                  key={rx.id}
                  className="space-y-2 rounded-xl border border-blue-100 bg-blue-50/40 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">
                      {items.length} medication(s)
                    </span>
                    <Badge className={`${rxStatus.bg} ${rxStatus.color} border-0 text-[10px]`}>
                      {rxStatus.label}
                    </Badge>
                  </div>
                  {items.map((item: any, i: number) => (
                    <div
                      key={i}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5"
                    >
                      <span className="break-words text-sm font-medium text-slate-900">
                        {item.medication?.name || item.medication?.medicationName || "Unknown"}
                        {item.medication?.strength && (
                          <span className="font-normal text-slate-500">
                            {" "}
                            {item.medication.strength}
                          </span>
                        )}
                      </span>
                      <span className="whitespace-nowrap text-xs text-slate-500">
                        Qty: {item.quantity || 1}
                      </span>
                      <span className="col-span-2 break-words text-xs text-slate-600">
                        {item.dosage} · {item.frequency} · {item.duration}
                        {item.instructions && (
                          <span className="text-slate-400"> · {item.instructions}</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </DetailSection>
      )}

      {labRequests.length > 0 && (
        <DetailSection title="Lab Requests" icon={<FlaskConical className="h-3.5 w-3.5 text-purple-500" />}>
          <div className="space-y-2">
            {labRequests.map((lr: any) => (
              <div
                key={lr.id}
                className="rounded-xl border border-purple-100 bg-purple-50/40 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-words text-sm font-medium text-slate-800">
                    {lr.test?.name || lr.testName || "Unknown test"}
                  </span>
                  <Badge className="border-0 bg-purple-100 text-[10px] font-semibold text-purple-700">
                    {lr.status || "Requested"}
                  </Badge>
                </div>
                {lr.status === "Completed" && lr.results && (
                  <div className="mt-2 space-y-1 rounded-lg border border-purple-100 bg-white/80 p-2.5 text-sm">
                    {lr.results.resultValue && (
                      <p className="break-words">
                        <span className="font-semibold">Result:</span>{" "}
                        {lr.results.resultValue}
                        {lr.results.unit ? ` ${lr.results.unit}` : ""}
                      </p>
                    )}
                    {lr.results.referenceRange && (
                      <p className="break-words text-xs text-slate-500">
                        <span className="font-semibold">Ref Range:</span>{" "}
                        {lr.results.referenceRange}
                      </p>
                    )}
                    {lr.results.interpretation && (
                      <p className="break-words text-xs text-slate-600">
                        <span className="font-semibold">Note:</span>{" "}
                        {lr.results.interpretation}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </DetailSection>
      )}

      {radiologyRequests.length > 0 && (
        <DetailSection title="Radiology Requests" icon={<Bone className="h-3.5 w-3.5 text-orange-500" />}>
          <div className="space-y-2">
            {radiologyRequests.map((rr: any) => (
              <div
                key={rr.id}
                className="rounded-xl border border-orange-100 bg-orange-50/40 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-words text-sm font-medium text-slate-800">
                    {rr.exam?.name || rr.examName || "Unknown exam"}
                  </span>
                  <Badge className="border-0 bg-orange-100 text-[10px] font-semibold text-orange-700">
                    {rr.status || "Requested"}
                  </Badge>
                </div>
                {rr.status === "Completed" && rr.result && (
                  <div className="mt-2 space-y-1 rounded-lg border border-orange-100 bg-white/80 p-2.5 text-sm">
                    {rr.result.findings && (
                      <p className="whitespace-pre-wrap break-words">
                        <span className="font-semibold">Findings:</span>{" "}
                        {rr.result.findings}
                      </p>
                    )}
                    {rr.result.conclusion && (
                      <p className="whitespace-pre-wrap break-words text-xs text-slate-600">
                        <span className="font-semibold">Conclusion:</span>{" "}
                        {rr.result.conclusion}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </DetailSection>
      )}
    </div>
  );
}
