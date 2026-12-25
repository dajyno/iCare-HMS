import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import { logAudit } from "@/src/lib/auditLogger";
import { useAuth } from "../../context/AuthContext";
import { useDoctors, useCreateAppointment } from "../Appointments/hooks";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { computeTotalWithVat } from "../Billing/billingTypes";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { format, isValid, parseISO } from "date-fns";
import {
  ClipboardList, Pill, Save, Trash2, Plus, ArrowLeft, Loader2,
  Thermometer, Activity, HeartPulse, Droplets, Scale, AlertCircle,
  FlaskConical, Bone, Calendar, ChevronRight, Droplet, AlertTriangle,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { TimePicker } from "@/components/ui/time-picker";
import SearchableSelect from "@/components/ui/searchable-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import OrderResultDialog, { type SavedOrderTarget } from "./OrderResultDialog";

const PATIENT_OPTION_COLUMNS = "id, patient_id, first_name, last_name, date_of_birth, blood_group, allergies";
const MEDICATION_OPTION_COLUMNS = "id, name, strength, unit_price";
const LAB_TEST_OPTION_COLUMNS = "id, name, price, category";
const RADIOLOGY_EXAM_OPTION_COLUMNS = "id, name, price, category:radiology_categories(name)";
const ACTIVE_CONSULTATION_COLUMNS = [
  "id",
  "patient_id",
  "doctor_id",
  "status",
  "chief_complaint",
  "symptoms",
  "diagnosis",
  "clinical_notes",
  "treatment_plan",
  "follow_up_date",
  "created_at",
].join(", ");
const PRESCRIPTION_WITH_ITEMS_COLUMNS = [
  "id",
  "status",
  "consultation_id",
  "patient_id",
  "date",
  "items:prescription_items(id, dosage, frequency, duration, instructions, quantity, medication:medications(name, strength))",
].join(", ");
const LAB_REQUEST_WITH_TEST_COLUMNS = "id, consultation_id, patient_id, test_id, status, payment_status, invoice_id, created_at, test:lab_tests(name, category, price)";
const RADIOLOGY_REQUEST_WITH_EXAM_COLUMNS = "id, consultation_id, patient_id, exam_id, status, payment_status, invoice_id, created_at, exam:radiology_exams(name, price, category:radiology_categories(name))";

const consultationSchema = z.object({
  patientId: z.string().optional(),
  chiefComplaint: z.string().optional(),
  symptoms: z.string().optional(),
  diagnosis: z.string().optional(),
  clinicalNotes: z.string().optional(),
  treatmentPlan: z.string().optional(),
  followUpDoctorId: z.string().optional(),
  followUpDate: z.string().optional(),
  followUpTime: z.string().optional(),
  prescriptions: z.array(z.object({
    medicationId: z.string().min(1, "Please select a medication for each prescription row."),
    medicationName: z.string().optional(),
    dosage: z.string(),
    frequency: z.string(),
    duration: z.string(),
    instructions: z.string().optional(),
    route: z.string().optional(),
    quantity: z.number().optional(),
  })).optional(),
  labRequests: z.array(z.object({
    testId: z.string().min(1, "Please select a test for each laboratory request."),
  })).optional(),
  radiologyRequests: z.array(z.object({
    examId: z.string().min(1, "Please select an exam for each radiology request."),
  })).optional(),
});

function parsePatientDob(dob?: string | null): Date | null {
  if (!dob) return null;
  const parsed = parseISO(dob);
  if (isValid(parsed)) return parsed;
  const fallback = new Date(dob);
  return isValid(fallback) ? fallback : null;
}

function computeAge(dob?: string | null): number | null {
  const birth = parsePatientDob(dob);
  if (!birth) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const monthDiff = now.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) age--;
  return age >= 0 ? age : null;
}

function formatPatientDob(dob?: string | null): string {
  const birth = parsePatientDob(dob);
  return birth ? format(birth, "MMM d, yyyy") : "—";
}

function firstFormErrorMessage(fieldErrors: any): string | null {
  if (!fieldErrors) return null;
  if (typeof fieldErrors.message === "string" && fieldErrors.message) return fieldErrors.message;
  if (Array.isArray(fieldErrors)) {
    for (const item of fieldErrors) {
      const message = firstFormErrorMessage(item);
      if (message) return message;
    }
    return null;
  }
  if (typeof fieldErrors === "object") {
    for (const key of Object.keys(fieldErrors)) {
      const message = firstFormErrorMessage(fieldErrors[key]);
      if (message) return message;
    }
  }
  return null;
}

