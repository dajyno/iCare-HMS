import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Stethoscope, ChevronDown, ChevronUp } from "lucide-react";
import ConsultationDetailContent from "@/src/components/ConsultationDetailContent";

const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
  VitalsRecorded: { label: "Vitals Recorded", color: "text-amber-600", bg: "bg-amber-50" },
  InProgress: { label: "In Progress", color: "text-blue-600", bg: "bg-blue-50" },
  Completed: { label: "Completed", color: "text-emerald-600", bg: "bg-emerald-50" },
};

interface ConsultationDetailCardProps {
  key?: string | number;
  consultation: any;
  prescriptions?: any[];
  labRequests?: any[];
  radiologyRequests?: any[];
}

export default function ConsultationDetailCard({
  consultation,
  prescriptions = [],
  labRequests = [],
  radiologyRequests = [],
}: ConsultationDetailCardProps) {
  const [expanded, setExpanded] = useState(false);
  const s = statusConfig[consultation.status] || statusConfig.Completed;
  const vs = consultation.vitalSigns || consultation.vital_signs;
  const doctorName =
    consultation.doctor?.fullName ||
    consultation.doctor?.full_name ||
    consultation._doctor?.fullName ||
    consultation._doctor?.full_name ||
    "Unknown";
  const createdAt = consultation.createdAt || consultation.created_at;

  const rxCount = prescriptions.length;
  const labCount = labRequests.length;
  const radCount = radiologyRequests.length;

  return (
    <Card className="border-none shadow-sm ring-1 ring-slate-200 overflow-hidden">
      <CardContent className="p-0">
        {/* Header — always visible */}
        <div className="px-4 py-3 flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 text-sm flex-wrap">
              <Stethoscope className="w-4 h-4 text-blue-500 shrink-0" />
              <span className="font-bold text-slate-900 truncate">
                {consultation.chiefComplaint || "Consultation"}
              </span>
              <Badge className={`${s.bg} ${s.color} border-0 font-semibold text-[10px]`}>
                {s.label}
              </Badge>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {createdAt ? new Date(createdAt).toLocaleString() : ""} — Dr. {doctorName}
            </p>

            {consultation.diagnosis && (
              <p className="text-sm text-slate-700 mt-2">
                <span className="font-semibold">Diagnosis:</span> {consultation.diagnosis}
              </p>
            )}

            {/* Vital Signs */}
            {vs && (vs.temperature != null || vs.bloodPressure || vs.pulseRate != null) && (
              <div className="flex flex-wrap gap-3 mt-3 text-xs">
                {vs.temperature != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">Temp:</span> {vs.temperature}°C
                  </span>
                )}
                {vs.bloodPressure && (
                  <span className="text-slate-500">
                    <span className="font-semibold">BP:</span> {vs.bloodPressure}
                  </span>
                )}
                {vs.pulseRate != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">Pulse:</span> {vs.pulseRate} bpm
                  </span>
                )}
                {vs.oxygenSaturation != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">SpO₂:</span> {vs.oxygenSaturation}%
                  </span>
                )}
                {vs.weight != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">Weight:</span> {vs.weight} kg
                  </span>
                )}
                {vs.respiratoryRate != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">RR:</span> {vs.respiratoryRate} /min
                  </span>
                )}
                {vs.bmi != null && (
                  <span className="text-slate-500">
                    <span className="font-semibold">BMI:</span> {vs.bmi}
                  </span>
                )}
              </div>
            )}

            {/* Summary pills */}
            {(rxCount > 0 || labCount > 0 || radCount > 0) && (
              <div className="flex flex-wrap gap-2 mt-3">
                {rxCount > 0 && (
                  <span className="text-[11px] bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                    {rxCount} prescription{rxCount > 1 ? "s" : ""}
                  </span>
                )}
                {labCount > 0 && (
                  <span className="text-[11px] bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full font-medium">
                    {labCount} lab test{labCount > 1 ? "s" : ""}
                  </span>
                )}
                {radCount > 0 && (
                  <span className="text-[11px] bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full font-medium">
                    {radCount} radiology
                  </span>
                )}
              </div>
            )}
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </Button>
        </div>

        {/* Expanded content */}
        {expanded && (
          <div className="border-t border-slate-100 p-4">
            <ConsultationDetailContent
              consultation={consultation}
              prescriptions={prescriptions}
              labRequests={labRequests}
              radiologyRequests={radiologyRequests}
              includeSummary={false}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
