import { useState, useMemo, useEffect, useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import {
  Clock, Play, CheckCircle2, Plus, AlertCircle, Eye, Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
} from "@/components/ui/detail-dialog";
import Pagination from "@/components/ui/pagination";
import ConsultationDetailContent from "@/src/components/ConsultationDetailContent";
import { PageSkeleton } from "@/src/components/skeletons/PageSkeleton";
import { TableSkeleton } from "@/src/components/skeletons/TableSkeleton";
import { getRowActivationProps } from "@/src/lib/rowActivation";
import { toast } from "sonner";

const CONSULTATION_LIST_COLUMNS = [
  "id",
  "patient_id",
  "doctor_id",
  "status",
  "chief_complaint",
  "diagnosis",
  "clinical_notes",
  "treatment_plan",
  "created_at",
  "vital_signs(temperature, blood_pressure, pulse_rate, respiratory_rate, weight, oxygen_saturation, bmi)",
].join(", ");

const PRESCRIPTION_DIALOG_COLUMNS = [
  "id",
  "status",
  "consultation_id",
  "patient_id",
  "date",
  "items:prescription_items(id, dosage, frequency, duration, instructions, quantity, medication:medications(name, strength))",
].join(", ");

const LAB_DIALOG_COLUMNS = "id, consultation_id, patient_id, status, created_at, test:lab_tests(name, category), results:lab_results(result_value, unit, reference_range, interpretation)";
const RADIOLOGY_DIALOG_COLUMNS = "id, consultation_id, patient_id, status, created_at, exam:radiology_exams(name), result:radiology_results(findings, conclusion)";

const statusConfig: Record<string, { icon: any; label: string; color: string; bg: string }> = {
  VitalsRecorded: { icon: Clock, label: "Vitals Recorded", color: "text-amber-600", bg: "bg-amber-50" },
  InProgress: { icon: Play, label: "In Progress", color: "text-blue-600", bg: "bg-blue-50" },
  Completed: { icon: CheckCircle2, label: "Completed", color: "text-emerald-600", bg: "bg-emerald-50" },
};

const ConsultationList = () => {
  const navigate = useNavigate();
  const { hospital_slug } = useParams();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedConsultation, setSelectedConsultation] = useState<any>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [continuingFromModal, setContinuingFromModal] = useState(false);

  const { data: consultations, isLoading, isError, error } = useQuery({
    queryKey: ["consultations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consultations")
        .select(CONSULTATION_LIST_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: patients } = useQuery({
    queryKey: ["patients-short"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, patient_id, first_name, last_name")
        .limit(1000);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: users } = useQuery({
    queryKey: ["users-short"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("users")
        .select("id, full_name");
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: prescriptions } = useQuery({
    queryKey: ["dialog-rx", selectedConsultation?.patientId],
    queryFn: async () => {
      if (!selectedConsultation?.patientId) return [];
      const { data, error } = await supabase
        .from("prescriptions")
        .select(PRESCRIPTION_DIALOG_COLUMNS)
        .eq("patient_id", selectedConsultation.patientId)
        .order("date", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!selectedConsultation?.patientId,
  });

  const { data: labRequests } = useQuery({
    queryKey: ["dialog-labs", selectedConsultation?.patientId],
    queryFn: async () => {
      if (!selectedConsultation?.patientId) return [];
      const { data, error } = await supabase
        .from("lab_requests")
        .select(LAB_DIALOG_COLUMNS)
        .eq("patient_id", selectedConsultation.patientId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!selectedConsultation?.patientId,
  });

  const { data: radiologyRequests } = useQuery({
    queryKey: ["dialog-radiology", selectedConsultation?.patientId],
    queryFn: async () => {
      if (!selectedConsultation?.patientId) return [];
      const { data, error } = await supabase
        .from("radiology_requests")
        .select(RADIOLOGY_DIALOG_COLUMNS)
        .eq("patient_id", selectedConsultation.patientId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!selectedConsultation?.patientId,
  });

  const patientMap = useMemo(() => {
    if (!Array.isArray(patients)) return new Map();
    return new Map(patients.map((p: any) => [p.id, p]));
  }, [patients]);

  const doctorMap = useMemo(() => {
    if (!Array.isArray(users)) return new Map();
    return new Map(users.map((u: any) => [u.id, u]));
  }, [users]);

  const enrichedConsultations = useMemo(() => {
    if (!Array.isArray(consultations)) return [];
    return consultations.map((c: any) => ({
      ...c,
      _patient: patientMap.get(c.patientId || c.patient_id) || null,
      _doctor: doctorMap.get(c.doctorId) || null,
    }));
  }, [consultations, patientMap, doctorMap]);

  const sorted = useMemo(() => {
    const order: Record<string, number> = { VitalsRecorded: 0, InProgress: 1, Completed: 2 };
    return [...enrichedConsultations].sort((a: any, b: any) => {
      const aOrder = a.status && order[a.status] !== undefined ? order[a.status] : 3;
      const bOrder = b.status && order[b.status] !== undefined ? order[b.status] : 3;
      if (aOrder !== bOrder) return aOrder - bOrder;
      if (a.status === "VitalsRecorded") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [enrichedConsultations]);

  const paginated = useMemo(() => {
    const start = (page - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [sorted, page, pageSize]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(sorted.length / pageSize));
    if (page > maxPage) setPage(maxPage);
  }, [sorted, pageSize]);

  const handleStartConsultation = useCallback(async (c: any) => {
    const pid = c.patientId || c.patient_id;
    if (c.status === "VitalsRecorded") {
      const { error } = await supabase
        .from("consultations")
        .update({ status: "InProgress" })
        .eq("id", c.id);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["consultations"] });
    }
    navigate(`/${hospital_slug}/consultations/workspace/${pid}`);
  }, [navigate, queryClient]);

  const handleOpenDetails = useCallback((c: any) => {
    setSelectedConsultation(c);
    setDialogOpen(true);
  }, []);

  const handleContinueFromModal = useCallback(async () => {
    if (!selectedConsultation || continuingFromModal) return;
    setContinuingFromModal(true);
    try {
      await handleStartConsultation(selectedConsultation);
    } catch (err) {
      console.error("Failed to start consultation:", err);
      toast.error(err instanceof Error ? err.message : "Unable to continue consultation");
      setContinuingFromModal(false);
    }
  }, [selectedConsultation, continuingFromModal, handleStartConsultation]);

  const sheetRx = useMemo(() => {
    if (!Array.isArray(prescriptions) || !selectedConsultation) return [];
    return prescriptions.filter((rx: any) => rx.consultationId === selectedConsultation.id);
  }, [prescriptions, selectedConsultation]);

  const sheetLabs = useMemo(() => {
    if (!Array.isArray(labRequests) || !selectedConsultation) return [];
    return labRequests.filter((lr: any) => lr.consultationId === selectedConsultation.id);
  }, [labRequests, selectedConsultation]);

  const sheetRad = useMemo(() => {
    if (!Array.isArray(radiologyRequests) || !selectedConsultation) return [];
    return radiologyRequests.filter((rr: any) => rr.consultationId === selectedConsultation.id);
  }, [radiologyRequests, selectedConsultation]);

  if (isLoading) return (
    <PageSkeleton title="Recent Consultations">
      <TableSkeleton rows={6} columns={4} />
    </PageSkeleton>
  );

  if (isError) return (
    <div className="p-12 text-center text-slate-400">
      <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-40" />
      <p className="text-sm">{error instanceof Error ? error.message : "Error loading consultations"}</p>
    </div>
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Recent Consultations</h1>
          <p className="text-sm text-slate-500">{sorted.length} encounter{sorted.length !== 1 ? "s" : ""}</p>
        </div>
        <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => navigate(`/${hospital_slug}/consultations/workspace`)}>
          <Plus className="w-4 h-4 mr-2" /> Start New Consultation
        </Button>
      </div>

      {sorted.length === 0 ? (
        <div className="bg-white rounded-xl border shadow-sm p-12 text-center text-slate-400">
          <p>No consultations found.</p>
          <Button className="mt-4 bg-blue-600 hover:bg-blue-700" onClick={() => navigate(`/${hospital_slug}/consultations/workspace`)}>
            <Plus className="w-4 h-4 mr-2" /> Start New Consultation
          </Button>
        </div>
      ) : (
        <div className="bg-white rounded-xl border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3 text-left min-w-[200px]">Patient</th>
                  <th className="px-4 py-3 text-left min-w-[140px]">Status</th>
                  <th className="px-4 py-3 text-left whitespace-nowrap">Date / Time</th>
                  <th className="px-4 py-3 text-left min-w-[120px]">Complaint</th>
                  <th className="px-4 py-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((c: any) => {
                  const patient = c._patient;
                  const s = statusConfig[c.status] || statusConfig.Completed;
                  const StatusIcon = s.icon;

                  return (
                    <tr
                      key={c.id}
                      {...getRowActivationProps(
                        () => handleOpenDetails(c),
                        "hover:bg-slate-50/80"
                      )}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                            {patient?.firstName?.[0] || ""}{patient?.lastName?.[0] || ""}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 text-sm truncate">{patient?.firstName || ""} {patient?.lastName || ""}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">{patient?.patientId || ""}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={`${s.bg} ${s.color} border-0 font-semibold text-[11px] gap-1`}>
                          <StatusIcon className="w-3 h-3" />
                          {s.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {c.createdAt ? new Date(c.createdAt).toLocaleString() : ""}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 max-w-[160px] truncate">
                        {c.chiefComplaint || "—"}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs font-semibold text-slate-500 hover:text-slate-700"
                            onClick={() => handleOpenDetails(c)}
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> Details
                          </Button>
                          {c.status === "VitalsRecorded" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 text-xs font-semibold text-amber-600"
                              onClick={async () => {
                                try { await handleStartConsultation(c); } catch (err) { console.error("Failed to start consultation:", err); }
                              }}
                            >
                              Start
                            </Button>
                          )}
                          {c.status === "InProgress" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 text-xs font-semibold text-blue-600"
                              onClick={() => navigate(`/${hospital_slug}/consultations/workspace/${c.patientId || c.patient_id}`)}
                            >
                              Continue
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination currentPage={page} pageSize={pageSize} totalItems={sorted.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      )}

      {/* Detail Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DetailDialogContent size="lg">
          {selectedConsultation && (() => {
            const patient = selectedConsultation._patient;
            const s = statusConfig[selectedConsultation.status] || statusConfig.Completed;
            const StatusIcon = s.icon;
            const patientName =
              `${patient?.firstName || ""} ${patient?.lastName || ""}`.trim() ||
              "Consultation Details";
            const doctorName =
              selectedConsultation._doctor?.fullName ||
              selectedConsultation._doctor?.full_name;
            const canContinue =
              selectedConsultation.status === "VitalsRecorded" ||
              selectedConsultation.status === "InProgress";

            return (
              <>
                <DetailDialogHeader
                  leading={
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-blue-600 text-xs font-bold text-white">
                      {patient?.firstName?.[0] || ""}
                      {patient?.lastName?.[0] || ""}
                    </div>
                  }
                  title={patientName}
                  subtitle={
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {patient?.patientId && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {patient.patientId}
                        </span>
                      )}
                      {selectedConsultation.createdAt && (
                        <>
                          <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
                          <span>
                            {new Date(selectedConsultation.createdAt).toLocaleString()}
                          </span>
                        </>
                      )}
                      {doctorName && (
                        <>
                          <span className="hidden h-1 w-1 rounded-full bg-slate-300 sm:inline-block" />
                          <span>Dr. {doctorName}</span>
                        </>
                      )}
                    </div>
                  }
                  badge={
                    <Badge className={`${s.bg} ${s.color} border-0 text-[10px] font-semibold`}>
                      <StatusIcon className="h-3 w-3" />
                      {s.label}
                    </Badge>
                  }
                />

                <DetailDialogBody>
                  <ConsultationDetailContent
                    consultation={selectedConsultation}
                    prescriptions={sheetRx}
                    labRequests={sheetLabs}
                    radiologyRequests={sheetRad}
                    includeSummary={selectedConsultation.status === "Completed"}
                  />
                </DetailDialogBody>

                <DetailDialogFooter>
                  <Button
                    variant="outline"
                    className="h-10 w-full sm:w-auto"
                    onClick={() => setDialogOpen(false)}
                  >
                    Close
                  </Button>
                  {canContinue && (
                    <Button
                      className="h-10 w-full bg-blue-600 hover:bg-blue-700 sm:w-auto"
                      onClick={handleContinueFromModal}
                      disabled={continuingFromModal}
                    >
                      {continuingFromModal ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Loading...
                        </>
                      ) : (
                        <>
                          {selectedConsultation.status === "VitalsRecorded" ? (
                            <Play className="mr-2 h-4 w-4" />
                          ) : (
                            <Clock className="mr-2 h-4 w-4" />
                          )}
                          {selectedConsultation.status === "VitalsRecorded"
                            ? "Start Consultation"
                            : "Continue Consultation"}
                        </>
                      )}
                    </Button>
                  )}
                </DetailDialogFooter>
              </>
            );
          })()}
        </DetailDialogContent>
      </Dialog>
    </div>
  );
};

export default ConsultationList;
