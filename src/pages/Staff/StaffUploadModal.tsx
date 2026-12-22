import { useState, useRef } from "react";
import type * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Upload, FileSpreadsheet, Check, Download, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { supabase, getCurrentTenantId } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { useStaff } from "./StaffContext";
import { useBranch, useBranchWriteGuard } from "@/src/context/BranchContext";
import { CLINICIAN_POSITIONS, mapPositionToRole } from "./data";
import { normalizeRole } from "@/src/lib/roles";
import { useCheckSeatLimit } from "@/src/hooks/useSeatLimit";

interface Props {
  open: boolean;
  onClose: () => void;
}

function createSampleStaffCsv(defaultBranchCode: string, additionalBranchCode: string) {
  const primary = defaultBranchCode || "MAIN";
  const additional = additionalBranchCode || "";
  return `First Name,Last Name,Email,Staff ID,Position,Department,Phone,Gender,Employment Type,Primary Branch,Additional Branches
Amaka,Okafor,amaka.okafor@example.com,STF-001,Medical Doctors,Clinical / Medical,+2348012345678,Female,Full-time,${primary},${additional}
Tunde,Balogun,tunde.balogun@example.com,STF-002,Nursing,Clinical / Medical,+2348023456789,Male,Full-time,${primary},
Chidinma,Eze,chidinma.eze@example.com,STF-003,Pharmacy,Clinical Support Services,+2348034567890,Female,Contract,${primary},
`;
}

function downloadSampleCsv(csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "icare-staff-import-sample.csv";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(cell.trim());
        cell = "";
      } else if (ch === "\n") {
        row.push(cell.trim());
        if (row.some((v) => v !== "")) rows.push(row);
        row = [];
        cell = "";
      } else if (ch === "\r") {
        // ignore
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((v) => v !== "")) rows.push(row);
  }
  return rows;
}

