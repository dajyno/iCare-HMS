import { X, ArrowLeft, AlertTriangle } from "lucide-react";
import type { ActiveAdmission } from "../inpatientTypes";

const PatientBanner = ({
  admission,
  onClose,
  onBack,
}: {
  admission: ActiveAdmission;
  onClose: () => void;
  onBack?: () => void;
}) => {
  const { patient } = admission;
  return (
    <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-6">
      <div className="flex items-start gap-3">
        {onBack && (
          <button
            onClick={onBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            title="Back to ward list"
            aria-label="Back to ward list"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sm font-bold text-sky-700">
          {patient.name
            .split(" ")
            .map((n) => n[0])
            .join("")}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-sm font-bold leading-snug text-slate-900 sm:text-base">
            {patient.name}
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span className="font-mono">{patient.folderNo}</span>
            <span className="h-1 w-1 rounded-full bg-slate-300" />
            <span>Age: {patient.age}</span>
            {admission.careStatus === "Discharged" && (
              <>
                <span className="h-1 w-1 rounded-full bg-slate-300" />
                <span className="text-slate-400">Discharged</span>
              </>
            )}
          </div>
        </div>
        <button
          onClick={onClose}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close patient workspace"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {patient.allergies.length > 0 && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 sm:ml-[52px]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
          <span className="break-words text-[11px] font-semibold leading-relaxed text-red-700">
            Allergies: {patient.allergies.join(", ")}
          </span>
        </div>
      )}
    </div>
  );
};

export default PatientBanner;
