import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import {
  AlertCircle,
  Building2,
  Calendar,
  CalendarDays,
  ClipboardList,
  FileText,
  Hash,
  Loader2,
  Package,
  Pill,
  ReceiptText,
  RefreshCw,
  User,
  UserRound,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
  DetailSection,
} from "@/components/ui/detail-dialog";
import Pagination from "@/components/ui/pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { PageSkeleton } from "@/src/components/skeletons/PageSkeleton";
import { getRowActivationProps } from "@/src/lib/rowActivation";
import {
  isMissingDispensingLogRpc,
  useDispensingLog,
} from "./hooks";
import type { DispenseLogItem, DispenseLogRow } from "./types";

const PAGE_SIZE_DEFAULT = 10;

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function daysAgo(days: number): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM dd, yyyy h:mm a");
}

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM dd, yyyy");
}

function formatTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : format(date, "h:mm a");
}

type DatePreset = "all" | "today" | "7" | "30" | "custom";

const DATE_PRESETS: { key: Exclude<DatePreset, "custom">; label: string }[] = [
  { key: "all", label: "All time" },
  { key: "today", label: "Today" },
  { key: "7", label: "Last 7 days" },
  { key: "30", label: "Last 30 days" },
];

const DispensingLog = () => {
  const [patientSearch, setPatientSearch] = useState("");
  const [drugSearch, setDrugSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [activePreset, setActivePreset] = useState<DatePreset>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_DEFAULT);
  const [selectedRow, setSelectedRow] = useState<DispenseLogRow | null>(null);

  const deferredPatientSearch = useDeferredValue(patientSearch);
  const deferredDrugSearch = useDeferredValue(drugSearch);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useDispensingLog({
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
    patientSearch: deferredPatientSearch,
    drugSearch: deferredDrugSearch,
    page,
    pageSize,
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const stats = data?.stats ?? { unitsDispensed: 0, drugLines: 0, prescriptionsFilled: 0 };

  useEffect(() => {
    setPage(1);
  }, [deferredPatientSearch, deferredDrugSearch, dateFrom, dateTo, pageSize]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    if (page > maxPage) setPage(maxPage);
  }, [total, page, pageSize]);

  const applyPreset = (preset: Exclude<DatePreset, "custom">) => {
    setActivePreset(preset);
    if (preset === "all") {
      setDateFrom("");
      setDateTo("");
    } else if (preset === "today") {
      const today = formatLocalDate(new Date());
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === "7") {
      setDateFrom(formatLocalDate(daysAgo(6)));
      setDateTo(formatLocalDate(new Date()));
    } else if (preset === "30") {
      setDateFrom(formatLocalDate(daysAgo(29)));
      setDateTo(formatLocalDate(new Date()));
    }
  };

  const hasFilters =
    dateFrom !== "" ||
    dateTo !== "" ||
    patientSearch.trim() !== "" ||
    drugSearch.trim() !== "";

  const clearFilters = () => {
    setPatientSearch("");
    setDrugSearch("");
    applyPreset("all");
  };

  const migrationMissing = isError && isMissingDispensingLogRpc(error);

  const selectedItems = useMemo<DispenseLogItem[]>(
    () => selectedRow?.eventItems ?? [],
    [selectedRow]
  );

  const eventTotal = selectedItems.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);

  if (isLoading) {
    return (
      <PageSkeleton title="Dispensing Log" description="Record of medications dispensed">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </PageSkeleton>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dispensing Log</h1>
          <p className="text-sm text-slate-500">
            Record of medications actually dispensed, starting from when the log was enabled.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 w-fit gap-1.5 text-xs"
          onClick={() => refetch()}
          disabled={isFetching}
        >
          {isFetching ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {migrationMissing ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">Dispensing Log is not set up yet</p>
            <p className="text-xs leading-relaxed text-amber-700">
              Apply{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
                supabase/migrations/20261224000001_dispensing_log.sql
              </code>{" "}
              in your Supabase SQL Editor. New dispensing events will be logged automatically
              once the migration is applied; earlier completed prescriptions are intentionally
              not backfilled.
            </p>
          </div>
        </div>
      ) : isError ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">Failed to load the dispensing log</p>
              <p className="text-xs text-red-600">
                {(error as any)?.message || "Please try again."}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-fit bg-white text-xs text-red-700"
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Package className="h-3.5 w-3.5 text-sky-500" />
                Units Dispensed
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                {stats.unitsDispensed.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Across matching records</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Pill className="h-3.5 w-3.5 text-emerald-500" />
                Drug Lines
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                {stats.drugLines.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Individual medications dispensed</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <ClipboardList className="h-3.5 w-3.5 text-violet-500" />
                Prescriptions Dispensed
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                {stats.prescriptionsFilled.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Distinct prescriptions with dispensing events
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="space-y-3 border-b border-slate-100 bg-slate-50/40 p-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="relative">
                  {isFetching ? (
                    <Loader2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-sky-500" />
                  ) : (
                    <UserRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  )}
                  <Input
                    value={patientSearch}
                    onChange={(event) => setPatientSearch(event.target.value)}
                    placeholder="Search patient name or folder no..."
                    aria-label="Search by patient"
                    className="h-9 border-slate-200 bg-white pl-9 text-sm"
                  />
                </div>
                <div className="relative">
                  <Pill className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={drugSearch}
                    onChange={(event) => setDrugSearch(event.target.value)}
                    placeholder="Search drug name or strength..."
                    aria-label="Search by drug"
                    className="h-9 border-slate-200 bg-white pl-9 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {DATE_PRESETS.map((preset) => {
                    const active = activePreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => applyPreset(preset.key)}
                        aria-pressed={active}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          active
                            ? "border-sky-300 bg-sky-50 text-sky-700"
                            : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    From
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(event) => {
                        setDateFrom(event.target.value);
                        setActivePreset("custom");
                      }}
                      className="h-9 w-[9.5rem] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-sky-400 focus:outline-none"
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    To
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(event) => {
                        setDateTo(event.target.value);
                        setActivePreset("custom");
                      }}
                      className="h-9 w-[9.5rem] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-sky-400 focus:outline-none"
                    />
                  </label>
                  {hasFilters && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 gap-1 text-xs text-slate-500"
                      onClick={clearFilters}
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div
              className={`overflow-x-auto transition-opacity duration-200 ${
                isFetching && !isLoading ? "opacity-60" : "opacity-100"
              }`}
            >
              <table className="w-full min-w-[720px] text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/80">
                  <tr>
                    <th className="whitespace-nowrap px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Date / Time
                    </th>
                    <th className="min-w-[180px] px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Patient
                    </th>
                    <th className="min-w-[200px] px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Drug
                    </th>
                    <th className="whitespace-nowrap px-4 py-3.5 text-right text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Qty Dispensed
                    </th>
                    <th className="min-w-[150px] px-5 py-3.5 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Dispensed By
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-14 text-center">
                        <div className="flex flex-col items-center gap-2 text-slate-400">
                          <ClipboardList className="h-8 w-8" />
                          <span className="text-sm">
                            {hasFilters
                              ? "No dispensing records match these filters."
                              : "No medications have been dispensed since the dispensing log was enabled."}
                          </span>
                          {hasFilters && (
                            <button
                              type="button"
                              onClick={clearFilters}
                              className="text-xs font-semibold text-sky-600 hover:text-sky-800"
                            >
                              Clear filters
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const patientInitials =
                        row.patientName
                          .split(" ")
                          .filter(Boolean)
                          .map((part) => part[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase() || "PT";
                      return (
                        <tr
                          key={row.id}
                          {...getRowActivationProps(
                            () => setSelectedRow(row),
                            "hover:bg-sky-50/40"
                          )}
                        >
                          <td className="whitespace-nowrap px-5 py-3.5 align-top">
                            <div className="text-xs font-medium tabular-nums text-slate-700">
                              {formatDate(row.dispensedAt)}
                            </div>
                            <div className="text-[11px] tabular-nums text-slate-400">
                              {formatTime(row.dispensedAt)}
                            </div>
                          </td>
                          <td className="px-5 py-3.5 align-top">
                            <div className="flex items-start gap-2.5">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-50 text-[11px] font-bold text-sky-600">
                                {patientInitials}
                              </div>
                              <div className="min-w-0">
                                <div className="break-words text-xs font-semibold text-slate-900">
                                  {row.patientName || "Unknown patient"}
                                </div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {row.patientCode || "—"}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5 align-top">
                            <div className="flex items-start gap-2">
                              <Pill className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              <div className="min-w-0">
                                <div className="break-words text-xs font-semibold text-slate-900">
                                  {row.medicationName}
                                </div>
                                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                                  {row.strength && <span>{row.strength}</span>}
                                  {row.dosage && <span>· {row.dosage}</span>}
                                  {row.frequency && <span>· {row.frequency}</span>}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
                            <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                              {row.quantity}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {row.unitOfMeasurement || "units"}
                            </div>
                          </td>
                          <td className="px-5 py-3.5 align-top">
                            <div className="flex items-start gap-2">
                              <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <div className="min-w-0">
                                <div className="break-words text-xs font-medium text-slate-700">
                                  {row.dispensedByName || "Unknown"}
                                </div>
                                {row.branchName && (
                                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-400">
                                    <Building2 className="h-3 w-3 shrink-0" />
                                    <span className="break-words">{row.branchName}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={page}
              pageSize={pageSize}
              totalItems={total}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </div>
        </>
      )}

      <Dialog
        open={!!selectedRow}
        onOpenChange={(open) => {
          if (!open) setSelectedRow(null);
        }}
      >
        <DetailDialogContent size="md">
          {selectedRow && (
            <>
              <DetailDialogHeader
                leading={
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                    <Pill className="h-5 w-5" />
                  </div>
                }
                title={selectedRow.patientName || "Dispensing event"}
                subtitle={
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {selectedRow.patientCode && (
                      <span className="font-mono text-[11px]">{selectedRow.patientCode}</span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDateTime(selectedRow.dispensedAt)}
                    </span>
                  </span>
                }
              />
              <DetailDialogBody className="space-y-5">
                <DetailSection
                  title="Event details"
                  icon={<CalendarDays className="h-3.5 w-3.5 text-sky-500" />}
                >
                  <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/60 p-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Dispensed at
                      </p>
                      <p className="mt-0.5 break-words text-xs font-semibold text-slate-800">
                        {formatDateTime(selectedRow.dispensedAt)}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Dispensed by
                      </p>
                      <p className="mt-0.5 break-words text-xs font-semibold text-slate-800">
                        {selectedRow.dispensedByName || "Unknown"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Branch
                      </p>
                      <p className="mt-0.5 flex items-start gap-1.5 break-words text-xs font-semibold text-slate-800">
                        <Building2 className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        {selectedRow.branchName || "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Invoice
                      </p>
                      <p className="mt-0.5 flex items-start gap-1.5 break-all font-mono text-xs font-semibold text-slate-800">
                        <ReceiptText className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        {selectedRow.invoiceNumber || "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Prescription
                      </p>
                      <p className="mt-0.5 flex items-start gap-1.5 font-mono text-xs font-semibold text-slate-800">
                        <FileText className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        {selectedRow.prescriptionId
                          ? selectedRow.prescriptionId.slice(0, 8).toUpperCase()
                          : "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Event reference
                      </p>
                      <p className="mt-0.5 flex items-start gap-1.5 font-mono text-xs font-semibold text-slate-800">
                        <Hash className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        {selectedRow.dispenseId
                          ? selectedRow.dispenseId.slice(0, 8).toUpperCase()
                          : "—"}
                      </p>
                    </div>
                  </div>
                </DetailSection>

                <DetailSection
                  title={`Items in this event (${selectedItems.length})`}
                  icon={<Package className="h-3.5 w-3.5 text-emerald-500" />}
                >
                  {selectedItems.length > 0 ? (
                    <div className="space-y-2">
                      {selectedItems.map((item) => {
                        const isCurrentLine = item.id === selectedRow.id;
                        return (
                          <div
                            key={item.id}
                            className={`rounded-xl border p-3.5 ${
                              isCurrentLine
                                ? "border-emerald-200 bg-emerald-50/40"
                                : "border-slate-200/70 bg-white"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                  <span className="break-words text-sm font-semibold text-slate-900">
                                    {item.medicationName}
                                  </span>
                                  {item.strength && (
                                    <span className="font-mono text-[11px] text-slate-400">
                                      {item.strength}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                  {item.dosage && (
                                    <span>
                                      <span className="font-medium text-slate-600">Dosage:</span>{" "}
                                      {item.dosage}
                                    </span>
                                  )}
                                  {item.frequency && (
                                    <span>
                                      <span className="font-medium text-slate-600">Freq:</span>{" "}
                                      {item.frequency}
                                    </span>
                                  )}
                                  {item.duration && (
                                    <span>
                                      <span className="font-medium text-slate-600">Duration:</span>{" "}
                                      {item.duration}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                <div className="font-mono text-sm font-bold tabular-nums text-slate-900">
                                  {item.quantity}
                                  <span className="ml-1 text-[11px] font-normal text-slate-400">
                                    {item.unitOfMeasurement || "units"}
                                  </span>
                                </div>
                                <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-600">
                                  ₦{Number(item.lineTotal || 0).toFixed(2)}
                                </div>
                                <div className="text-[10px] tabular-nums text-slate-400">
                                  ₦{Number(item.unitPrice || 0).toFixed(2)} × {item.quantity}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div className="flex items-center justify-between rounded-xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-3 text-sm font-bold">
                        <span className="text-slate-900">Event total</span>
                        <span className="font-mono tabular-nums text-sky-700">
                          ₦{eventTotal.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-slate-200 p-4 text-sm italic text-slate-400">
                      No item details available for this event.
                    </p>
                  )}
                </DetailSection>
              </DetailDialogBody>
              <DetailDialogFooter>
                <Button
                  variant="outline"
                  className="h-10 w-full sm:w-auto"
                  onClick={() => setSelectedRow(null)}
                >
                  Close
                </Button>
              </DetailDialogFooter>
            </>
          )}
        </DetailDialogContent>
      </Dialog>
    </div>
  );
};

export default DispensingLog;
