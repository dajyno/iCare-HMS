import { useState, useEffect, type FormEvent } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useStaff } from "./StaffContext";
import { useBranch, useBranchWriteGuard } from "@/src/context/BranchContext";
import { useCheckSeatLimit } from "@/src/hooks/useSeatLimit";
import UpgradeSubscriptionModal from "@/src/components/UpgradeSubscriptionModal";
import type { StaffRecord } from "./types";
import { DEPARTMENT_CATEGORIES, getPositionsForDepartment, CLINICIAN_POSITIONS, mapPositionToRole } from "./data";
import RoleSelect from "./RoleSelect";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function AddStaffModal({ open, onClose }: Props) {
  const { addRecord } = useStaff();
  const { branches, activeBranches, multiBranchEnabled } = useBranch();
  const assertBranchWritable = useBranchWriteGuard();
  const checkSeatLimit = useCheckSeatLimit();
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [staffId, setStaffId] = useState("");
  const [department, setDepartment] = useState("");
  const [gender, setGender] = useState("");
  const [address, setAddress] = useState("");
  const [position, setPosition] = useState("");
  const [role, setRole] = useState("Admin");
  const [primaryBranchId, setPrimaryBranchId] = useState("");
  const [additionalBranchIds, setAdditionalBranchIds] = useState<string[]>([]);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | undefined>(undefined);

  useEffect(() => {
    if (open) {
      const el = document.querySelector<HTMLElement>('[data-slot="dialog-content"]');
      setPortalContainer(el?.parentElement ?? undefined);
      const defaultBranch = activeBranches.find((b) => b.isDefault) || activeBranches[0];
      setPrimaryBranchId(defaultBranch?.id || "");
      setAdditionalBranchIds([]);
    } else {
      setPortalContainer(undefined);
    }
  }, [open, activeBranches]);

  const positionOptions = department ? getPositionsForDepartment(department) : [];
  const branchSupportReady = branches.length > 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    if (!firstName || !lastName || !position || !staffId) return;

    const seatCheck = await checkSeatLimit();
    if (!seatCheck.allowed) {
      setShowUpgradeModal(true);
      return;
    }

    const newRecord: StaffRecord = {
      staff_id: staffId,
      name: `${firstName} ${lastName}`.trim(),
      position,
      role,
      department,
      availability_status: "Active",
      is_clinician: CLINICIAN_POSITIONS.includes(position),
      gender,
      address,
      email,

      phone,
      canLogin: false,
      password: "",
      profilePicture: "",
      ...(branchSupportReady
        ? { primaryBranchId: primaryBranchId || null, branchIds: additionalBranchIds }
        : {}),
    };

    const { error } = await addRecord(newRecord);
    if (error) {
      toast.error(typeof error === "string" ? error : error?.message || "Failed to add staff record");
      return;
    }
    setFirstName("");
    setLastName("");
    setEmail("");
    setPhone("");
    setStaffId("");
    setDepartment("");
    setGender("");
    setAddress("");
    setPosition("");
    setPrimaryBranchId("");
    setAdditionalBranchIds([]);
    toast.success("Staff record added");
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add New Staff</DialogTitle>
          <DialogDescription>
            Onboard a new employee into the hospital workforce schema.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-4 py-2"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="afn">First Name</Label>
              <Input
                id="afn"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="John"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="aln">Last Name</Label>
              <Input
                id="aln"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Doe"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="aemail">Contact Email</Label>
              <Input
                id="aemail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="john.doe@icare.com"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="aphone">Phone Number</Label>
              <Input
                id="aphone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 234 567 890"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="astaffId">Staff ID</Label>
              <Input
                id="astaffId"
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                placeholder="STF-2026-XXXX"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="adepartment">Department Category</Label>
              <Select value={department} onValueChange={(v) => { setDepartment(v); setPosition(""); }}>
                <SelectTrigger className="w-full h-10" id="adepartment">
                  <SelectValue placeholder="Select department..." />
                </SelectTrigger>
                <SelectContent container={portalContainer}>
                  {DEPARTMENT_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="agender">Gender</Label>
              <Select value={gender} onValueChange={setGender}>
                <SelectTrigger className="w-full h-10" id="agender">
                  <SelectValue placeholder="Select gender..." />
                </SelectTrigger>
                <SelectContent container={portalContainer}>
                  <SelectItem value="Male">Male</SelectItem>
                  <SelectItem value="Female">Female</SelectItem>
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="aposition">Position</Label>
              <Select
                value={position}
                onValueChange={(v) => {
                  setPosition(v);
                  setRole(mapPositionToRole(v));
                }}
                disabled={!department}
              >
                <SelectTrigger className="w-full h-10" id="aposition">
                  <SelectValue placeholder={department ? "Select a position..." : "Pick a department first"} />
                </SelectTrigger>
                <SelectContent container={portalContainer}>
                  {positionOptions.map((opt) => (
                    <SelectItem key={opt} value={opt}>
                      {opt}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="arole">System Role</Label>
              <RoleSelect
                id="arole"
                value={role}
                onValueChange={setRole}
                container={portalContainer}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="aaddress">Home Address</Label>
            <textarea
              id="aaddress"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, City, State, ZIP"
              rows={2}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 resize-none"
            />
          </div>

          {branchSupportReady && multiBranchEnabled && activeBranches.length > 0 && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="space-y-1.5">
                <Label htmlFor="aprimarybranch">Primary Branch</Label>
                <select
                  id="aprimarybranch"
                  value={primaryBranchId}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPrimaryBranchId(next);
                    setAdditionalBranchIds((prev) => prev.filter((id) => id !== next));
                  }}
                  className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                >
                  <option value="">Select a branch...</option>
                  {activeBranches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name} ({branch.code})
                    </option>
                  ))}
                </select>
              </div>
              {activeBranches.length > 1 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-700">Additional Branches</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeBranches
                      .filter((branch) => branch.id !== primaryBranchId)
                      .map((branch) => (
                        <label key={branch.id} className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={additionalBranchIds.includes(branch.id)}
                            onChange={(e) => {
                              setAdditionalBranchIds((prev) =>
                                e.target.checked
                                  ? [...new Set([...prev, branch.id])]
                                  : prev.filter((id) => id !== branch.id)
                              );
                            }}
                            className="rounded border-slate-300 text-sky-600"
                          />
                          {branch.name}
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            className="bg-sky-600 hover:bg-sky-700"
          >
            Save Staff Record
          </Button>
        </DialogFooter>
      </DialogContent>

      <UpgradeSubscriptionModal
        open={showUpgradeModal}
        onOpenChange={setShowUpgradeModal}
        resourceType="seats"
      />
    </Dialog>
  );
}
