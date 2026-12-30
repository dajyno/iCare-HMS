import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Beaker,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Scan,
  Trash2,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { supabase, toCamel } from "@/src/lib/supabase";
import { useAuth } from "@/src/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { ActiveAdmission } from "../inpatientTypes";
import {
  cancelInpatientDiagnosticRequest,
  createInpatientDiagnosticOrder,
  getDiagnosticBillingState,
  loadInpatientDiagnostics,
  type DiagnosticKind,
  type InpatientDiagnosticOrder,
} from "@/src/lib/inpatientDiagnostics";

interface InpatientTestsProps {
  admission: ActiveAdmission;
}

interface CustomOrderItem {
  id: string;
  kind: DiagnosticKind;
  name: string;
  price: number;
}

const LAB_STATUS_LABELS: Record<string, string> = {
  Requested: "Requested",
  SampleCollected: "Sample Collected",
  InProgress: "In Progress",
  AwaitingValidation: "Awaiting Validation",
  Completed: "Completed",
  Cancelled: "Cancelled",
};

const RADIOLOGY_STATUS_LABELS: Record<string, string> = {
  Requested: "Requested",
  InProgress: "In Progress",
  Completed: "Completed",
  Cancelled: "Cancelled",
};

function statusBadgeClass(status: string): string {
  if (status === "Completed") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "Cancelled") return "border-rose-200 bg-rose-50 text-rose-700";
  if (status === "Requested") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-sky-200 bg-sky-50 text-sky-700";
}

function billingBadgeConfig(kind: DiagnosticKind, order: InpatientDiagnosticOrder) {
  const state = getDiagnosticBillingState(kind, order);
  if (state === "paid") {
    return { label: "Paid", className: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  }
  if (state === "performed") {
    return {
      label: "Included in discharge bill",
      className: "border-sky-200 bg-sky-50 text-sky-700",
    };
  }
  if (state === "cancelled") {
    return { label: "Not billed", className: "border-rose-200 bg-rose-50 text-rose-700" };
  }
  return { label: "Not billed yet", className: "border-slate-200 bg-slate-50 text-slate-600" };
}

function stripAttachmentTag(value: string | null | undefined): string {
  return (value || "").replace(/^\[ATTACHMENT:.+?\]\n?/, "").trim();
}

function formatDate(value: string | null | undefined, withTime = true): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return format(date, withTime ? "MMM dd, yyyy h:mm a" : "MMM dd, yyyy");
}

function groupOrdersByBatch(orders: InpatientDiagnosticOrder[]) {
  const groups = new Map<string, InpatientDiagnosticOrder[]>();
  for (const order of orders) {
    const key = order.batchId || order.id;
    const existing = groups.get(key);
    if (existing) existing.push(order);
    else groups.set(key, [order]);
  }
  return Array.from(groups.entries()).map(([batchId, items]) => ({
    batchId,
    items,
    createdAt: items.reduce<string | null>((earliest, item) => {
      if (!item.createdAt) return earliest;
      if (!earliest) return item.createdAt;
      return new Date(item.createdAt).getTime() < new Date(earliest).getTime()
        ? item.createdAt
        : earliest;
    }, null),
  }));
}

