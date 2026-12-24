import { useState, useMemo, useEffect } from "react";
import type * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { supabase, toCamel } from "@/src/lib/supabase";
import { useAuth } from "@/src/context/AuthContext";
import {
  HeartPulse, Plus, AlertCircle, Thermometer,
  Activity, Scale, Droplets, Weight, Ruler
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
  DetailSection,
} from "@/components/ui/detail-dialog";
import SearchableSelect from "@/components/ui/searchable-select";
import Pagination from "@/components/ui/pagination";
import { getRowActivationProps } from "@/src/lib/rowActivation";
import { toast } from "sonner";

function formatRecordDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM dd, yyyy h:mm a");
}

const VITAL_SIGNS_LIST_COLUMNS = [
  "id",
  "temperature",
  "blood_pressure",
  "pulse_rate",
  "respiratory_rate",
  "weight",
  "height",
  "bmi",
  "oxygen_saturation",
  "consultation:consultations!consultation_id(id, created_at, patient:patients!patient_id(id, patient_id, first_name, last_name))",
].join(", ");

const VitalSigns = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const patientIdParam = searchParams.get("patientId");

  const { data: vitals, isLoading, isError, error } = useQuery({
    queryKey: ["all-vitals"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vital_signs")
        .select(VITAL_SIGNS_LIST_COLUMNS)
        .limit(500);
      if (error) throw error;
      const sorted = (data || []).sort(
        (a, b) => new Date(b.consultation?.created_at || 0).getTime() - new Date(a.consultation?.created_at || 0).getTime()
      );
      return toCamel(sorted);
    },
  });

  const { data: patients } = useQuery({
    queryKey: ["patients"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, patient_id, first_name, last_name")
        .eq("status", "active")
        .order("last_name");
      if (error) throw error;
      return toCamel(data);
    },
  });

  useEffect(() => {
    if (patientIdParam && Array.isArray(patients)) {
      const match = patients.find((p: any) => p.id === patientIdParam);
      if (match) {
        setForm((prev: any) => ({ ...prev, patientId: patientIdParam }));
        setShowAddModal(true);
      }
    }
  }, [patientIdParam, patients]);

  const paginatedVitals = useMemo(() => {
    if (!Array.isArray(vitals)) return [];
    const start = (page - 1) * pageSize;
    return vitals.slice(start, start + pageSize);
  }, [vitals, page, pageSize]);

  useEffect(() => {
    const total = Array.isArray(vitals) ? vitals.length : 0;
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    if (page > maxPage) setPage(maxPage);
  }, [vitals, pageSize]);

  const addMutation = useMutation({
    mutationFn: async (formData: any) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("No active session. Please log in again.");

      const { data: consultation, error: consultError } = await supabase
        .from("consultations")
        .insert({
          patient_id: formData.patientId,
          doctor_id: session.user.id,
          chief_complaint: "Vitals Check",
          status: "VitalsRecorded",
        })
        .select("id")
        .single();
      if (consultError) throw consultError;

      const heightM = (formData.height || 0) / 100;
      const bmi = formData.weight && heightM ? (formData.weight / (heightM * heightM)).toFixed(1) : null;

      const { error: vitalError } = await supabase
        .from("vital_signs")
        .insert({
          consultation_id: consultation.id,
          temperature: formData.temperature ? parseFloat(formData.temperature) : null,
          blood_pressure: formData.bloodPressure || null,
          pulse_rate: formData.pulseRate ? parseInt(formData.pulseRate) : null,
          respiratory_rate: formData.respiratoryRate ? parseInt(formData.respiratoryRate) : null,
          weight: formData.weight ? parseFloat(formData.weight) : null,
          height: formData.height ? parseFloat(formData.height) : null,
          bmi: bmi ? parseFloat(bmi) : null,
          oxygen_saturation: formData.oxygenSaturation ? parseInt(formData.oxygenSaturation) : null,
        });
      if (vitalError) throw vitalError;
    },
    onSuccess: () => {
      toast.success("Vital signs saved successfully");
      queryClient.invalidateQueries({ queryKey: ["all-vitals"] });
      queryClient.invalidateQueries({ queryKey: ["consultations"] });
      setShowAddModal(false);
      setForm({});
    },
    onError: (err: any) => {
      const detail = err?.message || err?.error?.message || err?.error_description || JSON.stringify(err);
      if (detail?.includes("foreign key") || detail?.includes("violates")) {
        toast.error("Database constraint error: Your user profile needs to be set up. Please run the updated supabase-schema.sql in your Supabase SQL Editor to fix FK constraints.");
      } else {
        toast.error(`Failed to save vital signs: ${detail}`);
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    addMutation.mutate(form);
  };

  if (isLoading) return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-24" />
        </div>
        <Skeleton className="h-9 w-36 rounded-md" />
      </div>
      <div className="bg-white rounded-xl border shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                {Array.from({ length: 7 }).map((_, i) => (
                  <th key={i} className="px-4 py-3">
                    <Skeleton className="h-4 w-20" />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 5 }).map((_, r) => (
                <tr key={r} className="border-b border-slate-100">
                  {Array.from({ length: 7 }).map((_, c) => (
                    <td key={c} className="px-4 py-3">
                      <Skeleton className={`h-4 ${c === 0 ? "w-32" : "w-14 mx-auto"}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  if (isError) return (
    <div className="p-12 text-center text-slate-400">
      <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-40" />
      <p>{error instanceof Error ? error.message : "Error loading vital signs"}</p>
    </div>
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Vital Signs
          </h1>
          <p className="text-sm text-slate-500">
            {Array.isArray(vitals) ? vitals.length : 0} records
          </p>
        </div>
        <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => { setForm({}); setShowAddModal(true); }}>
          <Plus className="w-4 h-4 mr-2" /> Add Vital Signs
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80">
              <tr>
                <th className="min-w-[180px] px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">Patient Name</th>
                <th className="whitespace-nowrap px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">Date / Time</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500">Temp (°C)</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500">BP (mmHg)</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500">Pulse (bpm)</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500">Weight (kg)</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500">Height (cm)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!Array.isArray(vitals) || vitals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <HeartPulse className="h-8 w-8" />
                      <span className="text-sm">No vital signs recorded yet.</span>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedVitals.map((v: any) => {
                  const patient = v.consultation?.patient;
                  const initials = `${patient?.firstName?.[0] ?? ""}${patient?.lastName?.[0] ?? ""}` || "PT";
                  return (
                    <tr
                      key={v.id}
                      {...getRowActivationProps(
                        () => setShowDetailModal(v),
                        "hover:bg-sky-50/40"
                      )}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-50 text-xs font-bold text-sky-600">
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-900">
                              {[patient?.firstName, patient?.lastName].filter(Boolean).join(" ") || "Unknown patient"}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-400">{patient?.patientId ?? "—"}</div>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs tabular-nums text-slate-500">
                        {formatRecordDate(v.consultation?.createdAt)}
                      </td>
                      <td className="px-4 py-3.5 text-center font-mono text-sm tabular-nums text-slate-700">{v.temperature ?? "—"}</td>
                      <td className="px-4 py-3.5 text-center font-mono text-sm tabular-nums text-slate-700">{v.bloodPressure ?? "—"}</td>
                      <td className="px-4 py-3.5 text-center font-mono text-sm tabular-nums text-slate-700">{v.pulseRate ?? "—"}</td>
                      <td className="px-4 py-3.5 text-center font-mono text-sm tabular-nums text-slate-700">{v.weight ?? "—"}</td>
                      <td className="px-4 py-3.5 text-center font-mono text-sm tabular-nums text-slate-700">{v.height ?? "—"}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <Pagination currentPage={page} pageSize={pageSize} totalItems={Array.isArray(vitals) ? vitals.length : 0} onPageChange={setPage} onPageSizeChange={setPageSize} />
      </div>

      {/* Vital signs detail */}
      <Dialog open={!!showDetailModal} onOpenChange={(o) => { if (!o) setShowDetailModal(null); }}>
        <DetailDialogContent size="md">
          {showDetailModal && (() => {
            const vs = showDetailModal;
            const patient = vs.consultation?.patient;
            const patientName = [patient?.firstName, patient?.lastName].filter(Boolean).join(" ") || "Vital Signs";
            const initials = `${patient?.firstName?.[0] ?? ""}${patient?.lastName?.[0] ?? ""}` || "VS";
            const items = [
              { label: "Temperature", value: vs.temperature != null ? `${vs.temperature} °C` : "—", icon: Thermometer },
              { label: "Blood Pressure", value: vs.bloodPressure ?? "—", icon: Activity },
              { label: "Pulse Rate", value: vs.pulseRate != null ? `${vs.pulseRate} bpm` : "—", icon: HeartPulse },
              { label: "Respiratory Rate", value: vs.respiratoryRate != null ? `${vs.respiratoryRate} /min` : "—", icon: Activity },
              { label: "Oxygen Saturation", value: vs.oxygenSaturation != null ? `${vs.oxygenSaturation} %` : "—", icon: Droplets },
              { label: "Weight", value: vs.weight != null ? `${vs.weight} kg` : "—", icon: Scale },
              { label: "Height", value: vs.height != null ? `${vs.height} cm` : "—", icon: Ruler },
              { label: "BMI", value: vs.bmi ?? "—", icon: Weight },
            ];
            return (
              <>
                <DetailDialogHeader
                  leading={
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sm font-bold text-sky-700">
                      {initials}
                    </div>
                  }
                  title={patientName}
                  subtitle={
                    <span>
                      {patient?.patientId ? `${patient.patientId} · ` : ""}
                      {formatRecordDate(vs.consultation?.createdAt)}
                    </span>
                  }
                />
                <DetailDialogBody>
                  <DetailSection
                    title="Measurements"
                    icon={<Activity className="h-3.5 w-3.5 text-sky-500" />}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      {items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <div key={item.label} className="min-w-0 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
                            <div className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                              <Icon className="h-3 w-3 shrink-0" />
                              <span className="truncate">{item.label}</span>
                            </div>
                            <div className="break-words text-sm font-semibold tabular-nums text-slate-900">{item.value}</div>
                          </div>
                        );
                      })}
                    </div>
                  </DetailSection>
                </DetailDialogBody>
                <DetailDialogFooter>
                  <Button
                    variant="outline"
                    className="h-10 w-full sm:w-auto"
                    onClick={() => setShowDetailModal(null)}
                  >
                    Close
                  </Button>
                </DetailDialogFooter>
              </>
            );
          })()}
        </DetailDialogContent>
      </Dialog>

      {/* Add Vital Signs Modal */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent className="w-[95vw] max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Vital Signs</DialogTitle>
            <DialogDescription>Search for a patient and record their vital signs.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <Label>Patient <span className="text-red-500">*</span></Label>
              <SearchableSelect value={form.patientId || ""} onValueChange={(v) => setForm({ ...form, patientId: v })} placeholder="Search patient..." options={(Array.isArray(patients) ? patients : []).map((p: any) => ({value: p.id, label: `${p.firstName} ${p.lastName} (${p.patientId})`}))} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Thermometer className="w-3 h-3" /> Temp (°C)</Label>
                <Input type="number" step="0.1" value={form.temperature || ""} onChange={(e) => setForm({ ...form, temperature: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Activity className="w-3 h-3" /> BP (mmHg)</Label>
                <Input placeholder="120/80" value={form.bloodPressure || ""} onChange={(e) => setForm({ ...form, bloodPressure: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label><HeartPulse className="w-3 h-3 inline mr-1" /> Pulse (bpm)</Label>
                <Input type="number" value={form.pulseRate || ""} onChange={(e) => setForm({ ...form, pulseRate: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label><Activity className="w-3 h-3 inline mr-1" /> RR (/min)</Label>
                <Input type="number" value={form.respiratoryRate || ""} onChange={(e) => setForm({ ...form, respiratoryRate: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label><Droplets className="w-3 h-3 inline mr-1" /> SpO2 (%)</Label>
                <Input type="number" value={form.oxygenSaturation || ""} onChange={(e) => setForm({ ...form, oxygenSaturation: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label><Scale className="w-3 h-3 inline mr-1" /> Weight (kg)</Label>
                <Input type="number" step="0.1" value={form.weight || ""} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label><Ruler className="w-3 h-3 inline mr-1" /> Height (cm)</Label>
                <Input type="number" step="0.1" value={form.height || ""} onChange={(e) => setForm({ ...form, height: e.target.value })} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowAddModal(false)}>Cancel</Button>
              <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={addMutation.isPending}>
                {addMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default VitalSigns;
