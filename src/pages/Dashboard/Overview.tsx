import { Suspense, lazy, useState, useEffect, useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getBranchScope, supabase } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { useBranch, ALL_BRANCHES } from "@/src/context/BranchContext";
import {
  Users,
  ClipboardList,
  FlaskConical,
  Scan,
  Pill,
  Bed,
  CreditCard,
  Calculator,
  UserPlus,
  BarChart3,
  Calendar,
  Clock,
  ArrowRight,
  AlertCircle,
  MapPin,
  MessageSquare,
  Building2,
  Lock,
} from "lucide-react";
import type { WardConfig } from "@/src/pages/Inpatient/inpatientTypes";
import { Skeleton } from "@/components/ui/skeleton";
import { CardGridSkeleton } from "@/src/components/skeletons/CardGridSkeleton";
import { toast } from "sonner";

interface DashboardStats {
  totalPatients: number;
  consultationsToday: number;
  pendingLabs: number;
  pendingScans: number;
  pendingRx: number;
  bedOccupancy: number;
  dailyRevenue: number;
  outstandingClaims: number;
  activeStaff: number;
}

interface AppointmentRow {
  id: string;
  start_time: string;
  status: string;
  patients: { first_name: string; last_name: string } | null;
}

const NewAdmissionWizard = lazy(() => import("@/src/pages/Inpatient/components/NewAdmissionWizard"));

async function fetchStaffCount(): Promise<number> {
  const scope = getBranchScope();
  const branchId = scope.enabled && scope.schemaReady && !scope.readAll ? scope.branchId : null;

  if (branchId) {
    const [assignRes, primaryRes] = await Promise.all([
      (supabase as any).from("staff_branch_assignments").select("staff_id").eq("branch_id", branchId),
      (supabase as any).from("staff").select("staff_id").eq("primary_branch_id", branchId),
    ]);

    // If both lookups failed (e.g. schema not ready), fall back to tenant-wide count.
    if (assignRes.error && primaryRes.error) {
      const { count } = await supabase.from("staff").select("staff_id", { count: "exact", head: true });
      return count || 0;
    }
    // If assignments table is unavailable but primary lookup worked, avoid undercounting.
    if (assignRes.error && !primaryRes.error) {
      const { count } = await supabase.from("staff").select("staff_id", { count: "exact", head: true });
      return count || 0;
    }

    const ids = new Set<string>();
    if (!assignRes.error) for (const row of (assignRes.data || []) as any[]) if (row?.staff_id) ids.add(String(row.staff_id));
    if (!primaryRes.error) for (const row of (primaryRes.data || []) as any[]) if (row?.staff_id) ids.add(String(row.staff_id));
    return ids.size;
  }

  const { count } = await supabase.from("staff").select("staff_id", { count: "exact", head: true });
  return count || 0;
}

async function fetchStats(): Promise<DashboardStats> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const [
    { count: totalPatients },
    { count: consultationsToday },
    { count: pendingLabs },
    { count: pendingScans },
    { count: pendingRx },
    { count: totalBeds },
    { count: occupiedBeds },
    { data: dailyPayments },
    { count: unpaidInvoices },
    activeStaff,
  ] = await Promise.all([
    supabase.from("patients").select("id", { count: "exact", head: true }),
    supabase.from("consultations").select("id", { count: "exact", head: true })
      .gte("created_at", today.toISOString()).lt("created_at", tomorrow.toISOString()),
    supabase.from("lab_requests").select("id", { count: "exact", head: true })
      .neq("status", "Completed"),
    supabase.from("radiology_requests").select("id", { count: "exact", head: true })
      .neq("status", "Completed"),
    supabase.from("prescriptions").select("id", { count: "exact", head: true })
      .eq("status", "Paid"),
    supabase.from("beds").select("id", { count: "exact", head: true }),
    supabase.from("beds").select("id", { count: "exact", head: true }).eq("status", "Occupied"),
    supabase.from("invoices").select("amount_paid")
      .eq("status", "Paid")
      .gte("paid_at", today.toISOString()).lt("paid_at", tomorrow.toISOString()),
    supabase.from("invoices").select("id", { count: "exact", head: true })
      .neq("status", "Paid"),
    fetchStaffCount(),
  ]);

  return {
    totalPatients: totalPatients || 0,
    consultationsToday: consultationsToday || 0,
    pendingLabs: pendingLabs || 0,
    pendingScans: pendingScans || 0,
    pendingRx: pendingRx || 0,
    bedOccupancy: totalBeds ? Math.round(((occupiedBeds || 0) / totalBeds) * 100) : 0,
    dailyRevenue: (dailyPayments || []).reduce((sum: number, p: any) => sum + (p.amount_paid || 0), 0) || 0,
    outstandingClaims: unpaidInvoices || 0,
    activeStaff: activeStaff || 0,
  };
}

