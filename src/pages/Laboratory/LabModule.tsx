import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import {
  getDiagnosticBatchPaymentLabel,
  getDiagnosticPaymentLabel,
  isDiagnosticIntegrationError,
} from "@/src/lib/inpatientDiagnostics";
import { useAuth } from "../../context/AuthContext";
import { Plus, FolderEdit } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import ContextHeader from "./ContextHeader";
import LabOrderTable from "./LabOrderTable";
import LabDetailView from "./LabDetailView";
import LabTestGrid from "./LabTestGrid";
import LabResultDialog from "./LabResultDialog";
import LabManageCategories from "./LabManageCategories";

const LabModule = () => {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const patientIdParam = searchParams.get("patientId");
  const viewParam = searchParams.get("view");
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [selectedBatch, setSelectedBatch] = useState<any[] | null>(null);
  const [viewingResult, setViewingResult] = useState<any>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (viewParam === "newExam") {
      setSelectedOrder("new");
    }
  }, [viewParam]);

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

  const getGroupKey = (o: any): string | null => {
    return o.batchId || o.consultationId || null;
  };

  const groupLabRequests = (orders: any[]): any[] => {
    if (!Array.isArray(orders)) return [];

    const groups = new Map<string, any[]>();
    for (const o of orders) {
      const key = getGroupKey(o);
      if (key) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(o);
      }
    }

    const seen = new Set<string>();
    const result: any[] = [];

    for (const o of orders) {
      const key = getGroupKey(o);
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
        const batch = groups.get(key)!;
        const anyAvail = batch.some((b: any) => b.status === "Requested");
        const testNames = batch.map((b: any) => b.test?.name ?? "").filter(Boolean);
        const requestedAt = batch.reduce((earliest: string | null, b: any) => {
          if (!b.createdAt) return earliest;
          if (!earliest) return b.createdAt;
          return new Date(b.createdAt).getTime() < new Date(earliest).getTime()
            ? b.createdAt
            : earliest;
        }, null);
        result.push({
          id: key,
          orderCode: `BATCH-${key.slice(-4).toUpperCase()}`,
          testName: testNames.length > 1 ? `${testNames.length} Tests` : (testNames[0] ?? "Unknown"),
          patientName: `${o.patient?.firstName ?? ""} ${o.patient?.lastName ?? ""}`.trim(),
          patientId: o.patient?.id ?? "",
          gender: o.patient?.gender ?? "",
          dateOfBirth: o.patient?.dateOfBirth ?? "",
          prescribedBy: o.consultation?.doctor?.fullName ?? "—",
          requestedAt,
          status: anyAvail ? "To Do" : mapStatus(batch[0]?.status),
          dbStatus: anyAvail ? "Requested" : batch[0]?.status,
          paymentStatus: getDiagnosticBatchPaymentLabel(batch),
          isInpatient: batch.some((b: any) => !!(b.admissionId || b.admission_id)),
          raw: batch.length > 1 ? batch : batch[0],
          isBatch: batch.length > 1,
        });
      } else {
        result.push({
          id: o.id,
          orderCode: `REQ-${o.id.slice(-6).toUpperCase()}`,
          testName: o.test?.name ?? "Unknown Test",
          patientName: `${o.patient?.firstName ?? ""} ${o.patient?.lastName ?? ""}`.trim(),
          patientId: o.patient?.id ?? "",
          gender: o.patient?.gender ?? "",
          dateOfBirth: o.patient?.dateOfBirth ?? "",
          prescribedBy: o.consultation?.doctor?.fullName ?? "—",
          requestedAt: o.createdAt ?? null,
          status: mapStatus(o.status),
          dbStatus: o.status,
          paymentStatus: getDiagnosticPaymentLabel(o),
          isInpatient: !!(o.admissionId || o.admission_id),
          raw: o,
          isBatch: false,
        });
      }
    }
    return result;
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPage(1);
  };

  const { data: queryResult, isLoading, isFetching, error } = useQuery({
    queryKey: ["lab-requests", page, pageSize, debouncedSearch],
    queryFn: async () => {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const q = debouncedSearch.toLowerCase();

      const loadLightRequests = (includeAdmission: boolean) =>
        supabase
          .from("lab_requests")
          .select(
            q
              ? `id, batch_id, consultation_id${includeAdmission ? ", admission_id" : ""}, status, payment_status, created_at, patient:patients(first_name, last_name), test:lab_tests(name)`
              : "id, batch_id, consultation_id, created_at"
          )
          .order("created_at", { ascending: false });

      let { data: lightData, error: lightError } = await loadLightRequests(true);
      if (lightError && isDiagnosticIntegrationError(lightError)) {
        // Legacy schema before the inpatient diagnostics migration.
        ({ data: lightData, error: lightError } = await loadLightRequests(false));
      }

      if (lightError) throw lightError;

      const allItems = lightData ?? [];
      const orderedKeys: string[] = [];
      const seen = new Set<string>();
      const matchingKeySet = q ? new Set<string>() : null;

      for (const item of allItems) {
        const key = item.batch_id || item.consultation_id || item.id;
        if (!seen.has(key)) {
          seen.add(key);
          orderedKeys.push(key);
        }
        if (matchingKeySet && !matchingKeySet.has(key)) {
          const patientName = `${item.patient?.first_name ?? ""} ${item.patient?.last_name ?? ""}`.trim().toLowerCase();
          const testName = (item.test?.name ?? "").toLowerCase();
          const displayStatus = mapStatus(item.status).toLowerCase();
          const dbStatus = (item.status ?? "").toLowerCase();
          const paymentStatus = (item.payment_status ?? "").toLowerCase();
          const paymentLabel =
            item.payment_status === "Paid"
              ? "paid"
              : (item as any).admission_id
                ? "billed at discharge"
                : "unpaid";
          const isGrouped = Boolean(item.batch_id || item.consultation_id);
          const orderCode = isGrouped
            ? `batch-${key.slice(-4).toLowerCase()}`
            : `req-${String(item.id).slice(-6).toLowerCase()}`;

          if (
            patientName.includes(q) ||
            testName.includes(q) ||
            displayStatus.includes(q) ||
            dbStatus.includes(q) ||
            paymentStatus.includes(q) ||
            paymentLabel.includes(q) ||
            orderCode.includes(q)
          ) {
            matchingKeySet.add(key);
          }
        }
      }

      const filteredKeys = matchingKeySet
        ? orderedKeys.filter((key) => matchingKeySet.has(key))
        : orderedKeys;
      const totalCount = filteredKeys.length;
      const pageKeys = filteredKeys.slice(from, to + 1);
      if (pageKeys.length === 0) return { items: [], totalCount };

      const keySet = new Set(pageKeys);
      const rawIds: string[] = [];
      for (const item of allItems) {
        const key = item.batch_id || item.consultation_id || item.id;
        if (keySet.has(key)) {
          rawIds.push(item.id);
        }
      }

      const { data: fullData, error: fullError } = await supabase
        .from("lab_requests")
        .select("*, patient:patients(*), test:lab_tests(*), consultation:consultations(*)")
        .in("id", rawIds)
        .order("created_at", { ascending: false });

      if (fullError) throw fullError;
      return { items: groupLabRequests(toCamel(fullData ?? [])), totalCount };
    },
    placeholderData: keepPreviousData,
  });

  const requests = queryResult?.items ?? [];
  const totalGroupedCount = queryResult?.totalCount ?? 0;

  const activePatient = selectedOrder && typeof selectedOrder === "object"
    ? selectedOrder.patient
      ? {
          id: selectedOrder.patient.id,
          firstName: selectedOrder.patient.firstName,
          lastName: selectedOrder.patient.lastName,
          gender: selectedOrder.patient.gender,
          dateOfBirth: selectedOrder.patient.dateOfBirth,
        }
      : null
    : null;

  const handleSelectOrder = (order: any) => {
    if (Array.isArray(order) && order.length > 1) {
      setSelectedBatch(order);
      setSelectedOrder(order[0]);
    } else {
      setSelectedBatch(null);
      setSelectedOrder(Array.isArray(order) ? order[0] : order);
    }
  };

  const handleViewResult = (order: any) => {
    setViewingResult(order);
  };

  const handleEditResult = () => {
    if (viewingResult) {
      setSelectedOrder(viewingResult);
      setViewingResult(null);
    }
  };

  const handleBack = () => {
    setSelectedOrder(null);
    queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
    queryClient.invalidateQueries({ queryKey: ["inpatient-diagnostics"] });
  };

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-500">
        <ContextHeader patient={null} />
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-9 w-28 rounded-md" />
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6 animate-in fade-in duration-500">
        <ContextHeader patient={null} />
        <div className="flex items-center justify-center py-24">
          <p className="text-sm text-red-500">Failed to load lab requests. Please try again.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full animate-in fade-in duration-500">
      <ContextHeader patient={activePatient} />

      <div className="flex-1 p-3 sm:p-4 lg:p-6 overflow-y-auto">
        <AnimatePresence mode="wait">
          {selectedOrder === "new" ? (
            <motion.div
              key="grid"
              layoutId="lab-main-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
            >
              <LabTestGrid onBack={handleBack} initialPatientId={patientIdParam || undefined} />
            </motion.div>
          ) : !selectedOrder ? (
            <motion.div
              key="orders"
              layoutId="lab-main-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
              className="space-y-4 sm:space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    Laboratory
                  </h1>
                  <p className="text-xs text-slate-500">
                    Manage test requests and record results
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 px-4 gap-1.5 text-xs font-semibold border-slate-200 w-full sm:w-auto"
                    onClick={() => setCategoriesOpen(true)}
                  >
                    <FolderEdit className="w-3.5 h-3.5" />
                    Manage Categories
                  </Button>
                  <Button
                    size="sm"
                    className="bg-[#005EB8] hover:bg-[#004d9a] text-white h-9 px-4 gap-2 font-semibold text-xs w-full sm:w-auto"
                    onClick={() => setSelectedOrder("new")}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Exam
                  </Button>
                </div>
              </div>

              <LabOrderTable
                orders={Array.isArray(requests) ? requests : []}
                onSelectOrder={handleSelectOrder}
                onViewResult={handleViewResult}
                page={page}
                pageSize={pageSize}
                totalCount={totalGroupedCount}
                onPageChange={setPage}
                onPageSizeChange={(s: number) => { setPageSize(s); setPage(1); }}
                searchValue={searchQuery}
                onSearchChange={handleSearchChange}
                isSearching={isFetching && !isLoading}
              />
            </motion.div>
          ) : (
            <motion.div
              key="detail"
              layoutId="lab-main-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
            >
              <LabDetailView
                order={selectedOrder}
                batch={selectedBatch}
                onBack={handleBack}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <LabResultDialog
        order={viewingResult}
        open={!!viewingResult}
        onClose={() => setViewingResult(null)}
        onEdit={handleEditResult}
      />

      <LabManageCategories
        open={categoriesOpen}
        onClose={() => {
          setCategoriesOpen(false);
          queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
        }}
      />
    </div>
  );
};

export default LabModule;
