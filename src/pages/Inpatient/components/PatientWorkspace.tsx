import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClipboardList, Pill, FlaskConical, Droplets, LogOut } from "lucide-react";
import type { ActiveAdmission, VitalsRecord, FluidEntry, MedicationSchedule, WardConfig } from "../inpatientTypes";
import PatientBanner from "./PatientBanner";
import JournalVitalsFeed from "./JournalVitalsFeed";
import MedicationMAR from "./MedicationMAR";
import InpatientTests from "./InpatientTests";
import FluidsTracking from "./FluidsTracking";
import DischargeProcessing from "./DischargeProcessing";

interface PatientWorkspaceProps {
  admission: ActiveAdmission;
  fluidBalance: number;
  onClose: () => void;
  onBack: () => void;
  onCommitVitals: (vitals: Omit<VitalsRecord, "timestamp">) => void;
  onAssignMedication: (med: MedicationSchedule) => Promise<void> | void;
  onUpdateMedication: (drugId: string, med: MedicationSchedule) => Promise<void> | void;
  onRemoveMedication: (drugId: string) => Promise<void> | void;
  onRecordAdministration: (
    drugId: string,
    slot: string,
    status: "Administered" | "Missed" | "Skipped",
    note: string
  ) => Promise<{ success: boolean; error?: string } | void> | void;
  onRecordFluidEntry: (
    type: "intake" | "output",
    entry: Omit<FluidEntry, "itemId" | "timestamp">
  ) => Promise<void> | void;
  onDeleteFluidEntry: (
    type: "intake" | "output",
    itemId: string
  ) => Promise<void> | void;
  onAuthorizeDischarge: (summary: string) => Promise<void> | void;
  onGenerateInvoice: () => Promise<{ invoiceNumber: string } | null>;
  onSaveClinicalNotes: (notes: string) => Promise<{ success: boolean; error?: string } | void> | void;
  onInvoicePaid: (admissionId: string) => void;
  onInvoiceRecovered: (admissionId: string, invoiceId: string, paid: boolean) => void;
  searchMedications: (query: string) => Promise<{ drugId: string; name: string; unitPrice: number }[]>;
  getBedPrice: (wardCode: string, bedNo: string) => number;
}

const tabTriggerClass =
  "h-9 flex-none gap-1.5 whitespace-nowrap rounded-lg border border-transparent px-3 py-2 text-xs font-semibold text-slate-500 shadow-none transition-colors hover:bg-slate-50 hover:text-slate-700 data-active:border-sky-200 data-active:bg-sky-50 data-active:text-sky-700 data-active:shadow-none group-data-[variant=default]/tabs-list:data-active:shadow-none";

const PatientWorkspace = ({
  admission,
  fluidBalance,
  onClose,
  onBack,
  onCommitVitals,
  onAssignMedication,
  onUpdateMedication,
  onRemoveMedication,
  onRecordAdministration,
  onRecordFluidEntry,
  onDeleteFluidEntry,
  onAuthorizeDischarge,
  onGenerateInvoice,
  onSaveClinicalNotes,
  onInvoicePaid,
  onInvoiceRecovered,
  searchMedications,
  getBedPrice,
}: PatientWorkspaceProps) => {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <PatientBanner admission={admission} onClose={onClose} onBack={onBack} />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
        <Tabs defaultValue="journal" className="min-w-0 gap-4">
          <TabsList className="group-data-horizontal/tabs:h-auto flex h-auto w-full flex-wrap justify-start gap-1.5 rounded-none bg-transparent p-0">
            <TabsTrigger value="journal" className={tabTriggerClass}>
              <ClipboardList className="h-3.5 w-3.5" />
              Journal & Vitals
            </TabsTrigger>
            <TabsTrigger value="mar" className={tabTriggerClass}>
              <Pill className="h-3.5 w-3.5" />
              Medications
            </TabsTrigger>
            <TabsTrigger value="tests" className={tabTriggerClass}>
              <FlaskConical className="h-3.5 w-3.5" />
              Tests
            </TabsTrigger>
            <TabsTrigger value="fluids" className={tabTriggerClass}>
              <Droplets className="h-3.5 w-3.5" />
              Fluids
            </TabsTrigger>
            <TabsTrigger value="discharge" className={tabTriggerClass}>
              <LogOut className="h-3.5 w-3.5" />
              Discharge
            </TabsTrigger>
          </TabsList>

          <TabsContent value="journal" className="mt-0 min-w-0 pt-0">
            <JournalVitalsFeed
              admission={admission}
              onCommitVitals={onCommitVitals}
            />
          </TabsContent>

          <TabsContent value="mar" className="mt-0 min-w-0 pt-0">
            <MedicationMAR
              admission={admission}
              onAssignMedication={onAssignMedication}
              onUpdateMedication={onUpdateMedication}
              onRemoveMedication={onRemoveMedication}
              onRecordAdministration={onRecordAdministration}
              searchMedications={searchMedications}
            />
          </TabsContent>

          <TabsContent value="tests" className="mt-0 min-w-0 pt-0">
            <InpatientTests admission={admission} />
          </TabsContent>

          <TabsContent value="fluids" className="mt-0 min-w-0 pt-0">
            <FluidsTracking
              admission={admission}
              onRecordFluidEntry={onRecordFluidEntry}
              onDeleteFluidEntry={onDeleteFluidEntry}
              fluidBalance={fluidBalance}
            />
          </TabsContent>

          <TabsContent value="discharge" className="mt-0 min-w-0 pt-0">
            <DischargeProcessing
              admission={admission}
              onAuthorizeDischarge={onAuthorizeDischarge}
              onGenerateInvoice={onGenerateInvoice}
              onSaveClinicalNotes={onSaveClinicalNotes}
              onInvoicePaid={onInvoicePaid}
              onInvoiceRecovered={onInvoiceRecovered}
              getBedPrice={getBedPrice}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
};

export default PatientWorkspace;
