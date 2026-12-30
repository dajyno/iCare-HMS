import { useState, useMemo } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  createColumnHelper,
  flexRender,
  SortingState,
} from "@tanstack/react-table";
import {
  FlaskConical,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  Loader2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import Pagination from "@/components/ui/pagination";
import { getRowActivationProps } from "@/src/lib/rowActivation";
import { format } from "date-fns";
import StatusBadge from "./StatusBadge";

const PaymentBadge = ({ status }: { status: string }) => {
  const isPaid = status === "Paid";
  const isDeferred = status === "Billed at Discharge";
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${
        isPaid
          ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
          : isDeferred
            ? "border border-sky-200 bg-sky-50 text-sky-700"
            : "border border-amber-200 bg-amber-50 text-amber-700"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isPaid ? "bg-emerald-500" : isDeferred ? "bg-sky-500" : "bg-amber-500"
        }`}
      />
      {status}
    </span>
  );
};

interface LabOrder {
  id: string;
  orderCode: string;
  testName: string;
  patientName: string;
  patientId: string;
  gender: string;
  dateOfBirth: string;
  requestedAt: string | null;
  status: string;
  dbStatus: string;
  paymentStatus: string;
  isInpatient?: boolean;
  raw: any;
  isBatch?: boolean;
}

const columnHelper = createColumnHelper<LabOrder>();

const LabOrderTable = ({
  orders,
  onSelectOrder,
  onViewResult,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  searchValue,
  onSearchChange,
  isSearching = false,
}: {
  orders: any[];
  onSelectOrder: (order: any) => void;
  onViewResult: (order: any) => void;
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

  const data = useMemo(() => {
    return Array.isArray(orders) ? orders : [];
  }, [orders]);

  const filteredData = data;

  const columns = useMemo(
    () => [
      columnHelper.accessor("patientName", {
        header: "Patient Name",
        cell: (info) => (
          <span className="text-sm font-medium text-slate-900">
            {info.getValue() || "—"}
          </span>
        ),
      }),
      columnHelper.accessor("testName", {
        header: "Test Type",
        cell: (info) => (
          <div className="flex max-w-[240px] flex-wrap items-center gap-1.5">
            <span className="max-w-[220px] truncate text-sm font-medium text-slate-800">
              {info.getValue()}
            </span>
            {info.row.original.isInpatient && (
              <span className="rounded-full border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-violet-700">
                Inpatient
              </span>
            )}
          </div>
        ),
      }),
      columnHelper.accessor("requestedAt", {
        header: "Date / Time",
        cell: (info) => {
          const value = info.getValue();
          return (
            <span className="whitespace-nowrap text-xs tabular-nums text-slate-600">
              {value ? format(new Date(value), "MMM dd, yyyy h:mm a") : "—"}
            </span>
          );
        },
      }),
      columnHelper.accessor("orderCode", {
        header: "Order Code",
        cell: (info) => (
          <span className="whitespace-nowrap font-mono text-[11px] font-semibold text-slate-700">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor("paymentStatus", {
        header: "Payment",
        cell: (info) => <PaymentBadge status={info.getValue()} />,
      }),
      columnHelper.accessor("status", {
        header: "Status",
        cell: (info) => <StatusBadge status={info.getValue()} />,
      }),
    ],
    []
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Order Queue</h2>
          <p className="text-[11px] text-slate-500">
            {totalCount} request{totalCount !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          {isSearching ? (
            <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-sky-500 animate-spin" />
          ) : (
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          )}
          <Input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search orders..."
            className="pl-9 h-9 text-sm bg-slate-50 border-slate-200 transition-colors"
          />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className={`overflow-x-auto transition-opacity duration-200 ${isSearching ? "opacity-60" : "opacity-100"}`}>
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-50/80 px-4 py-3"
                    >
                      <button
                        className="flex items-center gap-1 select-none"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                        {{
                          asc: <ArrowUp className="w-3 h-3" />,
                          desc: <ArrowDown className="w-3 h-3" />,
                        }[header.column.getIsSorted() as string] ?? (
                          <ArrowUpDown className="w-3 h-3 opacity-30" />
                        )}
                      </button>
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={columns.length}
                    className="h-40 text-center"
                  >
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <FlaskConical className="w-8 h-8" />
                      <span className="text-sm">
                        {!Array.isArray(orders)
                          ? "Error loading orders"
                          : "No matching orders found"}
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow
                    key={(row.original as any).id}
                    {...getRowActivationProps(
                      () => {
                        const clicked = row.original as any;
                        const target = clicked.raw;
                        const isDone =
                          clicked.dbStatus === "Completed" || clicked.status === "Done";
                        if (isDone && !clicked.isBatch) {
                          onViewResult(target);
                        } else {
                          onSelectOrder(target);
                        }
                      },
                      "hover:bg-slate-50"
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-3.5">
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <Pagination
          currentPage={page}
          pageSize={pageSize}
          totalItems={totalCount}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      </div>
    </div>
  );
};

export default LabOrderTable;