async function fetchUpcomingAppointments(): Promise<AppointmentRow[]> {
  const { data } = await supabase
    .from("appointments")
    .select("id, start_time, status, patients(id, first_name, last_name)")
    .gte("start_time", new Date().toISOString())
    .order("start_time", { ascending: true })
    .limit(5);
  return (data || []) as AppointmentRow[];
}

const statusColor = (status: string) => {
  switch (status) {
    case "Confirmed": return "text-blue-600 bg-blue-50";
    case "Waiting": return "text-amber-600 bg-amber-50";
    case "Ongoing": return "text-emerald-600 bg-emerald-50";
    case "Completed": return "text-slate-500 bg-slate-100";
    case "Cancelled": return "text-red-600 bg-red-50";
    default: return "text-slate-500 bg-slate-100";
  }
};

const ModuleCard = ({
  icon: Icon,
  label,
  metric,
  href,
  color,
  bg,
  onClick,
}: {
  icon: any;
  label: string;
  metric: string;
  href: string;
  color: string;
  bg: string;
  onClick: (href: string) => void;
  key?: string;
}) => (
  <button
    onClick={() => onClick(href)}
    className="group relative flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-center shadow-sm transition-all hover:border-blue-300 hover:shadow-lg hover:-translate-y-1 hover:bg-blue-50/30 sm:p-4"
  >
    <div className={`flex w-9 h-9 items-center justify-center rounded-lg ${bg} ${color} sm:w-10 sm:h-10`}>
      <Icon className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2} />
    </div>
    <div className="flex flex-col gap-0.5">
      <span className="text-xs font-semibold text-slate-800 break-words w-full sm:text-sm">{label}</span>
      <span className="text-xs text-slate-500">{metric}</span>
    </div>
  </button>
);