const ConsultationWorkspace = () => {
  const { patientId, hospital_slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { settings } = useGlobalSettings();
  const { user } = useAuth();
  const [selectedPatient, setSelectedPatient] = useState<any>(null);
  const [consultationId, setConsultationId] = useState<string | null>(null);
  const consultationIdRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPrescriptions, setSavedPrescriptions] = useState<any[]>([]);
  const [savedLabs, setSavedLabs] = useState<any[]>([]);
  const [savedRadiology, setSavedRadiology] = useState<any[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<SavedOrderTarget | null>(null);
  const [showPatientSelector, setShowPatientSelector] = useState(false);

  const form = useForm({
    resolver: zodResolver(consultationSchema),
    defaultValues: {
      prescriptions: [],
      labRequests: [],
      radiologyRequests: [],
    },
  });
  const { register, handleSubmit, control, setValue, reset, watch, formState: { errors } } = form;
  const watchPrescriptions = watch("prescriptions");
  const watchLabRequests = watch("labRequests");
  const watchRadiologyRequests = watch("radiologyRequests");

  const { fields: prescriptionFields, append: appendPrescription, remove: removePrescription, replace: replacePrescriptions } = useFieldArray({ control, name: "prescriptions" as any });
  const { fields: labFields, append: appendLab, remove: removeLab, replace: replaceLabs } = useFieldArray({ control, name: "labRequests" as any });
  const { fields: radFields, append: appendRad, remove: removeRad, replace: replaceRads } = useFieldArray({ control, name: "radiologyRequests" as any });

  const { data: patients, isLoading: patientsLoading } = useQuery({
    queryKey: ["patients", "consultation-workspace"],
    queryFn: async () => {
      const { data, error } = await supabase.from("patients").select(PATIENT_OPTION_COLUMNS).order("registration_date", { ascending: false }).limit(1000);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: medications } = useQuery({
    queryKey: ["medications"],
    queryFn: async () => {
      const { data, error } = await supabase.from("medications").select(MEDICATION_OPTION_COLUMNS).order("name", { ascending: true }).limit(1000);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: doctors = [] } = useDoctors();

  const { data: labTests } = useQuery({
    queryKey: ["labTests"],
    queryFn: async () => {
      const { data, error } = await supabase.from("lab_tests").select(LAB_TEST_OPTION_COLUMNS).eq("status", "active").order("name", { ascending: true }).limit(1000);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: radiologyExams } = useQuery({
    queryKey: ["radiologyExams"],
    queryFn: async () => {
      const { data, error } = await supabase.from("radiology_exams").select(RADIOLOGY_EXAM_OPTION_COLUMNS).eq("status", "active").order("name", { ascending: true }).limit(1000);
      if (error) throw error;
      return toCamel(data);
    },
  });

  const activePatient =
    selectedPatient ||
    (patientId && Array.isArray(patients)
      ? (patients as any[]).find((p: any) => p.id === patientId) || null
      : null);
  const lookupId = activePatient?.id || patientId;

  const { data: patientVitals } = useQuery({
    queryKey: ["patient-vitals-display", lookupId],
    queryFn: async () => {
      const { data, error } = await supabase.from("consultations").select("id, vital_signs(*)").eq("patient_id", lookupId).not("vital_signs", "is", null).order("created_at", { ascending: false }).limit(1);
      if (error) throw error;
      if (!data || data.length === 0) return null;
      const c = toCamel(data[0]);
      return c.vitalSigns ? { ...c.vitalSigns, consultationId: c.id } : null;
    },
    enabled: !!lookupId,
  });

  const { data: existingConsultation, isLoading: existingLoading } = useQuery({
    queryKey: ["existing-consultation", lookupId],
    queryFn: async () => {
      const { data, error } = await supabase.from("consultations").select(ACTIVE_CONSULTATION_COLUMNS).eq("patient_id", lookupId).in("status", ["VitalsRecorded", "InProgress"]).order("created_at", { ascending: false }).limit(1);
      if (error) throw error;
      return data && data.length > 0 ? toCamel(data[0]) : null;
    },
    enabled: !!lookupId,
  });

  const { data: existingPrescriptions } = useQuery({
    queryKey: ["existing-prescriptions", consultationId],
    queryFn: async () => {
      if (!consultationId) return [];
      const { data, error } = await supabase
        .from("prescriptions")
        .select(PRESCRIPTION_WITH_ITEMS_COLUMNS)
        .eq("consultation_id", consultationId)
        .order("date", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!consultationId,
  });

  const { data: existingLabRequests } = useQuery({
    queryKey: ["existing-labs", consultationId],
    queryFn: async () => {
      if (!consultationId) return [];
      const { data, error } = await supabase
        .from("lab_requests")
        .select(LAB_REQUEST_WITH_TEST_COLUMNS)
        .eq("consultation_id", consultationId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!consultationId,
  });

  const { data: existingRadiologyRequests } = useQuery({
    queryKey: ["existing-radiology", consultationId],
    queryFn: async () => {
      if (!consultationId) return [];
      const { data, error } = await supabase
        .from("radiology_requests")
        .select(RADIOLOGY_REQUEST_WITH_EXAM_COLUMNS)
        .eq("consultation_id", consultationId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return toCamel(data || []);
    },
    enabled: !!consultationId,
  });

  useEffect(() => {
    if (patientId && Array.isArray(patients)) {
      const p = patients.find((p: any) => p.id === patientId);
      if (p) {
        setSelectedPatient(p);
        setValue("patientId", p.id as any);
      }
    }
  }, [patientId, patients]);

  useEffect(() => {
    if (existingConsultation) {
      const cId = existingConsultation.id;
      setConsultationId(cId);
      consultationIdRef.current = cId;
      setValue(
        "chiefComplaint",
        existingConsultation.chiefComplaint === "Vitals Check"
          ? ""
          : existingConsultation.chiefComplaint || ""
      );
      setValue("symptoms", existingConsultation.symptoms || "");
      setValue("diagnosis", existingConsultation.diagnosis || "");
      setValue("clinicalNotes", existingConsultation.clinicalNotes || "");
      setValue("treatmentPlan", existingConsultation.treatmentPlan || "");
      setValue("followUpDate", existingConsultation.followUpDate ? existingConsultation.followUpDate.substring(0, 10) : "");

      if (existingConsultation.status === "VitalsRecorded") {
        supabase.from("consultations").update({ status: "InProgress" }).eq("id", cId).then(() => {
          queryClient.invalidateQueries({ queryKey: ["consultations"] });
        });
      }
    }
  }, [existingConsultation]);

  useEffect(() => {
    setSavedPrescriptions(existingPrescriptions || []);
  }, [existingPrescriptions]);

  useEffect(() => {
    setSavedLabs(existingLabRequests || []);
  }, [existingLabRequests]);

  useEffect(() => {
    setSavedRadiology(existingRadiologyRequests || []);
  }, [existingRadiologyRequests]);

  const clearFeedback = () => { setError(null); };

  const ensureConsultation = async (pId: string): Promise<string> => {
    if (consultationIdRef.current) return consultationIdRef.current;
    const { data: existing } = await supabase.from("consultations").select("id").eq("patient_id", pId).in("status", ["VitalsRecorded", "InProgress"]).order("created_at", { ascending: false }).limit(1);
    if (existing && existing.length > 0) {
      consultationIdRef.current = existing[0].id;
      setConsultationId(existing[0].id);
      return existing[0].id;
    }
    const { data, error } = await supabase.from("consultations").insert({
      patient_id: pId,
      doctor_id: user?.id,
      status: "InProgress",
      chief_complaint: watch("chiefComplaint") || "",
    }).select("id").single();
    if (error) throw error;
    consultationIdRef.current = data.id;
    setConsultationId(data.id);
    logAudit("Started consultation", "Consultation", data.id);
    return data.id;
  };

  const createAppt = useCreateAppointment();

  const saveClinicalNotes = useMutation({
    mutationFn: async (formData: any) => {
      const pId = formData.patientId || selectedPatient?.id;
      if (!pId) throw new Error("No patient selected");
      const cId = await ensureConsultation(pId);
      const { error } = await supabase.from("consultations").update({
        chief_complaint: formData.chiefComplaint || "",
        symptoms: formData.symptoms || null,
        diagnosis: formData.diagnosis || null,
        clinical_notes: formData.clinicalNotes || null,
        treatment_plan: formData.treatmentPlan || null,
      }).eq("id", cId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Clinical notes saved");
      queryClient.refetchQueries({ queryKey: ["consultations"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to save clinical notes");
    },
  });

  const savePrescriptions = useMutation({
    mutationFn: async () => {
      const items = watchPrescriptions || [];
      if (items.length === 0) return null;
      const pId = selectedPatient?.id;
      if (!pId) throw new Error("No patient selected");
      const cId = await ensureConsultation(pId);
      const { data: prescription, error: rxError } = await supabase.from("prescriptions").insert({
        patient_id: pId, doctor_id: user?.id, consultation_id: cId, status: "Pending",
      }).select(PRESCRIPTION_WITH_ITEMS_COLUMNS).single();
      if (rxError) throw rxError;
      const itemRows = items.map((p: any) => ({
        prescription_id: prescription.id, medication_id: p.medicationId,
        dosage: p.dosage, frequency: p.frequency, duration: p.duration,
        instructions: p.route || null, quantity: Number(p.quantity) || 1,
      }));
      const { error: itemsError } = await supabase.from("prescription_items").insert(itemRows);
      if (itemsError) throw itemsError;
      const medIds = items.map((p: any) => p.medicationId);
      const { data: medPrices } = await supabase.from("medications").select("id, unit_price").in("id", medIds);
      const priceMap = new Map((medPrices || []).map((m: any) => [m.id, m.unit_price || 0]));
      const subtotal = itemRows.reduce((sum, item) => {
        const unitPrice = Number(priceMap.get(item.medication_id) || 0);
        return sum + unitPrice * (Number(item.quantity) || 1);
      }, 0);
      const totalAmount = computeTotalWithVat(subtotal, settings.vatPercentage, settings.vatEnabled);
      const { error: invError } = await supabase.from("invoices").insert({
        invoice_number: `PHA-${Date.now()}`,
        patient_id: pId, prescription_id: prescription.id,
        source_type: "Pharmacy", status: "Unpaid",
        total_amount: totalAmount, amount_paid: 0, balance: totalAmount,
      });
      if (invError) throw invError;
      const { error: statusError } = await supabase.from("prescriptions").update({ status: "Unpaid" }).eq("id", prescription.id);
      if (statusError) throw statusError;
      const { data: fullRx } = await supabase.from("prescriptions").select(PRESCRIPTION_WITH_ITEMS_COLUMNS).eq("id", prescription.id).single();
      return toCamel(fullRx);
    },
    onSuccess: (savedRx) => {
      toast.success("Prescriptions saved");
      replacePrescriptions([]);
      if (savedRx) setSavedPrescriptions((prev) => [...prev, savedRx]);
      queryClient.refetchQueries({ queryKey: ["consultations"] });
      if (selectedPatient?.id) {
        queryClient.invalidateQueries({ queryKey: ["patient-rx", selectedPatient.id] });
      }
      queryClient.invalidateQueries({ queryKey: ["pharmacy-prescriptions"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to save prescriptions");
    },
  });

  const saveLabRequests = useMutation({
    mutationFn: async () => {
      const items = watchLabRequests || [];
      if (items.length === 0) return null;
      const pId = selectedPatient?.id;
      if (!pId) throw new Error("No patient selected");
      const cId = await ensureConsultation(pId);
      const inserts = items.map((lr: any) => ({
        patient_id: pId, test_id: lr.testId, consultation_id: cId, status: "Requested",
      }));
      const { data, error } = await supabase.from("lab_requests").insert(inserts).select(LAB_REQUEST_WITH_TEST_COLUMNS);
      if (error) throw error;
      const savedData = toCamel(data || []);
      for (const lr of savedData) {
        const testPrice = lr.test?.price || 0;
        const vatAmount = computeTotalWithVat(testPrice, settings.vatPercentage, settings.vatEnabled);
        const { data: inv, error: invError } = await supabase.from("invoices").insert({
          invoice_number: `LAB-${Date.now()}-${lr.id.substring(0, 8)}`,
          patient_id: pId,
          source_type: "Lab", status: "Unpaid",
          total_amount: vatAmount, amount_paid: 0, balance: vatAmount,
        }).select("id").single();
        if (invError) throw invError;
        await supabase.from("invoice_items").insert({
          invoice_id: inv.id, description: lr.test?.name || "Lab test",
          category: lr.test?.category ?? null,
          quantity: 1, unit_price: testPrice, total: testPrice,
        });
        await supabase.from("lab_requests").update({ invoice_id: inv.id, payment_status: "Unpaid" }).eq("id", lr.id);
      }
      return savedData;
    },
    onSuccess: (savedLabsData) => {
      toast.success("Lab requests saved");
      replaceLabs([]);
      if (savedLabsData && savedLabsData.length > 0) setSavedLabs((prev) => [...prev, ...savedLabsData]);
      queryClient.refetchQueries({ queryKey: ["consultations"] });
      queryClient.invalidateQueries({ queryKey: ["patient-labs"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to save lab requests");
    },
  });

  const saveRadiology = useMutation({
    mutationFn: async () => {
      const items = watchRadiologyRequests || [];
      if (items.length === 0) return null;
      const pId = selectedPatient?.id;
      if (!pId) throw new Error("No patient selected");
      const cId = await ensureConsultation(pId);
      const inserts = items.map((rr: any) => ({
        patient_id: pId, exam_id: rr.examId, consultation_id: cId, requested_by_id: user?.id, status: "Requested",
      }));
      const { data, error } = await supabase.from("radiology_requests").insert(inserts).select(RADIOLOGY_REQUEST_WITH_EXAM_COLUMNS);
      if (error) throw error;
      const savedData = toCamel(data || []);
      for (const rr of savedData) {
        const examPrice = rr.exam?.price || 0;
        const vatAmount = computeTotalWithVat(examPrice, settings.vatPercentage, settings.vatEnabled);
        const { data: inv, error: invError } = await supabase.from("invoices").insert({
          invoice_number: `RAD-${Date.now()}-${rr.id.substring(0, 8)}`,
          patient_id: pId,
          source_type: "Radiology", status: "Unpaid",
          total_amount: vatAmount, amount_paid: 0, balance: vatAmount,
        }).select("id").single();
        if (invError) throw invError;
        await supabase.from("invoice_items").insert({
          invoice_id: inv.id, description: rr.exam?.name || "Radiology exam",
          category: rr.exam?.category?.name ?? null,
          quantity: 1, unit_price: examPrice, total: examPrice,
        });
        await supabase.from("radiology_requests").update({ invoice_id: inv.id, payment_status: "Unpaid" }).eq("id", rr.id);
      }
      return savedData;
    },
    onSuccess: (savedRadData) => {
      toast.success("Radiology requests saved");
      replaceRads([]);
      if (savedRadData && savedRadData.length > 0) setSavedRadiology((prev) => [...prev, ...savedRadData]);
      queryClient.refetchQueries({ queryKey: ["consultations"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
      queryClient.invalidateQueries({ queryKey: ["patient-radiology-requests"] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to save radiology requests");
    },
  });

  const completeConsultation = useMutation({
    mutationFn: async (formData: any) => {
      const pId = formData.patientId || selectedPatient?.id;
      if (!pId) throw new Error("No patient selected");
      let cId = consultationIdRef.current;

      if (!cId) {
        const { data, error } = await supabase.from("consultations").select("id").eq("patient_id", pId).in("status", ["VitalsRecorded", "InProgress"]).order("created_at", { ascending: false }).limit(1);
        if (error) throw error;
        cId = data?.[0]?.id || null;
      }

      if (cId) {
        const { error } = await supabase.from("consultations").update({
          chief_complaint: formData.chiefComplaint || "",
          symptoms: formData.symptoms || null,
          diagnosis: formData.diagnosis || null,
          clinical_notes: formData.clinicalNotes || null,
          treatment_plan: formData.treatmentPlan || null,
          follow_up_date: formData.followUpDate || null,
          status: "Completed",
        }).eq("id", cId);
        if (error) throw error;
        consultationIdRef.current = cId;
      } else {
        const { data, error } = await supabase.from("consultations").insert({
          patient_id: pId, doctor_id: user?.id,
          chief_complaint: formData.chiefComplaint || "",
          symptoms: formData.symptoms || null,
          diagnosis: formData.diagnosis || null,
          clinical_notes: formData.clinicalNotes || null,
          treatment_plan: formData.treatmentPlan || null,
          follow_up_date: formData.followUpDate || null,
          status: "Completed",
        }).select("id").single();
        if (error) throw error;
        cId = data.id;
        consultationIdRef.current = data.id;
      }

      if (formData.prescriptions?.length > 0) {
        const { data: prescription, error: rxError } = await supabase.from("prescriptions").insert({
          patient_id: pId, doctor_id: user?.id, consultation_id: cId, status: "Pending",
        }).select("id").single();
        if (rxError) throw rxError;
        const itemRows = formData.prescriptions.map((p: any) => ({
          prescription_id: prescription.id, medication_id: p.medicationId,
          dosage: p.dosage, frequency: p.frequency, duration: p.duration,
          instructions: p.route || null, quantity: Number(p.quantity) || 1,
        }));
        const { error: itemsError } = await supabase.from("prescription_items").insert(itemRows);
        if (itemsError) throw itemsError;
        const medIds = formData.prescriptions.map((p: any) => p.medicationId);
        const { data: medPrices } = await supabase.from("medications").select("id, unit_price").in("id", medIds);
        const priceMap = new Map((medPrices || []).map((m: any) => [m.id, m.unit_price || 0]));
        const subtotal = itemRows.reduce((sum, item) => {
          const unitPrice = Number(priceMap.get(item.medication_id) || 0);
          return sum + unitPrice * (Number(item.quantity) || 1);
        }, 0);
        const totalAmount = computeTotalWithVat(subtotal, settings.vatPercentage, settings.vatEnabled);
        const { error: invError } = await supabase.from("invoices").insert({
          invoice_number: `PHA-${Date.now()}`,
          patient_id: pId, prescription_id: prescription.id,
          source_type: "Pharmacy", status: "Unpaid",
          total_amount: totalAmount, amount_paid: 0, balance: totalAmount,
        });
        if (invError) throw invError;
        const { error: statusError } = await supabase.from("prescriptions").update({ status: "Unpaid" }).eq("id", prescription.id);
        if (statusError) throw statusError;
      }

      if (formData.labRequests?.length > 0) {
        const labInserts = formData.labRequests.map((lr: any) => ({
          patient_id: pId, test_id: lr.testId, consultation_id: cId, status: "Requested",
        }));
        const { data: savedLabs, error } = await supabase.from("lab_requests").insert(labInserts).select(LAB_REQUEST_WITH_TEST_COLUMNS);
        if (error) throw error;
        for (const lr of toCamel(savedLabs || [])) {
          const testPrice = lr.test?.price || 0;
          const vatAmount = computeTotalWithVat(testPrice, settings.vatPercentage, settings.vatEnabled);
          const { data: inv, error: invError } = await supabase.from("invoices").insert({
            invoice_number: `LAB-${Date.now()}-${lr.id.substring(0, 8)}`,
            patient_id: pId,
            source_type: "Lab", status: "Unpaid",
            total_amount: vatAmount, amount_paid: 0, balance: vatAmount,
          }).select("id").single();
          if (invError) throw invError;
          await supabase.from("invoice_items").insert({
            invoice_id: inv.id, description: lr.test?.name || "Lab test",
            category: lr.test?.category ?? null,
            quantity: 1, unit_price: testPrice, total: testPrice,
          });
          await supabase.from("lab_requests").update({ invoice_id: inv.id, payment_status: "Unpaid" }).eq("id", lr.id);
        }
      }

      if (formData.radiologyRequests?.length > 0) {
        const radInserts = formData.radiologyRequests.map((rr: any) => ({
          patient_id: pId, exam_id: rr.examId, consultation_id: cId, requested_by_id: user?.id, status: "Requested",
        }));
        const { data: savedRads, error } = await supabase.from("radiology_requests").insert(radInserts).select(RADIOLOGY_REQUEST_WITH_EXAM_COLUMNS);
        if (error) throw error;
        for (const rr of toCamel(savedRads || [])) {
          const examPrice = rr.exam?.price || 0;
          const vatAmount = computeTotalWithVat(examPrice, settings.vatPercentage, settings.vatEnabled);
          const { data: inv, error: invError } = await supabase.from("invoices").insert({
            invoice_number: `RAD-${Date.now()}-${rr.id.substring(0, 8)}`,
            patient_id: pId,
            source_type: "Radiology", status: "Unpaid",
            total_amount: vatAmount, amount_paid: 0, balance: vatAmount,
          }).select("id").single();
          if (invError) throw invError;
          await supabase.from("invoice_items").insert({
            invoice_id: inv.id, description: rr.exam?.name || "Radiology exam",
            category: rr.exam?.category?.name ?? null,
            quantity: 1, unit_price: examPrice, total: examPrice,
          });
          await supabase.from("radiology_requests").update({ invoice_id: inv.id, payment_status: "Unpaid" }).eq("id", rr.id);
        }
      }

      if (formData.followUpDate && formData.followUpTime) {
        const startTime = new Date(`${formData.followUpDate}T${formData.followUpTime}`);
        const endTime = new Date(startTime.getTime() + 30 * 60 * 1000);
        await supabase.from("appointments").insert({
          patient_id: pId,
          doctor_id: formData.followUpDoctorId || user?.id,
          start_time: startTime.toISOString(),
          end_time: endTime.toISOString(),
          reason: `Follow-up: ${formData.chiefComplaint || "Consultation"}`,
          status: "Confirmed",
        });
      }
    },
    onSuccess: async () => {
      toast.success("Consultation completed successfully");
      const cId = consultationIdRef.current;
      await queryClient.refetchQueries({ queryKey: ["consultations"] });
      queryClient.invalidateQueries({ queryKey: ["patient-consultations"] });
      queryClient.invalidateQueries({ queryKey: ["all-vitals"] });
      if (selectedPatient?.id) {
        queryClient.invalidateQueries({ queryKey: ["patient-rx", selectedPatient.id] });
      }
      queryClient.invalidateQueries({ queryKey: ["patient-labs"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
      queryClient.invalidateQueries({ queryKey: ["appointments"] });
      if (cId) logAudit("Completed consultation", "Consultation", cId);
      reset();
      setConsultationId(null);
      consultationIdRef.current = null;
      setSelectedPatient(null);
      setSavedPrescriptions([]);
      setSavedLabs([]);
      setSavedRadiology([]);
      navigate(`/${hospital_slug}/consultations`);
    },
    onError: (err: any) => {
      setError(err?.message || "Failed to complete consultation");
      toast.error(err?.message || "Failed to complete consultation");
    },
  });

  const onComplete = (data: any) => {
    setError(null);
    const pId = data.patientId || selectedPatient?.id;
    if (!pId) { setError("No patient selected. Please select a patient first."); return; }
    completeConsultation.mutate(data);
  };

  const onFormError = (formErrors: any) => {
    const first = Object.entries(formErrors)[0];
    const detail = firstFormErrorMessage(formErrors);
    const message =
      detail ||
      (first ? `${first[0]} is invalid.` : "Please fix the form errors before submitting.");
    setError(message);
    toast.error(message);
  };

  const handleSaveFollowUp = () => {
    if (!selectedPatient?.id) {
      setError("Please select a patient first");
      return;
    }
    const doctorId = watch("followUpDoctorId");
    const followUpDate = watch("followUpDate");
    const followUpTime = watch("followUpTime");
    if (!doctorId || !followUpDate || !followUpTime) {
      setError("Please select doctor, date, and time for follow-up");
      return;
    }
    const startTime = new Date(`${followUpDate}T${followUpTime}`);
    const endTime = new Date(startTime.getTime() + 30 * 60 * 1000);
    createAppt.mutate(
      {
        patientId: selectedPatient.id,
        doctorId,
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        reason: "Follow-up appointment",
        status: "Confirmed",
      },
      {
        onSuccess: () => {
          toast.success("Follow-up appointment saved");
          setValue("followUpDoctorId", "" as any);
          setValue("followUpDate", "" as any);
          setValue("followUpTime", "" as any);
        },
        onError: (err: any) => {
          setError(err?.message || "Failed to save follow-up appointment");
        },
      }
    );
  };

  const patientFullName = activePatient
    ? `${activePatient.firstName || ""} ${activePatient.lastName || ""}`.trim() || "Unnamed patient"
    : "—";
  const patientAge = computeAge(activePatient?.dateOfBirth);
  const patientAllergies =
    typeof activePatient?.allergies === "string" ? activePatient.allergies.trim() : "";
  const showPatientSelectorCard = !patientId && (!activePatient || showPatientSelector);

  if (patientsLoading || existingLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-500 max-w-5xl mx-auto pb-20">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-6 w-48" />
          </div>
          <Skeleton className="h-9 w-28 rounded-md" />
        </div>
        <div className="space-y-6">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <>
      <form onSubmit={handleSubmit(onComplete, onFormError)} className="space-y-8 animate-in fade-in duration-500 max-w-5xl mx-auto pb-20">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button type="button" variant="ghost" size="icon" onClick={() => navigate(`/${hospital_slug}/consultations`)} className="h-9 w-9">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900">Clinical Workspace</h1>
              <p className="text-slate-500 mt-1">
                {patientId ? "Continue patient encounter" : "Start a new patient encounter"}
              </p>
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {showPatientSelectorCard ? (
          <Card className="border-none shadow-sm ring-1 ring-slate-200">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Encounter Details</CardTitle>
                <CardDescription>Select a patient</CardDescription>
              </div>
              {selectedPatient && (
                <Button type="button" variant="outline" size="sm" onClick={() => setShowPatientSelector(false)}>
                  Cancel
                </Button>
              )}
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2 md:col-span-2">
                <Label>Patient</Label>
                <SearchableSelect
                  value={selectedPatient?.id || ""}
                  onValueChange={(val) => {
                    const p = Array.isArray(patients) ? patients.find((p: any) => p.id === val) : null;
                    setSelectedPatient(p);
                    setShowPatientSelector(false);
                    reset({
                      patientId: val,
                      prescriptions: [],
                      labRequests: [],
                      radiologyRequests: [],
                    });
                    setConsultationId(null);
                    consultationIdRef.current = null;
                    setSavedPrescriptions([]);
                    setSavedLabs([]);
                    setSavedRadiology([]);
                    setSelectedOrder(null);
                    clearFeedback();
                  }}
                  placeholder="Search or select patient..."
                  options={(Array.isArray(patients) ? patients : []).map((p: any) => ({ value: p.id, label: `${p.firstName} ${p.lastName} (${p.patientId})` }))}
                />
              </div>
            </CardContent>
          </Card>
        ) : activePatient ? (
          <Card className="border-none shadow-sm ring-1 ring-slate-200">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Patient Details</CardTitle>
                <CardDescription>Verify patient identity before continuing the encounter</CardDescription>
              </div>
              {!patientId && (
                <Button type="button" variant="outline" size="sm" onClick={() => setShowPatientSelector(true)}>
                  Change Patient
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
                <div className="col-span-2 sm:col-span-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Patient Name</p>
                  <p className="mt-1 text-lg font-semibold text-slate-900">{patientFullName}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Folder Number</p>
                  <p className="mt-1 break-words text-sm font-medium text-slate-800">{activePatient.patientId || "—"}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Date of Birth</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-slate-800">
                    <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {formatPatientDob(activePatient.dateOfBirth)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Age</p>
                  <p className="mt-1 text-sm font-medium text-slate-800">
                    {patientAge != null ? `${patientAge} year${patientAge === 1 ? "" : "s"}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Blood Type</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-slate-800">
                    <Droplet className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    {activePatient.bloodGroup || "—"}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Allergies</p>
                  {patientAllergies ? (
                    <p className="mt-1 inline-flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-sm font-medium text-amber-800">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">{patientAllergies}</span>
                    </p>
                  ) : (
                    <p className="mt-1 text-sm font-medium text-slate-500">None recorded</p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-none shadow-sm ring-1 ring-slate-200">
            <CardContent className="p-6 text-sm text-slate-500">
              Patient details could not be loaded. Please return to consultations and try again.
            </CardContent>
          </Card>
        )}

        {activePatient && !showPatientSelectorCard && (
        <div className="space-y-8">
          {patientVitals && (
            <Card className="border-none shadow-sm ring-1 ring-slate-200 bg-gradient-to-r from-blue-50/30 to-transparent">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Activity className="w-4 h-4 text-blue-500" />
                  <span className="text-sm font-bold text-slate-700">Recorded Vital Signs</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-sm">
                  {patientVitals.temperature != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">Temp</span><span className="font-semibold text-slate-900 flex items-center gap-1"><Thermometer className="w-3 h-3 text-rose-400" />{patientVitals.temperature}°C</span></div>
                  )}
                  {patientVitals.bloodPressure && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">BP</span><span className="font-semibold text-slate-900 flex items-center gap-1"><HeartPulse className="w-3 h-3 text-red-400" />{patientVitals.bloodPressure}</span></div>
                  )}
                  {patientVitals.pulseRate != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">Pulse</span><span className="font-semibold text-slate-900">{patientVitals.pulseRate} bpm</span></div>
                  )}
                  {patientVitals.oxygenSaturation != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">SpO₂</span><span className="font-semibold text-slate-900 flex items-center gap-1"><Droplets className="w-3 h-3 text-blue-400" />{patientVitals.oxygenSaturation}%</span></div>
                  )}
                  {patientVitals.weight != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">Weight</span><span className="font-semibold text-slate-900 flex items-center gap-1"><Scale className="w-3 h-3 text-slate-400" />{patientVitals.weight} kg</span></div>
                  )}
                  {patientVitals.respiratoryRate != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">RR</span><span className="font-semibold text-slate-900">{patientVitals.respiratoryRate} /min</span></div>
                  )}
                  {patientVitals.bmi != null && (
                    <div className="bg-white rounded-lg p-2.5 shadow-sm"><span className="text-[10px] font-bold uppercase text-slate-400 block">BMI</span><span className="font-semibold text-slate-900">{patientVitals.bmi}</span></div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <Tabs defaultValue="clinical" className="w-full">
            <TabsList className="bg-white border p-1 h-auto mb-6 overflow-x-auto flex-nowrap">
              <TabsTrigger value="clinical" className="gap-2 px-4 py-2">
                <ClipboardList className="w-4 h-4" /> Clinical Notes
              </TabsTrigger>
              <TabsTrigger value="orders" className="gap-2 px-4 py-2">
                <Pill className="w-4 h-4" /> Orders & Prescriptions
              </TabsTrigger>
            </TabsList>

            <TabsContent value="clinical" className="space-y-6">
              <Card className="border-none shadow-sm ring-1 ring-slate-200">
                <CardContent className="pt-6 grid gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="chiefComplaint">Chief Complaint <span className="text-red-500">*</span></Label>
                    <Input id="chiefComplaint" {...register("chiefComplaint")} placeholder="e.g. Persistent cough, chest pain..." className={errors.chiefComplaint ? "border-red-500" : ""} />
                    {errors.chiefComplaint && <p className="text-xs text-red-500">Chief complaint is required (min 3 characters)</p>}
                  </div>
                  <div className="grid md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <Label htmlFor="symptoms">Symptoms</Label>
                      <Textarea id="symptoms" {...register("symptoms")} placeholder="Record symptoms..." />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="diagnosis">Diagnosis</Label>
                      <Textarea id="diagnosis" {...register("diagnosis")} placeholder="Enter diagnosis..." />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="clinicalNotes">Clinical Observations</Label>
                    <Textarea id="clinicalNotes" {...register("clinicalNotes")} placeholder="Detailed examination notes..." className="min-h-[120px]" />
                  </div>
                  <div className="flex justify-end">
                    <Button type="button" size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={handleSubmit((data) => saveClinicalNotes.mutate(data), onFormError)} disabled={saveClinicalNotes.isPending}>
                      {saveClinicalNotes.isPending ? "Saving..." : <><Save className="w-3 h-3 mr-1" /> Save Clinical Notes</>}
                    </Button>
                  </div>
                  <div className="border-t pt-6">
                    <h3 className="text-base font-semibold text-slate-800 mb-4">Follow-up Appointment</h3>
                    <div className="grid md:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="followUpDoctor">Doctor</Label>
                        <select id="followUpDoctor" {...register("followUpDoctorId")} className="w-full h-10 px-3 rounded-md border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                          <option value="">Select doctor...</option>
                          {(doctors || []).map((doc: any) => (
                            <option key={doc.id} value={doc.id}>{doc.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label>Date</Label>
                        <DatePicker value={watch("followUpDate") || ""} onChange={(v) => setValue("followUpDate", v)} />
                      </div>
                      <div className="space-y-2">
                        <Label>Time</Label>
                        <TimePicker value={watch("followUpTime") || ""} onChange={(v) => setValue("followUpTime", v)} />
                      </div>
                    </div>
                    <div className="flex justify-end mt-4">
                      <Button type="button" size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={handleSaveFollowUp} disabled={createAppt.isPending}>
                        {createAppt.isPending ? "Saving..." : <><Save className="w-3 h-3 mr-1" /> Save Follow-up</>}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="orders" className="space-y-8">
              {/* Prescriptions */}
              <Card className="border-none shadow-sm ring-1 ring-slate-200">
                <CardHeader className="flex flex-row items-center justify-between border-b bg-slate-50/50">
                  <div>
                    <CardTitle className="text-lg">Prescriptions</CardTitle>
                    <CardDescription>Medications to be dispensed by pharmacy</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => appendPrescription({ medicationId: "", dosage: "", frequency: "", duration: "", route: "", quantity: 1 })}>
                      <Plus className="w-4 h-4 mr-2" /> Add Drug
                    </Button>
                    <Button type="button" size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => savePrescriptions.mutate()} disabled={savePrescriptions.isPending || (watchPrescriptions?.length || 0) === 0}>
                      {savePrescriptions.isPending ? "Saving..." : <><Save className="w-3 h-3 mr-1" /> Save</>}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {prescriptionFields.length === 0 ? (
                    <div className="p-12 text-center text-slate-400">No medications added</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {prescriptionFields.map((field, index) => (
                        <div key={field.id} className="p-4 grid grid-cols-2 md:grid-cols-7 gap-4 items-end">
                          <div className="md:col-span-2 space-y-2">
                            <Label>Medication</Label>
                            <SearchableSelect value={watchPrescriptions?.[index]?.medicationId || ""} onValueChange={(val) => {
                              setValue(`prescriptions.${index}.medicationId` as any, val as any);
                              const med = Array.isArray(medications) ? medications.find((m: any) => m.id === val) : null;
                              if (med) setValue(`prescriptions.${index}.medicationName` as any, med.name as any);
                            }} placeholder="Select drug" options={(Array.isArray(medications) ? medications : []).map((m: any) => ({ value: m.id, label: `${m.name} (${m.strength}) — ₦${m.unitPrice || 0}` }))} />
                          </div>
                          <div className="space-y-2">
                            <Label>Dosage</Label>
                            <Input {...register(`prescriptions.${index}.dosage` as any)} placeholder="1 tab, 5ml..." />
                          </div>
                          <div className="space-y-2">
                            <Label>Frequency</Label>
                            <Input {...register(`prescriptions.${index}.frequency` as any)} placeholder="OD, BD, TDS..." />
                          </div>
                          <div className="space-y-2">
                            <Label>Duration</Label>
                            <Input {...register(`prescriptions.${index}.duration` as any)} placeholder="5 days, 1 week..." />
                          </div>
                          <div className="space-y-2">
                            <Label>Route</Label>
                            <select {...register(`prescriptions.${index}.route` as any)} className="w-full h-10 px-3 rounded-md border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                              <option value="">Select...</option>
                              <option value="Oral">Oral</option>
                              <option value="IV">IV</option>
                              <option value="IM">IM</option>
                              <option value="Subcutaneous">Subcutaneous</option>
                              <option value="Topical">Topical</option>
                              <option value="Inhalation">Inhalation</option>
                              <option value="Ophthalmic">Ophthalmic</option>
                              <option value="Otic">Otic</option>
                              <option value="Rectal">Rectal</option>
                              <option value="Sublingual">Sublingual</option>
                            </select>
                          </div>
                          <div className="space-y-2">
                            <Label>Qty</Label>
                            <Input {...register(`prescriptions.${index}.quantity` as any)} type="number" min="1" defaultValue={1} placeholder="1" />
                          </div>
                          <Button type="button" variant="ghost" size="icon" className="text-rose-500" onClick={() => removePrescription(index)}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Lab Requests */}
              <Card className="border-none shadow-sm ring-1 ring-slate-200">
                <CardHeader className="flex flex-row items-center justify-between border-b bg-slate-50/50">
                  <div>
                    <CardTitle className="text-lg">Laboratory Requests</CardTitle>
                    <CardDescription>Tests to be performed in the lab</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => appendLab({ testId: "" })}>
                      <Plus className="w-4 h-4 mr-2" /> Add Test
                    </Button>
                    <Button type="button" size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => saveLabRequests.mutate()} disabled={saveLabRequests.isPending || (watchLabRequests?.length || 0) === 0}>
                      {saveLabRequests.isPending ? "Saving..." : <><Save className="w-3 h-3 mr-1" /> Save</>}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {labFields.length === 0 ? (
                    <div className="p-12 text-center text-slate-400">No laboratory tests requested</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {labFields.map((field, index) => (
                        <div key={field.id} className="p-4 flex items-end gap-6">
                          <div className="flex-1 space-y-2">
                            <Label>Test Name</Label>
                            <SearchableSelect value={watchLabRequests?.[index]?.testId || ""} onValueChange={(val) => setValue(`labRequests.${index}.testId` as any, val as any)} placeholder="Select laboratory test..." options={(Array.isArray(labTests) ? labTests : []).map((t: any) => ({ value: t.id, label: `${t.name} (₦${t.price})` }))} />
                          </div>
                          <Button type="button" variant="ghost" size="icon" className="text-rose-500" onClick={() => removeLab(index)}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Radiology Requests */}
              <Card className="border-none shadow-sm ring-1 ring-slate-200">
                <CardHeader className="flex flex-row items-center justify-between border-b bg-slate-50/50">
                  <div>
                    <CardTitle className="text-lg">Radiology Requests</CardTitle>
                    <CardDescription>Imaging exams to be performed</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => appendRad({ examId: "" })}>
                      <Plus className="w-4 h-4 mr-2" /> Add Exam
                    </Button>
                    <Button type="button" size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => saveRadiology.mutate()} disabled={saveRadiology.isPending || (watchRadiologyRequests?.length || 0) === 0}>
                      {saveRadiology.isPending ? "Saving..." : <><Save className="w-3 h-3 mr-1" /> Save</>}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {radFields.length === 0 ? (
                    <div className="p-12 text-center text-slate-400">No radiology exams requested</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {radFields.map((field, index) => (
                        <div key={field.id} className="p-4 flex items-end gap-6">
                          <div className="flex-1 space-y-2">
                            <Label>Exam</Label>
                            <SearchableSelect value={watchRadiologyRequests?.[index]?.examId || ""} onValueChange={(val) => setValue(`radiologyRequests.${index}.examId` as any, val as any)} placeholder="Select radiology exam..." options={(Array.isArray(radiologyExams) ? radiologyExams : []).map((e: any) => ({ value: e.id, label: `${e.name}${e.category?.name ? ` (${e.category.name})` : ""} — ₦${e.price}` }))} />
                          </div>
                          <Button type="button" variant="ghost" size="icon" className="text-rose-500" onClick={() => removeRad(index)}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Previously Saved Orders */}
              {(savedPrescriptions.length > 0 || savedLabs.length > 0 || savedRadiology.length > 0) && (
                <Card className="border-none shadow-sm ring-1 ring-slate-200 bg-slate-50/50">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm text-slate-500">Previously Saved Orders</CardTitle>
                    <CardDescription className="text-xs">Click any item to view its results or details</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-0">
                    {savedPrescriptions.length > 0 && (
                      <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400 mb-2 flex items-center gap-1"><Pill className="w-3 h-3" /> Saved Prescriptions</p>
                        <div className="space-y-2">
                          {savedPrescriptions.map((rx: any) => (
                            <button
                              key={rx.id}
                              type="button"
                              onClick={() => setSelectedOrder({ kind: "prescription", id: rx.id })}
                              aria-label={`View prescription details (${rx.status || "Pending"})`}
                              className="group w-full rounded-lg bg-white p-3 text-left text-sm ring-1 ring-transparent transition-colors hover:bg-blue-50/40 hover:ring-blue-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  {(rx.items || []).length > 0 ? (
                                    (rx.items || []).map((item: any, i: number) => (
                                      <div key={i} className="flex flex-wrap items-center justify-between gap-x-2">
                                        <span className="font-medium text-slate-900">
                                          {item.medication?.name || "Unknown"}
                                          {item.medication?.strength && <span className="text-slate-500 font-normal"> {item.medication.strength}</span>}
                                        </span>
                                        <span className="text-xs text-slate-500">{item.dosage} · {item.frequency} · {item.duration} · Qty: {item.quantity}</span>
                                      </div>
                                    ))
                                  ) : (
                                    <span className="text-xs text-slate-500">No medications recorded</span>
                                  )}
                                  <span className={`mt-1 inline-block text-[10px] font-medium ${rx.status === "Unpaid" ? "text-amber-600" : rx.status === "Paid" ? "text-emerald-600" : "text-slate-400"}`}>{rx.status || "Pending"}</span>
                                </div>
                                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-500" />
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {savedLabs.length > 0 && (
                      <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400 mb-2 flex items-center gap-1"><FlaskConical className="w-3 h-3" /> Saved Lab Requests</p>
                        <div className="space-y-2">
                          {savedLabs.map((lr: any) => (
                            <button
                              key={lr.id}
                              type="button"
                              onClick={() => setSelectedOrder({ kind: "lab", id: lr.id })}
                              title={`View ${lr.test?.name || "lab test"} result`}
                              className="group flex w-full items-center justify-between gap-3 rounded-lg border border-purple-100 bg-white px-3 py-2.5 text-left text-sm text-purple-700 ring-1 ring-transparent transition-colors hover:border-purple-300 hover:bg-purple-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                            >
                              <span className="min-w-0 break-words font-medium">{lr.test?.name || "Unknown test"}</span>
                              <span className="flex shrink-0 items-center gap-2">
                                <span className="text-[11px] font-medium text-purple-600">{lr.status || "Requested"}</span>
                                <ChevronRight className="h-4 w-4 text-purple-400 transition-transform group-hover:translate-x-0.5" />
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {savedRadiology.length > 0 && (
                      <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400 mb-2 flex items-center gap-1"><Bone className="w-3 h-3" /> Saved Radiology Requests</p>
                        <div className="space-y-2">
                          {savedRadiology.map((rr: any) => (
                            <button
                              key={rr.id}
                              type="button"
                              onClick={() => setSelectedOrder({ kind: "radiology", id: rr.id })}
                              title={`View ${rr.exam?.name || "radiology exam"} report`}
                              className="group flex w-full items-center justify-between gap-3 rounded-lg border border-orange-100 bg-white px-3 py-2.5 text-left text-sm text-orange-700 ring-1 ring-transparent transition-colors hover:border-orange-300 hover:bg-orange-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                            >
                              <span className="min-w-0 break-words font-medium">{rr.exam?.name || "Unknown exam"}</span>
                              <span className="flex shrink-0 items-center gap-2">
                                <span className="text-[11px] font-medium text-orange-600">{rr.status || "Requested"}</span>
                                <ChevronRight className="h-4 w-4 text-orange-400 transition-transform group-hover:translate-x-0.5" />
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          </Tabs>

          <div className="flex justify-end gap-4">
            <Button type="button" variant="outline" className="h-12 px-8" onClick={() => navigate(`/${hospital_slug}/consultations`)}>Cancel</Button>
            <Button type="submit" className="h-12 px-8 bg-blue-600 hover:bg-blue-700 font-bold" disabled={completeConsultation.isPending}>
              {completeConsultation.isPending ? "Saving..." : (
                <><Save className="w-4 h-4 mr-2" /> Complete Consultation</>
              )}
            </Button>
          </div>
        </div>
      )}
      </form>
      <OrderResultDialog target={selectedOrder} onClose={() => setSelectedOrder(null)} />
    </>
  );
};

export default ConsultationWorkspace;