const InpatientTests = ({ admission }: InpatientTestsProps) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const [orderKind, setOrderKind] = useState<DiagnosticKind | null>(null);
  const [selectedLabIds, setSelectedLabIds] = useState<Set<string>>(new Set());
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [customItems, setCustomItems] = useState<CustomOrderItem[]>([]);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [referredBy, setReferredBy] = useState("");

  const patientId = admission.patient.patientId || "";

  const {
    data: diagnostics,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ["inpatient-diagnostics", admission.admissionId],
    queryFn: () => loadInpatientDiagnostics(admission.admissionId),
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });

  const { data: labCatalog = [] } = useQuery({
    queryKey: ["lab-tests-all"],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("lab_tests")
        .select("id, name, category, price")
        .eq("status", "active")
        .order("name", { ascending: true });
      if (queryError) throw queryError;
      return (toCamel(data ?? []) as any[]).filter((t: any) => t.category !== "Radiology");
    },
    enabled: orderKind === "lab",
  });

  const { data: radiologyCategories = [] } = useQuery({
    queryKey: ["radiology-categories-with-exams"],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("radiology_categories")
        .select("id, name, radiology_exams(id, name, price)")
        .order("name");
      if (queryError) throw queryError;
      return toCamel(data ?? []) as any[];
    },
    enabled: orderKind === "radiology",
  });

  const invalidateRelatedQueries = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["inpatient-diagnostics", admission.admissionId] });
    queryClient.invalidateQueries({ queryKey: ["lab-requests"] });
    queryClient.invalidateQueries({ queryKey: ["lab-requests-count"] });
    queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
    if (patientId) {
      queryClient.invalidateQueries({ queryKey: ["patient-labs", patientId] });
      queryClient.invalidateQueries({ queryKey: ["patient-radiology-requests", patientId] });
    }
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
  }, [admission.admissionId, patientId, queryClient]);

  const openOrderDialog = (kind: DiagnosticKind) => {
    setOrderKind(kind);
    setSelectedLabIds(new Set());
    setSelectedExamIds(new Set());
    setCustomItems([]);
    setCustomName("");
    setCustomPrice("");
    setReferredBy(admission.attendingPhysician || "");
  };

  const closeOrderDialog = (open: boolean) => {
    if (!open) {
      setOrderKind(null);
      setSelectedLabIds(new Set());
      setSelectedExamIds(new Set());
      setCustomItems([]);
      setCustomName("");
      setCustomPrice("");
    }
  };

  const toggleId = (setter: Dispatch<SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddCustom = () => {
    if (!orderKind) return;
    const name = customName.trim();
    if (!name) {
      toast.error("Enter a test or examination name.");
      return;
    }
    const parsedPrice = customPrice.trim() === "" ? 0 : Number(customPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      toast.error("Enter a valid non-negative price.");
      return;
    }
    const duplicateCatalog =
      orderKind === "lab"
        ? (labCatalog as any[]).some((t: any) => t.name?.toLowerCase() === name.toLowerCase())
        : (radiologyCategories as any[]).some((c: any) =>
            (c.radiologyExams || []).some((e: any) => e.name?.toLowerCase() === name.toLowerCase())
          );
    const duplicateCustom = customItems.some(
      (item) => item.kind === orderKind && item.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicateCatalog || duplicateCustom) {
      toast.error("That item is already available in the list.");
      return;
    }
    setCustomItems((prev) => [
      ...prev,
      { id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind: orderKind, name, price: parsedPrice },
    ]);
    setCustomName("");
    setCustomPrice("");
  };

  const selectedLabTests = useMemo(
    () => (labCatalog as any[]).filter((t: any) => selectedLabIds.has(t.id)),
    [labCatalog, selectedLabIds]
  );
  const selectedRadiologyExams = useMemo(() => {
    const items: any[] = [];
    for (const category of radiologyCategories as any[]) {
      for (const exam of category.radiologyExams || []) {
        if (selectedExamIds.has(exam.id)) items.push(exam);
      }
    }
    return items;
  }, [radiologyCategories, selectedExamIds]);
  const relevantCustomItems = customItems.filter((item) => item.kind === orderKind);
  const selectedCount =
    (orderKind === "lab" ? selectedLabIds.size : selectedExamIds.size) + relevantCustomItems.length;
  const selectedTotal =
    (orderKind === "lab"
      ? selectedLabTests.reduce((sum, t: any) => sum + (Number(t.price) || 0), 0)
      : selectedRadiologyExams.reduce((sum: number, e: any) => sum + (Number(e.price) || 0), 0)) +
    relevantCustomItems.reduce((sum, item) => sum + item.price, 0);

  const submitOrder = useMutation({
    mutationFn: async () => {
      if (!orderKind) throw new Error("No order type selected.");
      if (!patientId) throw new Error("The admission has no linked patient record.");
      const items =
        orderKind === "lab"
          ? [
              ...selectedLabTests.map((t: any) => ({ testId: t.id })),
              ...relevantCustomItems.map((item) => ({ name: item.name, price: item.price })),
            ]
          : [
              ...selectedRadiologyExams.map((e: any) => ({ examId: e.id })),
              ...relevantCustomItems.map((item) => ({ name: item.name, price: item.price })),
            ];
      return createInpatientDiagnosticOrder({
        kind: orderKind,
        admissionId: admission.admissionId,
        patientId,
        items,
        orderedByName: user?.fullName ?? null,
        orderedById: user?.id ?? null,
        referredBy: referredBy.trim() || admission.attendingPhysician || null,
        folderNo: admission.patient.folderNo,
      });
    },
    onSuccess: (result) => {
      toast.success(
        `${result.count} ${orderKind === "lab" ? "laboratory test" : "radiology examination"}${result.count === 1 ? "" : "s"} ordered. Charges will be added to the discharge invoice when performed.`
      );
      queryClient.invalidateQueries({ queryKey: ["lab-tests-all"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-categories-with-exams"] });
      invalidateRelatedQueries();
      setOrderKind(null);
      setSelectedLabIds(new Set());
      setSelectedExamIds(new Set());
      setCustomItems([]);
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to order tests.");
    },
  });

  const handleCancelOrder = async (order: InpatientDiagnosticOrder) => {
    const label = order.kind === "lab" ? "laboratory test" : "radiology examination";
    if (!window.confirm(`Cancel ${order.name}? This removes it from the admission's billing.`)) return;
    setCancellingId(order.id);
    try {
      await cancelInpatientDiagnosticRequest(order.kind, order.id);
      toast.success(`Cancelled ${label}.`);
      invalidateRelatedQueries();
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Failed to cancel order.");
    } finally {
      setCancellingId(null);
    }
  };

  const toggleGroup = (batchId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(batchId)) next.delete(batchId);
      else next.add(batchId);
      return next;
    });
  };

  const labGroups = useMemo(() => groupOrdersByBatch(diagnostics?.lab ?? []), [diagnostics?.lab]);
  const radiologyGroups = useMemo(
    () => groupOrdersByBatch(diagnostics?.radiology ?? []),
    [diagnostics?.radiology]
  );

  const available = diagnostics?.available !== false;
  const invoiceGenerated = !!diagnostics?.invoiceGenerated;
  const orderDisabled = isLoading || !available || invoiceGenerated;
  const performedCount = diagnostics?.performedCount ?? 0;
  const pendingCount = diagnostics?.pendingCount ?? 0;
  const completedCount = [
    ...(diagnostics?.lab ?? []),
    ...(diagnostics?.radiology ?? []),
  ].filter((order) => order.status === "Completed").length;
  const totalCount = performedCount + pendingCount + (diagnostics?.cancelledCount ?? 0);

  const renderOrderCard = (order: InpatientDiagnosticOrder) => {
    const statusLabels = order.kind === "lab" ? LAB_STATUS_LABELS : RADIOLOGY_STATUS_LABELS;
    const billing = billingBadgeConfig(order.kind, order);
    const price = Number(order.unitPrice ?? order.catalogPrice ?? 0);
    const canCancel =
      order.status === "Requested" &&
      !order.result &&
      !invoiceGenerated &&
      available &&
      getDiagnosticBillingState(order.kind, order) === "pending";
    const result = order.result;

    return (
      <div key={order.id} className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold text-slate-800">{order.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              {order.category && <span>{order.category}</span>}
              {price > 0 && (
                <>
                  <span className="text-slate-300">·</span>
                  <span>₦{price.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                statusBadgeClass(order.status)
              )}
            >
              {statusLabels[order.status] || order.status}
            </span>
            <span
              className={cn(
                "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                billing.className
              )}
            >
              {billing.label}
            </span>
          </div>
        </div>

        {result && (
          <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
            {order.kind === "lab" ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold text-slate-900">Result:</span>
                  <span className="break-words font-medium text-slate-800">
                    {result.resultValue ?? result.result_value ?? "—"}
                  </span>
                  {(result.unit || "") && <span className="text-slate-500">{result.unit}</span>}
                </div>
                {(result.referenceRange || result.reference_range) && (
                  <p className="text-[11px] text-slate-500">
                    Reference: {result.referenceRange ?? result.reference_range}
                  </p>
                )}
                {stripAttachmentTag(result.interpretation) && (
                  <p className="whitespace-pre-wrap break-words text-[11px] text-slate-600">
                    {stripAttachmentTag(result.interpretation)}
                  </p>
                )}
                {result.attachmentUrl && (
                  <a
                    href={result.attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:underline"
                  >
                    <FileText className="h-3 w-3" /> View attachment
                  </a>
                )}
                {result.date && (
                  <p className="text-[10px] text-slate-400">Reported {formatDate(result.date)}</p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Findings
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words">
                    {result.findings || "No findings recorded."}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Conclusion
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words">
                    {result.conclusion || "No conclusion recorded."}
                  </p>
                </div>
                {(result.reportDate || result.report_date) && (
                  <p className="text-[10px] text-slate-400">
                    Reported {formatDate(result.reportDate ?? result.report_date)}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {canCancel && (
          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void handleCancelOrder(order)}
              disabled={cancellingId === order.id}
              className="h-7 gap-1 px-2 text-[11px] text-rose-600 hover:bg-rose-50 hover:text-rose-700"
            >
              {cancellingId === order.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="h-3 w-3" />
              )}
              Cancel order
            </Button>
          </div>
        )}
      </div>
    );
  };

  const renderGroups = (groups: ReturnType<typeof groupOrdersByBatch>, kind: DiagnosticKind) => {
    if (groups.length === 0) {
      return (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
          No {kind === "lab" ? "laboratory tests" : "radiology examinations"} recorded for this admission yet.
        </div>
      );
    }
    return (
      <div className="space-y-2.5">
        {groups.map((group) => {
          const expanded = !collapsedGroups.has(group.batchId);
          const isLab = kind === "lab";
          const completed = group.items.filter((o) => o.status === "Completed").length;
          return (
            <div key={group.batchId} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <button
                type="button"
                onClick={() => toggleGroup(group.batchId)}
                className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-slate-50"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  {isLab ? <FlaskConical className="h-4 w-4" /> : <Scan className="h-4 w-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-800">
                    {group.items.length > 1
                      ? `${group.items.length} ${isLab ? "tests" : "examinations"}`
                      : group.items[0]?.name}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    Ordered {formatDate(group.createdAt)} · {completed}/{group.items.length} completed
                  </span>
                </span>
                {expanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                )}
              </button>
              {expanded && (
                <div className="space-y-2 border-t border-slate-100 bg-slate-50/40 p-3">
                  {group.items.map(renderOrderCard)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const labCategoryGroups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const test of labCatalog as any[]) {
      const category = test.category || "Other";
      const list = map.get(category) || [];
      list.push(test);
      map.set(category, list);
    }
    return Array.from(map.entries());
  }, [labCatalog]);

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Tests & Diagnostics</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Laboratory and radiology orders for this admission. Performed tests are itemized on the discharge invoice.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="h-9 gap-1.5 text-xs"
            title="Refresh tests"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => openOrderDialog("lab")}
            disabled={orderDisabled}
            className="h-9 gap-1.5 bg-sky-600 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Order Lab Tests
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => openOrderDialog("radiology")}
            disabled={orderDisabled}
            className="h-9 gap-1.5 bg-indigo-600 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Scan className="h-3.5 w-3.5" />
            Order Imaging
          </Button>
        </div>
      </div>

      {!available && !isLoading && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div>
            <p className="font-semibold">Inpatient diagnostics integration is not installed.</p>
            <p className="mt-0.5 leading-relaxed text-amber-700">
              Apply the inpatient diagnostics migration to order and track admission laboratory and radiology tests here. The standalone Laboratory and Radiology modules continue to work normally.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">Could not load admission tests.</p>
            <p className="mt-0.5">{error instanceof Error ? error.message : "Please try again."}</p>
          </div>
          <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      )}

      {invoiceGenerated && available && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <p>
            The discharge invoice has already been generated. New test orders and cancellations are locked; results for performed tests can still be completed in the Laboratory or Radiology module.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Beaker className="h-3.5 w-3.5 text-slate-400" /> Orders
          </div>
          <p className="mt-1 text-lg font-bold text-slate-900">{totalCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Check className="h-3.5 w-3.5 text-emerald-500" /> Performed
          </div>
          <p className="mt-1 text-lg font-bold text-emerald-700">{performedCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 text-sky-500" /> Completed
          </div>
          <p className="mt-1 text-lg font-bold text-sky-700">{completedCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Clock className="h-3.5 w-3.5 text-amber-500" /> Pending
          </div>
          <p className={cn("mt-1 text-lg font-bold", pendingCount > 0 ? "text-amber-700" : "text-slate-700")}>
            {pendingCount}
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-16 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading admission tests...
        </div>
      ) : (
        <>
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-800">Laboratory</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {diagnostics?.lab.length ?? 0}
              </span>
            </div>
            {renderGroups(labGroups, "lab")}
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Scan className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-800">Radiology</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {diagnostics?.radiology.length ?? 0}
              </span>
            </div>
            {renderGroups(radiologyGroups, "radiology")}
          </section>
        </>
      )}

      <Dialog open={!!orderKind} onOpenChange={closeOrderDialog}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              {orderKind === "lab" ? (
                <FlaskConical className="h-4 w-4 text-sky-600" />
              ) : (
                <Scan className="h-4 w-4 text-indigo-600" />
              )}
              {orderKind === "lab" ? "Order Laboratory Tests" : "Order Radiology Examinations"}
            </DialogTitle>
            <DialogDescription>
              For {admission.patient.name}. These orders are linked to the admission and billed on the discharge invoice only after they are performed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {orderKind === "lab" ? (
              labCategoryGroups.length > 0 ? (
                <div className="space-y-3">
                  {labCategoryGroups.map(([category, tests]) => (
                    <div key={category}>
                      <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {category}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {tests.map((test: any) => {
                          const selected = selectedLabIds.has(test.id);
                          return (
                            <button
                              key={test.id}
                              type="button"
                              onClick={() => toggleId(setSelectedLabIds, test.id)}
                              className={cn(
                                "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                                selected
                                  ? "border-sky-300 bg-sky-50 text-sky-800"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className={cn(
                                    "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                    selected
                                      ? "border-sky-500 bg-sky-500 text-white"
                                      : "border-slate-300 bg-white"
                                  )}
                                >
                                  {selected && <Check className="h-3 w-3" />}
                                </span>
                                <span className="truncate font-medium">{test.name}</span>
                              </span>
                              <span className="shrink-0 text-[11px] text-slate-500">
                                ₦{Number(test.price || 0).toLocaleString()}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  No laboratory tests are configured. Add a custom test below.
                </p>
              )
            ) : (radiologyCategories as any[]).some((c: any) => (c.radiologyExams || []).length > 0) ? (
              <div className="space-y-3">
                {(radiologyCategories as any[]).map((category: any) => (
                  <div key={category.id}>
                    <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      <ImageIcon className="h-3 w-3" /> {category.name}
                    </p>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {(category.radiologyExams || []).map((exam: any) => {
                        const selected = selectedExamIds.has(exam.id);
                        return (
                          <button
                            key={exam.id}
                            type="button"
                            onClick={() => toggleId(setSelectedExamIds, exam.id)}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                              selected
                                ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                  selected
                                    ? "border-indigo-500 bg-indigo-500 text-white"
                                    : "border-slate-300 bg-white"
                                )}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              <span className="truncate font-medium">{exam.name}</span>
                            </span>
                            <span className="shrink-0 text-[11px] text-slate-500">
                              ₦{Number(exam.price || 0).toLocaleString()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No radiology examinations are configured. Add a custom examination below.
              </p>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="mb-2 text-[11px] font-semibold text-slate-600">
                Add a custom {orderKind === "lab" ? "test" : "examination"}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder={orderKind === "lab" ? "Test name" : "Examination name"}
                  className="h-8 flex-1 text-xs"
                />
                <Input
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Price (₦)"
                  className="h-8 text-xs sm:w-28"
                />
                <Button type="button" size="sm" variant="outline" onClick={handleAddCustom} className="h-8 gap-1 text-xs">
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
              {relevantCustomItems.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {relevantCustomItems.map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                    >
                      {item.name} · ₦{item.price.toLocaleString()}
                      <button
                        type="button"
                        onClick={() => setCustomItems((prev) => prev.filter((i) => i.id !== item.id))}
                        className="ml-0.5 text-slate-400 hover:text-rose-600"
                        aria-label={`Remove ${item.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Label htmlFor="inpatient-tests-referred-by" className="text-[11px] font-semibold text-slate-600">
                Referred by
              </Label>
              <Input
                id="inpatient-tests-referred-by"
                value={referredBy}
                onChange={(e) => setReferredBy(e.target.value)}
                className="mt-1 h-8 text-xs"
                placeholder="Attending physician"
              />
            </div>
          </div>

          <DialogFooter className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-slate-500">
              {selectedCount} selected · ₦{selectedTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => closeOrderDialog(false)}
                disabled={submitOrder.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => submitOrder.mutate()}
                disabled={selectedCount === 0 || submitOrder.isPending}
                className={cn(
                  "gap-1.5 text-white",
                  orderKind === "lab" ? "bg-sky-600 hover:bg-sky-700" : "bg-indigo-600 hover:bg-indigo-700"
                )}
              >
                {submitOrder.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Ordering...
                  </>
                ) : (
                  <>Place Order</>
                )}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default InpatientTests;
