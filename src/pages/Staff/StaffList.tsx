import { useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
} from "@tanstack/react-table";
import {
  Plus,
  Search,
  UserPlus,
  Upload,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useStaff } from "./StaffContext";
import { useBranchWriteGuard } from "@/src/context/BranchContext";
import { POSITION_FILTERS, getStaffRole } from "./data";
import { saveCustomAccount } from "@/src/lib/accountsStore";
import AddStaffModal from "./AddStaffDrawer";
import StaffUploadModal from "./StaffUploadModal";
import Pagination from "@/components/ui/pagination";
import type { StaffRecord } from "./types";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { supabase, getCurrentTenantId } from "@/src/lib/supabase";
import { useCheckSeatLimit } from "@/src/hooks/useSeatLimit";
import { toast } from "sonner";

const STATUS_STYLES: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700 border-emerald-200",
  "Off-Duty": "bg-slate-100 text-slate-500 border-slate-200",
  "On Leave": "bg-amber-100 text-amber-700 border-amber-200",
};

const columnHelper = createColumnHelper<StaffRecord>();

export default function StaffList() {
  const assertBranchWritable = useBranchWriteGuard();
  const navigate = useNavigate();
  const { hospital_slug } = useParams();
  const { records, loading, page, pageSize, totalCount, setPage, setPageSize, updateRecord, refreshRecords } = useStaff();
  const queryClient = useQueryClient();
  const checkSeatLimit = useCheckSeatLimit();
  const [searchTerm, setSearchTerm] = useState("");
  const [activeFilter, setActiveFilter] = useState<string>("All Staff");
  const [showAddModal, setShowAddModal] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkUpdating, setBulkUpdating] = useState(false);

  const filteredData = useMemo(() => {
    let list = records;

    if (activeFilter === "Others") {
      list = list.filter((r) => !POSITION_FILTERS.includes(r.position));
    } else if (activeFilter !== "All Staff") {
      list = list.filter((r) => r.position === activeFilter);
    }

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      list = list.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.staff_id.toLowerCase().includes(q) ||
          r.department.toLowerCase().includes(q)
      );
    }

    return list;
  }, [records, activeFilter, searchTerm]);

  const DEFAULT_PASSWORD = "password";

  const enableLoginForStaff = async (staff: StaffRecord) => {
    try { assertBranchWritable(); } catch (err: any) { return { error: err?.message || "Read-only" }; }
    if (!staff.email) return { error: "Missing email" };
    const role = getStaffRole(staff);
    const tenantId = getCurrentTenantId();

    let authUserId = staff.authUserId;
    if (!authUserId) {
      const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
        email: staff.email,
        password: DEFAULT_PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: staff.name, role },
      });
      if (createError) {
        const msg = (typeof createError === "string" ? createError : (createError as any).message || "").toLowerCase();
        if (msg.includes("already registered") || msg.includes("already exists")) {
          const { data: existingUsers } = await adminSupabase.auth.admin.listUsers();
          const existing = (((existingUsers as any)?.users) || []).find((u: any) => (u.email || "").toLowerCase() === staff.email.toLowerCase());
          if (existing?.id) {
            authUserId = existing.id;
            await adminSupabase.auth.admin.updateUserById(existing.id, {
              password: DEFAULT_PASSWORD,
              user_metadata: { full_name: staff.name, role },
            });
          } else {
            return { error: "Account exists but could not be linked" };
          }
        } else {
          return { error: typeof createError === "string" ? createError : (createError as any).message || "Failed to create auth user" };
        }
      } else {
        authUserId = (created as any)?.user?.id;
      }
    } else {
      await adminSupabase.auth.admin.updateUserById(authUserId, {
        password: DEFAULT_PASSWORD,
        user_metadata: { full_name: staff.name, role },
      });
    }

    if (authUserId && tenantId) {
      await adminSupabase.from("users").update({ tenant_id: tenantId, role, full_name: staff.name }).eq("id", authUserId);
    } else if (authUserId) {
      await adminSupabase.from("users").update({ role, full_name: staff.name }).eq("id", authUserId);
    }

    saveCustomAccount(staff.email, { name: staff.name, role });

    const update = await updateRecord(staff.staff_id, {
      canLogin: true,
      password: DEFAULT_PASSWORD,
      role,
      ...(authUserId ? { authUserId } : {}),
    } as any);
    if ((update as any)?.error) return { error: (update as any).error };
    return {};
  };

  const disableLoginForStaff = async (staff: StaffRecord) => {
    const update = await updateRecord(staff.staff_id, { canLogin: false, password: "" });
    if ((update as any)?.error) return { error: (update as any).error };
    return {};
  };

  const toggleLogin = async (staff: StaffRecord) => {
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    if (bulkUpdating) return;
    try {
      setBulkUpdating(true);
      if (staff.canLogin) {
        const res = await disableLoginForStaff(staff);
        if (res.error) toast.error(`${staff.name}: ${res.error}`);
        else {
          queryClient.invalidateQueries({ queryKey: ["message-users"] });
          toast.success(`Login disabled for ${staff.name}`);
        }
      } else {
        const seat = await checkSeatLimit();
        if (!seat.allowed) {
          toast.error("Staff seat limit reached. Cannot enable login.");
          return;
        }
        const res = await enableLoginForStaff(staff);
        if (res.error) toast.error(`${staff.name}: ${res.error}`);
        else {
          queryClient.invalidateQueries({ queryKey: ["message-users"] });
          toast.success(`Login enabled for ${staff.name} (password: ${DEFAULT_PASSWORD})`);
        }
      }
    } finally {
      setBulkUpdating(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = filteredData.length > 0 && filteredData.every((r) => selectedIds.has(r.staff_id));
  const someVisibleSelected = filteredData.some((r) => selectedIds.has(r.staff_id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredData.forEach((r) => next.delete(r.staff_id));
      } else {
        filteredData.forEach((r) => next.add(r.staff_id));
      }
      return next;
    });
  };

  const bulkSetLogin = async (enable: boolean) => {
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    const targets = filteredData.filter((r) => selectedIds.has(r.staff_id));
    if (targets.length === 0) {
      toast.error("Select at least one staff member.");
      return;
    }
    setBulkUpdating(true);
    try {
      let seatsRemaining = Number.POSITIVE_INFINITY;
      if (enable) {
        const seat = await checkSeatLimit();
        seatsRemaining = seat.total > 0 ? Math.max(0, seat.total - seat.used) : Number.POSITIVE_INFINITY;
      }

      let ok = 0;
      let skipped = 0;
      for (const staff of targets) {
        if (enable) {
          if (staff.canLogin) { skipped++; continue; }
          if (!staff.email) { skipped++; continue; }
          if (seatsRemaining <= 0) { skipped++; continue; }
          const res = await enableLoginForStaff(staff);
          if (res.error) skipped++; else { ok++; seatsRemaining -= 1; }
        } else {
          if (!staff.canLogin) { skipped++; continue; }
          const res = await disableLoginForStaff(staff);
          if (res.error) skipped++; else ok++;
        }
      }

      await refreshRecords();
      if (ok > 0) {
        queryClient.invalidateQueries({ queryKey: ["message-users"] });
      }
      toast.success(`${enable ? "Enabled" : "Disabled"} login for ${ok} staff${ok === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped)` : ""}.`);
      setSelectedIds(new Set());
    } finally {
      setBulkUpdating(false);
    }
  };

  const columns = [
      columnHelper.display({
        id: "select",
        header: () => (
          <input
            type="checkbox"
            checked={allVisibleSelected}
            ref={(el) => { if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected; }}
            onChange={toggleSelectAllVisible}
            onClick={(e) => e.stopPropagation()}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            aria-label="Select all staff"
          />
        ),
        cell: (info) => {
          const id = info.row.original.staff_id;
          return (
            <input
              type="checkbox"
              checked={selectedIds.has(id)}
              onChange={() => toggleSelected(id)}
              onClick={(e) => e.stopPropagation()}
              className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              aria-label={`Select ${info.row.original.name}`}
            />
          );
        },
      }),
      columnHelper.accessor("staff_id", {
        header: ({ column }) => (
          <button
            onClick={() => column.toggleSorting()}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
          >
            Staff ID
            {column.getIsSorted() === "asc" ? (
              <ArrowUp className="w-3 h-3" />
            ) : column.getIsSorted() === "desc" ? (
              <ArrowDown className="w-3 h-3" />
            ) : (
              <ArrowUpDown className="w-3 h-3" />
            )}
          </button>
        ),
        cell: (info) => (
          <span className="font-mono text-sm font-medium text-slate-900">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("name", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Full Name
          </span>
        ),
        cell: (info) => (
          <span className="text-sm font-medium text-slate-900">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("position", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Position
          </span>
        ),
        cell: (info) => (
          <span className="text-sm text-slate-700">{info.getValue()}</span>
        ),
      }),
      columnHelper.accessor("department", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Assigned Department
          </span>
        ),
        cell: (info) => (
          <span className="text-sm text-slate-700">{info.getValue()}</span>
        ),
      }),
      columnHelper.accessor("availability_status", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Availability Status
          </span>
        ),
        cell: (info) => (
          <Badge
            className={cn(
              "text-[11px] font-medium px-2 py-0.5",
              STATUS_STYLES[info.getValue()]
            )}
          >
            {info.getValue()}
          </Badge>
        ),
      }),
      columnHelper.display({
        id: "role",
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            System Role
          </span>
        ),
        cell: (info) => (
          <span className="text-sm text-slate-700">
            {getStaffRole(info.row.original)}
          </span>
        ),
      }),
      columnHelper.accessor("canLogin", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Login Access
          </span>
        ),
        cell: (info) => {
          const staff = info.row.original;
          const enabled = !!info.getValue();
          return (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => void toggleLogin(staff)}
                disabled={bulkUpdating}
                className={cn(
                  "relative w-10 h-5 rounded-full transition-colors disabled:opacity-50",
                  enabled ? "bg-sky-600" : "bg-slate-300"
                )}
                aria-pressed={enabled}
                aria-label={`Toggle login for ${staff.name}`}
                title={enabled ? "Disable login" : "Enable login (default password: password)"}
              >
                <span
                  className={cn(
                    "absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform",
                    enabled && "translate-x-5"
                  )}
                />
              </button>
              <span className={cn("text-xs", enabled ? "text-sky-700 font-medium" : "text-slate-400")}>
                {enabled ? "On" : "Off"}
              </span>
            </div>
          );
        },
      }),
    ];

  const table = useReactTable({
    data: filteredData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <>
      <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-500">
        {/* Module Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Staff & HR Management
            </h1>
            <p className="text-sm text-slate-500">
              Centralized roster, identity, and permissions controller
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              onClick={() => setShowUploadModal(true)}
              variant="outline"
              size="sm"
              className="h-9 gap-2 border-slate-300 text-slate-600 w-full sm:w-auto"
            >
              <Upload className="w-4 h-4" />
              Import
            </Button>
            <Button
              onClick={() => setShowAddModal(true)}
              className="bg-sky-600 hover:bg-sky-700 text-white h-9 px-4 gap-2 font-semibold text-xs shadow-lg shadow-sky-200 w-full sm:w-auto"
            >
              <Plus className="w-4 h-4" />
              Add New Staff
            </Button>
          </div>
        </div>

        {/* Search + Filter Bar */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="p-4 pb-3 border-b border-slate-100">
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by name, ID, or department..."
                className="pl-9 h-9 text-sm"
              />
            </div>
          </div>

          {/* Horizontal Filter Pills */}
          <div className="px-4 py-2.5 flex items-center gap-1.5 overflow-x-auto border-b border-slate-100">
            {["All Staff", ...POSITION_FILTERS, "Others"].map((pos) => (
              <button
                key={pos}
                onClick={() => setActiveFilter(pos)}
                className={cn(
                  "px-3 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap",
                  activeFilter === pos
                    ? "bg-sky-100 text-sky-700 shadow-sm"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                )}
              >
                {pos}
              </button>
            ))}
          </div>

          {selectedIds.size > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-100 bg-sky-50/50 flex flex-wrap items-center gap-2 justify-between">
              <p className="text-sm text-slate-700">
                <span className="font-semibold">{selectedIds.size}</span> staff selected
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={bulkUpdating}
                  onClick={() => void bulkSetLogin(true)}
                  className="h-8"
                >
                  Enable Login
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={bulkUpdating}
                  onClick={() => void bulkSetLogin(false)}
                  className="h-8"
                >
                  Disable Login
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={bulkUpdating}
                  onClick={() => setSelectedIds(new Set())}
                  className="h-8 text-slate-500"
                >
                  Clear
                </Button>
              </div>
            </div>
          )}

          {/* Table */}
          {loading && records.length === 0 ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full rounded-md" />
              ))}
            </div>
          ) : filteredData.length === 0 ? (
            <div className="text-center py-24">
              <UserPlus className="w-16 h-16 text-slate-200 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-slate-900">
                No Staff Found
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                {searchTerm
                  ? "Try a different search term or filter"
                  : 'Click "+ Add New Staff" to onboard an employee'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id} className="border-b border-slate-100">
                      {hg.headers.map((header) => (
                        <th
                          key={header.id}
                          className="px-4 py-3 text-left bg-slate-50/50"
                        >
                          {flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  <AnimatePresence mode="popLayout">
                    {table.getRowModel().rows.map((row, index) => {
                      const record: any = row.original;
                      return (
                        <motion.tr
                          key={record.staff_id}
                          layout
                          layoutId={`staff-row-${record.staff_id}`}
                          onClick={() =>
                            navigate(`/${hospital_slug}/staff/${record.staff_id}`)
                          }
                          className={cn(
                            "group cursor-pointer transition-colors hover:bg-sky-50/50 border-b border-slate-50 last:border-0",
                            record.availability_status === "Off-Duty" &&
                              "opacity-50"
                          )}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          transition={{
                            type: "spring",
                            stiffness: 300,
                            damping: 30,
                            delay: index * 0.02,
                          }}
                        >
                          {row.getVisibleCells().map((cell) => (
                            <td key={cell.id} className="px-4 py-3">
                              {flexRender(
                                cell.column.columnDef.cell,
                                cell.getContext()
                              )}
                            </td>
                          ))}
                        </motion.tr>
                      );
                    })}
                  </AnimatePresence>
                </tbody>
              </table>
            </div>
          )}

          {!loading && records.length > 0 && (
            <Pagination
              currentPage={page}
              pageSize={pageSize}
              totalItems={totalCount}
              onPageChange={setPage}
              onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
            />
          )}
        </div>
      </div>

      <AddStaffModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
      />
      <StaffUploadModal
        open={showUploadModal}
        onClose={() => setShowUploadModal(false)}
      />
    </>
  );
}
