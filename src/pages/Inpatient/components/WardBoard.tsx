import { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
} from "@tanstack/react-table";
import {
  Bed,
  Search,
  Loader2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getRowActivationProps } from "@/src/lib/rowActivation";
import Pagination from "@/components/ui/pagination";
import type { ActiveAdmission } from "../inpatientTypes";
import StatusBadge from "./StatusBadge";

const columnHelper = createColumnHelper<ActiveAdmission & { wardBed: string }>();

const WardBoard = ({
  admissions,
  onSelectPatient,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  searchValue,
  onSearchChange,
  isSearching = false,
}: {
  admissions: ActiveAdmission[];
  onSelectPatient: (admission: ActiveAdmission) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  isSearching?: boolean;
}) => {
  const [sorting, setSorting] = useState<SortingState>([]);

  const data = useMemo(
    () =>
      admissions.map((a) => ({
        ...a,
        wardBed: `${a.wardCode} / ${a.bedNo}`,
      })),
    [admissions]
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("wardBed", {
        header: ({ column }) => (
          <button
            onClick={() => column.toggleSorting()}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
          >
            Ward/Bed Code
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
          <div className="flex items-center gap-2">
            <Bed className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-mono text-sm font-medium text-slate-900">
              {info.getValue()}
            </span>
          </div>
        ),
      }),
      columnHelper.accessor("patient", {
        id: "patientName",
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Patient Name & Folder ID
          </span>
        ),
        cell: (info) => (
          <div>
            <p className="text-sm font-medium text-slate-900">
              {info.getValue().name}
            </p>
            <p className="text-[11px] font-mono text-slate-400">
              {info.getValue().folderNo}
            </p>
          </div>
        ),
      }),
      columnHelper.accessor("attendingPhysician", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Admitting Doctor
          </span>
        ),
        cell: (info) => (
          <span className="text-sm text-slate-700">{info.getValue()}</span>
        ),
      }),
      columnHelper.accessor("daysAdmitted", {
        header: ({ column }) => (
          <button
            onClick={() => column.toggleSorting()}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
          >
            Days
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
          <span className="text-sm font-mono text-slate-700">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("careStatus", {
        header: () => (
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Care Status
          </span>
        ),
        cell: (info) => <StatusBadge status={info.getValue()} />,
      }),
    ],
    []
  );

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
      <div className="p-4 border-b border-slate-100">
        <div className="relative max-w-xs">
          {isSearching ? (
            <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sky-500 animate-spin" />
          ) : (
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          )}
          <Input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search by name, ward, or folder..."
            className="pl-9 h-9 text-sm transition-colors"
          />
        </div>
      </div>

      <div className={`overflow-x-auto transition-opacity duration-200 ${isSearching ? "opacity-60" : "opacity-100"}`}>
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
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="h-40 text-center text-sm text-slate-400">
                  {searchValue.trim() ? "No matching admissions found" : 'No admissions yet. Click "+ New Admission" to admit a patient.'}
                </td>
              </tr>
            ) : table.getRowModel().rows.map((row) => {
              const admission = row.original as ActiveAdmission & { wardBed: string };
              return (
              <tr
                key={admission.admissionId}
                {...getRowActivationProps(
                  () => onSelectPatient(admission),
                  cn(
                    "group border-b border-slate-50 last:border-0 hover:bg-sky-50/50 transition-colors",
                    admission.careStatus === "Discharged" && "opacity-60 hover:opacity-80"
                  )
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-4 py-3">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Pagination
        currentPage={page}
        pageSize={pageSize}
        totalItems={totalCount}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
};

export default WardBoard;