function normalizeHeader(h: string) {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function getCol(row: Record<string, string>, ...names: string[]) {
  for (const name of names) {
    const key = normalizeHeader(name);
    if (row[key] !== undefined) return row[key];
  }
  return "";
}

function makeStaffId(index: number) {
  return `STF-${Date.now().toString().slice(-6)}-${index + 1}`;
}

export default function StaffUploadModal({ open, onClose }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { refreshRecords } = useStaff();
  const { branches, activeBranches } = useBranch();
  const assertBranchWritable = useBranchWriteGuard();
  const checkSeatLimit = useCheckSeatLimit();
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [allowLogin, setAllowLogin] = useState(false);
  const [defaultPassword, setDefaultPassword] = useState("password");
  const [result, setResult] = useState<{ imported: number; failed: number; errors: string[] } | null>(null);

  const branchSupportReady = branches.length > 0;
  const defaultBranch = activeBranches.find((b) => b.isDefault) || activeBranches[0];
  const sampleAdditionalBranch = activeBranches.find((b) => b.id !== defaultBranch?.id);
  const sampleCsv = createSampleStaffCsv(defaultBranch?.code || "", sampleAdditionalBranch?.code || "");

  const reset = () => {
    setFileName(null);
    setFile(null);
    setResult(null);
    setImporting(false);
    setAllowLogin(false);
    setDefaultPassword("password");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      setFile(selected);
      setFileName(selected.name);
      setResult(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      setFile(dropped);
      setFileName(dropped.name);
      setResult(null);
    }
  };

  const handleImport = async () => {
    try { assertBranchWritable(); } catch (err: any) {
      setResult({ imported: 0, failed: 0, errors: [err?.message || "Select a specific branch to import staff."] });
      return;
    }
    if (!file) return;
    if (allowLogin && defaultPassword.trim().length < 6) {
      setResult({ imported: 0, failed: 0, errors: ["Default password must be at least 6 characters."] });
      return;
    }

    setImporting(true);
    setResult(null);

    try {
      const text = await file.text();
      const rows = parseCsv(text);
      if (rows.length < 2) {
        setResult({ imported: 0, failed: 0, errors: ["The CSV file is empty or missing data rows."] });
        return;
      }

      const headers = rows[0].map(normalizeHeader);
      const dataRows = rows.slice(1);
      const records: Record<string, any>[] = [];
      const branchAssignments = new Map<string, string[]>();
      const errors: string[] = [];
      const tenantId = getCurrentTenantId();

      const resolveBranch = (value: string): { id: string | null; error?: string } => {
        const trimmed = value.trim();
        if (!trimmed) return { id: null };
        const match = branches.find((b) =>
          b.id.toLowerCase() === trimmed.toLowerCase() ||
          b.code.toLowerCase() === trimmed.toLowerCase() ||
          b.name.toLowerCase() === trimmed.toLowerCase()
        );
        if (!match) return { id: null, error: `branch "${trimmed}" was not found` };
        if (!match.isActive) return { id: null, error: `branch "${trimmed}" is inactive` };
        return { id: match.id };
      };

      dataRows.forEach((values, idx) => {
        const row: Record<string, string> = {};
        headers.forEach((h, i) => {
          row[h] = values[i] ?? "";
        });

        const firstName = getCol(row, "First Name", "first_name");
        const lastName = getCol(row, "Last Name", "last_name");
        const fullName = getCol(row, "Name", "Full Name", "full_name") || [firstName, lastName].filter(Boolean).join(" ").trim();
        const email = getCol(row, "Email", "email").toLowerCase();
        const staffId = getCol(row, "Staff ID", "staff_id", "Staff Id") || makeStaffId(idx);
        const position = getCol(row, "Position", "position") || "Hospital Administration";
        const roleRaw = getCol(row, "Role", "System Role", "system_role");
        const role = roleRaw.trim() ? normalizeRole(roleRaw) : undefined;
        if (roleRaw.trim() && !role) {
          errors.push(`Row ${idx + 2}: unrecognized role "${roleRaw.trim()}"; using the position default.`);
        }
        const department = getCol(row, "Department", "department") || "Administrative";
        const phone = getCol(row, "Phone", "phone");
        const gender = getCol(row, "Gender", "gender");
        const employmentType = getCol(row, "Employment Type", "employment_type");
        const allowLoginCol = getCol(row, "Allow Login", "allow_login", "Can Login", "can_login").toLowerCase();
        const rowAllowLogin = allowLogin || ["yes", "true", "1", "y"].includes(allowLoginCol);
        const primaryBranchRaw = getCol(row, "Primary Branch", "primary_branch", "Branch");
        const additionalBranchesRaw = getCol(row, "Additional Branches", "additional_branches");

        if (!fullName && !email) {
          errors.push(`Row ${idx + 2}: missing name and email.`);
          return;
        }
        if (!fullName) {
          errors.push(`Row ${idx + 2}: missing name.`);
          return;
        }
        if (rowAllowLogin && !email) {
          errors.push(`Row ${idx + 2}: email is required when login is enabled.`);
          return;
        }

        let primaryBranchId = defaultBranch?.id || null;
        if (primaryBranchRaw.trim()) {
          const primary = resolveBranch(primaryBranchRaw);
          if (primary.error) {
            errors.push(`Row ${idx + 2}: ${primary.error}.`);
            return;
          }
          primaryBranchId = primary.id;
        }

        const additionalBranchIds: string[] = [];
        if (additionalBranchesRaw.trim()) {
          for (const part of additionalBranchesRaw.split(/[|;]/).map((v) => v.trim()).filter(Boolean)) {
            const additional = resolveBranch(part);
            if (additional.error) {
              errors.push(`Row ${idx + 2}: ${additional.error}.`);
              return;
            }
            if (additional.id && additional.id !== primaryBranchId && !additionalBranchIds.includes(additional.id)) {
              additionalBranchIds.push(additional.id);
            }
          }
        }

        records.push({
          staff_id: staffId,
          name: fullName,
          position,
          role: role || mapPositionToRole(position),
          department,
          availability_status: "Active",
          is_clinician: CLINICIAN_POSITIONS.includes(position),
          gender,
          address: "",
          email,
          phone,
          can_login: !!(rowAllowLogin && email),
          password: rowAllowLogin && email ? defaultPassword.trim() : "",
          profile_picture: "",
          ...(branchSupportReady ? { primary_branch_id: primaryBranchId } : {}),
        });
        branchAssignments.set(staffId, additionalBranchIds);

        void employmentType;
      });

      if (records.length === 0) {
        setResult({ imported: 0, failed: dataRows.length, errors: errors.length ? errors : ["No valid rows found."] });
        return;
      }

      let imported = 0;
      let insertFailed = 0;
      let seatsRemaining = Number.POSITIVE_INFINITY;
      if (allowLogin) {
        const seat = await checkSeatLimit();
        if (seat.total > 0) {
          seatsRemaining = Math.max(0, seat.total - seat.used);
        }
      }
      for (const record of records) {
        if (record.can_login) {
          if (seatsRemaining <= 0) {
            errors.push(`${record.name}: imported without login (staff seat limit reached).`);
            record.can_login = false;
            record.password = "";
          } else {
            seatsRemaining -= 1;
          }
        }

        const { error } = await (supabase.from("staff") as any).insert(record);
        if (error) {
          insertFailed++;
          errors.push(`${record.name}: ${error.message || "Failed to insert staff record."}`);
          continue;
        }

        const additionalBranchIds = branchAssignments.get(record.staff_id) || [];
        const allBranchIds = record.primary_branch_id
          ? [...new Set([record.primary_branch_id, ...additionalBranchIds])]
          : additionalBranchIds;
        if (branchSupportReady && allBranchIds.length > 0 && tenantId) {
          const { error: assignmentError } = await (supabase as any)
            .from("staff_branch_assignments")
            .insert(allBranchIds.map((branchId: string) => ({
              tenant_id: tenantId,
              staff_id: record.staff_id,
              branch_id: branchId,
              is_primary: branchId === record.primary_branch_id,
            })));
          if (assignmentError) {
            errors.push(`${record.name}: staff imported, but branch assignments could not be saved (${assignmentError.message || "unknown error"}).`);
          }
        }

        if (record.can_login && record.email) {
          try {
            const role = normalizeRole(record.role) || mapPositionToRole(record.position);
            const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
              email: record.email,
              password: defaultPassword.trim(),
              email_confirm: true,
              user_metadata: { full_name: record.name, role, primary_branch_id: record.primary_branch_id, branch_ids: additionalBranchIds },
            });

            let authUserId: string | undefined = (created as any)?.user?.id;

            if (createError) {
              const msg = (typeof createError === "string" ? createError : (createError as any).message || "").toLowerCase();
              if (msg.includes("already registered") || msg.includes("already exists")) {
                // Try to link existing auth user and update password/metadata.
                const { data: existingUsers } = await adminSupabase.auth.admin.listUsers();
                const existing = (((existingUsers as any)?.users) || []).find((u: any) => (u.email || "").toLowerCase() === record.email);
                if (existing?.id) {
                  authUserId = existing.id;
                  await adminSupabase.auth.admin.updateUserById(existing.id, {
                    password: defaultPassword.trim(),
                    user_metadata: { full_name: record.name, role, primary_branch_id: record.primary_branch_id, branch_ids: additionalBranchIds },
                  });
                } else {
                  errors.push(`${record.name}: login account already exists but could not be linked.`);
                }
              } else {
                errors.push(`${record.name}: staff imported, but login account was not created (${typeof createError === "string" ? createError : (createError as any).message || "unknown error"}).`);
              }
            }

            if (authUserId) {
              await (supabase.from("staff") as any)
                .update({ auth_user_id: authUserId })
                .eq("staff_id", record.staff_id);
              if (tenantId) {
                await adminSupabase.from("users").update({ tenant_id: tenantId, role, full_name: record.name }).eq("id", authUserId);
              } else {
                await adminSupabase.from("users").update({ role, full_name: record.name }).eq("id", authUserId);
              }
            }
          } catch (authErr: any) {
            errors.push(`${record.name}: staff imported, but login setup failed (${authErr?.message || "unknown error"}).`);
          }
        }

        imported++;
      }

      await refreshRecords();
      const parseSkipped = errors.filter((e) => e.startsWith("Row ")).length;
      setResult({ imported, failed: parseSkipped + insertFailed, errors });
    } catch (err: any) {
      setResult({ imported: 0, failed: 0, errors: [err?.message || "Failed to parse or import CSV."] });
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Bulk Import Staff</DialogTitle>
          <DialogDescription>
            Upload a CSV file to onboard multiple employees at once.
          </DialogDescription>
        </DialogHeader>

        <div className="py-4">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors",
              dragOver
                ? "border-sky-400 bg-sky-50"
                : "border-slate-300 hover:border-sky-300 hover:bg-sky-50/50"
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileSelect}
              className="hidden"
            />
            {fileName ? (
              <div className="flex flex-col items-center gap-2">
                <FileSpreadsheet className="w-10 h-10 text-sky-600" />
                <p className="text-sm font-medium text-slate-900">{fileName}</p>
                <p className="text-xs text-slate-400">
                  {result ? (result.failed === 0 ? "Imported successfully" : "Import finished with issues") : "Ready to import"}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload className="w-10 h-10 text-slate-300" />
                <p className="text-sm text-slate-600">
                  Drop your file here, or click to browse
                </p>
                <p className="text-xs text-slate-400">
                  Supports CSV files (Excel files should be saved as CSV first)
                </p>
              </div>
            )}
          </div>

          {result && (
            <div className={cn(
              "mt-4 p-3 rounded-lg border text-sm",
              result.failed === 0 ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-800"
            )}>
              <div className="flex items-center gap-2 font-medium">
                {result.failed === 0 && result.errors.length === 0 ? <Check className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                {result.imported} staff record{result.imported === 1 ? "" : "s"} imported
                {result.failed ? `, ${result.failed} row(s) skipped/failed` : ""}
                {result.failed === 0 && result.errors.length > 0 ? `, ${result.errors.length} warning(s)` : ""}.
              </div>
              {result.errors.length > 0 && (
                <ul className="mt-2 text-xs space-y-1 list-disc pl-4">
                  {result.errors.slice(0, 5).map((err, i) => <li key={i}>{err}</li>)}
                </ul>
              )}
            </div>
          )}

          <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-900">Allow login for imported staff</p>
                <p className="text-xs text-slate-500">Creates an auth account for rows with an email.</p>
              </div>
              <button
                type="button"
                onClick={() => setAllowLogin((v) => !v)}
                className={cn(
                  "relative w-11 h-6 rounded-full transition-colors shrink-0 mt-0.5",
                  allowLogin ? "bg-sky-600" : "bg-slate-300"
                )}
                aria-pressed={allowLogin}
                aria-label="Allow login for imported staff"
              >
                <span
                  className={cn(
                    "absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform",
                    allowLogin && "translate-x-5"
                  )}
                />
              </button>
            </div>
            {allowLogin && (
              <div className="space-y-1.5">
                <Label htmlFor="importDefaultPassword">Default password</Label>
                <Input
                  id="importDefaultPassword"
                  type="text"
                  value={defaultPassword}
                  onChange={(e) => setDefaultPassword(e.target.value)}
                  placeholder="password"
                />
                <p className="text-xs text-slate-400">Minimum 6 characters. Staff can be asked to change it later.</p>
              </div>
            )}
          </div>

          <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">
                  Required Columns
                </p>
                <p className="text-xs text-slate-500">
                  First Name, Last Name, Email, Staff ID, Position, Department
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Optional: Phone, Gender, Employment Type, Primary Branch, Additional Branches
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Branches accept a name or code. Primary defaults to the hospital's default branch.
                  Separate additional branches with | or ;.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" className="gap-2 shrink-0" onClick={() => downloadSampleCsv(sampleCsv)}>
                <Download className="w-4 h-4" />
                Sample CSV
              </Button>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>
            {result?.imported ? "Close" : "Cancel"}
          </Button>
          <Button
            onClick={handleImport}
            disabled={!file || importing}
            className={cn(
              "gap-2",
              result && result.failed === 0
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-sky-600 hover:bg-sky-700"
            )}
          >
            {importing ? (
              "Importing..."
            ) : result && result.failed === 0 ? (
              <>
                <Check className="w-4 h-4" />
                Imported
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                Import Staff
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