const Overview = () => {
  const { settings } = useGlobalSettings();
  const navigate = useNavigate();
  const { hospital_slug } = useParams();
  const p = (path: string) => hospital_slug ? `/${hospital_slug}${path}` : path;
  const [currentTime, setCurrentTime] = useState(new Date());
  const [admitModalOpen, setAdmitModalOpen] = useState(false);
  const [wardConfiguration, setWardConfiguration] = useState<WardConfig[]>([]);
  const [attendingDoctors, setAttendingDoctors] = useState<string[]>([]);
  const {
    visibleBranches,
    currentBranchId,
    setCurrentBranchId,
    branchSystemReady,
    canViewAllBranches,
    canViewBranchSwitcher,
    singleAssignedBranch,
    canWrite,
    loading: branchLoading,
  } = useBranch();

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!admitModalOpen) return;
    let cancelled = false;

    async function load() {
      const { data: wardsData } = await supabase
        .from("wards")
        .select("*, department:departments(name), beds(*)")
        .order("name", { ascending: true });
      if (cancelled) return;

      const config: WardConfig[] = (wardsData || []).map((w: any) => ({
        wardId: w.id,
        name: w.name,
        department: w.department?.name ?? w.type ?? "General",
        totalBeds: w.beds?.length ?? 0,
        beds: (w.beds || []).map((b: any) => ({
          bedCode: b.bed_number,
          status: (b.status === "Occupied"
            ? "Occupied"
            : b.status === "Cleaning" || b.status === "Maintenance"
            ? "Maintenance/Sanitizing"
            : "Available") as "Available" | "Occupied" | "Maintenance/Sanitizing",
          price: b.price ?? 2500,
        })),
      }));
      setWardConfiguration(config);

      const [usersRes, staffRes] = await Promise.all([
        supabase.from("users").select("id, full_name").eq("role", "Doctor"),
        (adminSupabase as any).from("staff").select("id, name").eq("is_clinician", true),
      ]);
      if (cancelled) return;

      const doctorMap = new Map<string, string>();
      for (const u of (usersRes.data || []) as any[]) {
        if (u.full_name) doctorMap.set(u.id, u.full_name);
      }
      for (const s of (staffRes.data || []) as any[]) {
        if (s.name && !doctorMap.has(s.id)) doctorMap.set(s.id, s.name);
      }
      const names = Array.from(doctorMap.values()).sort();
      setAttendingDoctors(names.length > 0 ? names : ["Unassigned"]);
    }

    load();
    return () => { cancelled = true; };
  }, [admitModalOpen]);

  const { data: stats, isLoading, error: queryError, isError } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: fetchStats,
    refetchInterval: 60000,
  });

  const { data: appointments } = useQuery({
    queryKey: ["upcoming-appointments"],
    queryFn: fetchUpcomingAppointments,
    refetchInterval: 60000,
  });

  const handleNav = (href: string) => navigate(p(href));

  const searchPatients = useCallback(async (query: string) => {
    if (!query.trim()) return [];
    const { data } = await supabase
      .from("patients")
      .select("patient_id, first_name, last_name, date_of_birth, allergies")
      .or(`first_name.ilike.%${query}%,last_name.ilike.%${query}%,patient_id.ilike.%${query}%`)
      .limit(10);
    return (data || []).map((p: any) => ({
      folderNo: p.patient_id,
      name: `${p.first_name} ${p.last_name}`.trim(),
      age: p.date_of_birth
        ? Math.floor((Date.now() - new Date(p.date_of_birth).getTime()) / (1000 * 60 * 60 * 24 * 365.25))
        : 0,
      allergies: p.allergies ? p.allergies.split(",").map((s: string) => s.trim()).filter(Boolean) : [],
    }));
  }, []);

  const handleFinalizeAdmission = useCallback(async (payload: {
    patient: any;
    wardCode: string;
    bedNo: string;
    provisionalDiagnosis: string;
    chiefComplaints: string;
    attendingPhysician: string;
  }) => {
    const now = new Date().toISOString();
    const s = adminSupabase as any;

    const { data: patientData } = await s.from("patients").select("id").eq("patient_id", payload.patient.folderNo).maybeSingle();
    if (!patientData) { toast.error("Patient not found."); return false; }

    const { data: wardData } = await s.from("wards").select("id").eq("name", payload.wardCode).maybeSingle();
    if (!wardData) { toast.error("Ward not found."); return false; }

    const { data: bedData } = await s.from("beds").select("id, status").eq("bed_number", payload.bedNo).eq("ward_id", wardData.id).maybeSingle();
    if (!bedData) { toast.error("Bed not found in database."); return false; }
    if (bedData.status === "Occupied") { toast.error("This bed is already occupied."); return false; }

    let doctorId: string | null = null;
    const searchName = payload.attendingPhysician.replace(/^Dr\.\s*/i, "");
    const { data: userData } = await s.from("users").select("id").ilike("full_name", `%${searchName}%`).maybeSingle();
    if (userData) {
      doctorId = userData.id;
    } else {
      const { data: staffData } = await (adminSupabase as any).from("staff").select("auth_user_id").ilike("name", `%${searchName}%`).maybeSingle();
      doctorId = staffData?.auth_user_id ?? null;
    }
    if (!doctorId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) doctorId = user.id;
    }

    const { error: admError, data: newAdm } = await s.from("admissions").insert({
      patient_id: patientData.id,
      ward_id: wardData.id,
      bed_id: bedData.id,
      admission_date: now,
      status: "Admitted",
      admitting_doctor_id: doctorId,
      diagnosis: payload.provisionalDiagnosis || null,
      notes: payload.chiefComplaints || null,
    }).select("id").single();

    if (admError || !newAdm) {
      toast.error("Failed to create admission: " + (admError?.message || String(admError)));
      return false;
    }

    await s.from("beds").update({ status: "Occupied" }).eq("id", bedData.id);
    toast.success("Patient admitted successfully");
    return true;
  }, []);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-500">
        <div className="flex flex-col gap-1 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-48" />
          </div>
          <div className="mt-2 flex items-center gap-3 sm:mt-0">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-20" />
          </div>
        </div>
        <div className="flex flex-col gap-6 lg:flex-row">
          <div className="flex-1 lg:w-3/4">
            <CardGridSkeleton count={10} columns={4} />
          </div>
          <div className="flex flex-col gap-4 lg:w-1/4 lg:min-w-[280px]">
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-40 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
          <div>
            <h3 className="font-bold text-red-900">Dashboard failed to load</h3>
            <p className="mt-1 text-sm text-red-700">
              There was an error fetching the latest stats. Please refresh or contact support.
            </p>
            <pre className="mt-3 max-w-full overflow-auto rounded bg-red-100/50 p-3 text-[10px] font-mono">
              {queryError instanceof Error ? queryError.message : JSON.stringify(queryError)}
            </pre>
          </div>
        </div>
      </div>
    );
  }

  const modules = [
    { icon: Users, label: "Patients", metric: `${stats?.totalPatients.toLocaleString()} registered`, href: "/patients", color: "text-emerald-600", bg: "bg-emerald-50" },
    { icon: ClipboardList, label: "Consultations", metric: `${stats?.consultationsToday} new today`, href: "/consultations", color: "text-blue-600", bg: "bg-blue-50" },
    { icon: FlaskConical, label: "Laboratory", metric: `${stats?.pendingLabs} pending`, href: "/laboratory", color: "text-amber-600", bg: "bg-amber-50" },
    { icon: Scan, label: "Radiology", metric: `${stats?.pendingScans} pending`, href: "/radiology", color: "text-purple-600", bg: "bg-purple-50" },
    { icon: Pill, label: "Pharmacy", metric: `${stats?.pendingRx} pending`, href: "/pharmacy/prescriptions", color: "text-rose-600", bg: "bg-rose-50" },
    { icon: Bed, label: "Inpatient", metric: `${stats?.bedOccupancy}% occupied`, href: "/inpatient", color: "text-cyan-600", bg: "bg-cyan-50" },
    { icon: CreditCard, label: "Billing", metric: `₦${(stats?.dailyRevenue ?? 0).toLocaleString()} total`, href: "/billing", color: "text-indigo-600", bg: "bg-indigo-50" },
    { icon: Calculator, label: "Accounting", metric: `${stats?.outstandingClaims} unpaid`, href: "/accounting", color: "text-teal-600", bg: "bg-teal-50" },
    { icon: UserPlus, label: "Staff", metric: `${stats?.activeStaff} registered`, href: "/staff", color: "text-orange-600", bg: "bg-orange-50" },
    { icon: MessageSquare, label: "Messages", metric: "Team inbox", href: "/messages", color: "text-sky-600", bg: "bg-sky-50" },
    { icon: BarChart3, label: "Reports", metric: "Analytics & KPIs", href: "/reports", color: "text-slate-600", bg: "bg-slate-100" },
  ];

  const dateStr = currentTime.toLocaleDateString("en-US", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const timeStr = currentTime.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {settings.hospitalName || "iCare Medical Center"}
            </h1>
            <div className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500">
              <MapPin className="h-3.5 w-3.5" />
              <span>{settings.hospitalAddress || "123 Healthcare Avenue, Medical District"}</span>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-3 text-sm sm:mt-0">
            <div className="flex items-center gap-1.5 text-slate-600">
              <Calendar className="h-4 w-4" />
              <span className="font-medium">{dateStr}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-600">
              <Clock className="h-4 w-4" />
              <span className="font-mono font-medium">{timeStr}</span>
            </div>
          </div>
        </div>

        {branchSystemReady && !branchLoading && canViewBranchSwitcher && visibleBranches.length > 0 && (
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-sky-600" />
                <p className="text-sm font-semibold text-slate-800">Active branch</p>
                {!canWrite && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                    <Lock className="h-3 w-3" /> Read only
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Switch branches here. Data across the app follows the selected branch.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Active branch"
                value={currentBranchId}
                onChange={(e) => setCurrentBranchId(e.target.value)}
                className="h-9 min-w-[220px] rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 shadow-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
              >
                {canViewAllBranches && <option value={ALL_BRANCHES}>All Branches</option>}
                {visibleBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {branchSystemReady && !branchLoading && singleAssignedBranch && (
          <div className="flex flex-col gap-1 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-sky-600" />
              <p className="text-sm font-semibold text-slate-800">Assigned branch</p>
            </div>
            <p className="text-sm font-medium text-slate-700">{singleAssignedBranch.name}</p>
          </div>
        )}
      </div>

      {/* Main grid: 75% workspace + 25% sidebar */}
      <div className="flex flex-col gap-6 lg:flex-row">
        {/* Main workspace — module cards */}
        <div className="flex-1 lg:w-3/4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {modules.map((m) => (
              <ModuleCard key={m.label} icon={m.icon} label={m.label} metric={m.metric} href={m.href} color={m.color} bg={m.bg} onClick={handleNav} />
            ))}
          </div>
        </div>

        {/* Sidebar */}
        <div className="flex flex-col gap-4 lg:w-1/4 lg:min-w-[280px]">
          {/* Pending Appointments */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-bold text-slate-800">Pending Appointments</h3>
            </div>
            <div className="divide-y divide-slate-50">
              {appointments && appointments.length > 0 ? (
                appointments.map((apt) => {
                  const time = new Date(apt.start_time);
                  const timeLabel = time.toLocaleTimeString("en-US", {
                    hour: "2-digit",
                    minute: "2-digit",
                  });
                  const patientName = apt.patients
                    ? `${apt.patients.first_name} ${apt.patients.last_name}`
                    : "Unknown Patient";
                  return (
                    <div key={apt.id} className="flex items-center justify-between px-4 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-800">{patientName}</p>
                        <p className="text-xs text-slate-400">{timeLabel}</p>
                      </div>
                      <span
                        className={`ml-2 shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusColor(apt.status)}`}
                      >
                        {apt.status}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="px-4 py-6 text-center text-sm text-slate-400">
                  No upcoming appointments
                </div>
              )}
            </div>
            <div className="border-t border-slate-100 px-4 py-2.5">
              <button
                onClick={() => handleNav("/appointments")}
                className="flex items-center gap-1 text-xs font-semibold text-blue-600 transition-colors hover:text-blue-800"
              >
                View More
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </div>

          {/* Emergency Registration */}
          <div className="rounded-xl bg-blue-600 p-5 shadow-sm">
            <h3 className="text-base font-bold text-white">Emergency Registration</h3>
            <p className="mt-1 text-xs leading-relaxed text-blue-100">
              Quickly admit an emergency patient with minimal data entry.
            </p>
            <button
              onClick={() => setAdmitModalOpen(true)}
              className="mt-4 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-white px-4 text-sm font-bold text-blue-600 shadow-sm transition-all hover:bg-blue-50"
            >
              Admit Now
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {admitModalOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-6">
              <Skeleton className="h-64 w-full max-w-4xl rounded-xl bg-white" />
            </div>
          }
        >
          <NewAdmissionWizard
            open={admitModalOpen}
            onClose={() => setAdmitModalOpen(false)}
            wardConfiguration={wardConfiguration}
            searchPatients={searchPatients}
            attendingDoctors={attendingDoctors}
            onFinalize={handleFinalizeAdmission}
          />
        </Suspense>
      )}
    </div>
  );
};

export default Overview;
