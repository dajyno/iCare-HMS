import { useState, useEffect, useRef, type ChangeEvent } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  ArrowLeft,
  User,
  Settings,
  Camera,
  Trash2,
  AlertTriangle,
  History,
} from "lucide-react";
import { supabase } from "@/src/lib/supabase";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { useAuth } from "@/src/context/AuthContext";
import { saveCustomAccount, removeCustomAccount } from "@/src/lib/accountsStore";
import { useCheckSeatLimit } from "@/src/hooks/useSeatLimit";
import UpgradeSubscriptionModal from "@/src/components/UpgradeSubscriptionModal";
import { useStaff } from "./StaffContext";
import { useBranch, useBranchWriteGuard } from "@/src/context/BranchContext";
import { DEPARTMENT_CATEGORIES, getPositionsForDepartment, CLINICIAN_POSITIONS, getStaffRole } from "./data";
import { normalizeRole } from "@/src/lib/roles";
import RoleSelect from "./RoleSelect";
import { toast } from "sonner";

const STATUS_STYLES: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700 border-emerald-200",
  "Off-Duty": "bg-slate-100 text-slate-500 border-slate-200",
  "On Leave": "bg-amber-100 text-amber-700 border-amber-200",
};

interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entity_id: string;
  details: any;
  timestamp: string;
}

function formatTimestamp(ts: string) {
  const d = new Date(ts);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60000) return "Just now";
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function StaffProfile() {
  const { id, hospital_slug } = useParams<{ id: string; hospital_slug: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { records, updateRecord, deleteRecord } = useStaff();
  const { branches, activeBranches, multiBranchEnabled } = useBranch();
  const assertBranchWritable = useBranchWriteGuard();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const checkSeatLimit = useCheckSeatLimit();

  const staff = records.find((r) => r.staff_id === id);
  const branchSupportReady = branches.length > 0;

  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [department, setDepartment] = useState("");
  const [gender, setGender] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [profilePicture, setProfilePicture] = useState("");
  const [canLogin, setCanLogin] = useState(false);
  const [role, setRole] = useState("Admin");
  const [password, setPassword] = useState("");
  const [availabilityStatus, setAvailabilityStatus] = useState("");
  const [primaryBranchId, setPrimaryBranchId] = useState("");
  const [additionalBranchIds, setAdditionalBranchIds] = useState<string[]>([]);

  useEffect(() => {
    if (staff) {
      setName(staff.name);
      setPosition(staff.position);
      setDepartment(staff.department);
      setGender(staff.gender);
      setAddress(staff.address);
      setEmail(staff.email);
      setPhone(staff.phone);
      setProfilePicture(staff.profilePicture);
      setCanLogin(staff.canLogin);
      setRole(getStaffRole(staff));
      setPassword(staff.password);
      setAvailabilityStatus(staff.availability_status);
      setPrimaryBranchId(staff.primaryBranchId || "");
      setAdditionalBranchIds((staff.branchIds || []).filter((id) => id !== staff.primaryBranchId));
    }
  }, [staff?.staff_id]);

  useEffect(() => {
    if (!staff || primaryBranchId || activeBranches.length === 0) return;
    const fallback = activeBranches.find((b) => b.isDefault) || activeBranches[0];
    setPrimaryBranchId(fallback.id);
  }, [activeBranches, primaryBranchId, staff?.staff_id]);

  const { data: auditLogs = [] } = useQuery({
    queryKey: ["staff-audit-logs", staff?.authUserId],
    queryFn: async () => {
      if (!staff?.authUserId) return [];
      const { data, error } = await (supabase as any)
        .from("audit_logs")
        .select("*")
        .eq("user_id", staff.authUserId)
        .order("timestamp", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data as AuditLog[]) ?? [];
    },
    enabled: !!staff?.authUserId,
  });

  if (!staff) {
    return (
      <div className="text-center py-24">
        <p className="text-lg text-slate-500">Staff member not found</p>
        <Button
          onClick={() => navigate(`/${hospital_slug}/staff`)}
          variant="outline"
          className="mt-4"
        >
          Back to Staff Roster
        </Button>
      </div>
    );
  }

  const isOwnProfile = !!user && (
    (!!staff.authUserId && user.id === staff.authUserId) ||
    (!!user.email && !!staff.email && user.email.toLowerCase() === staff.email.toLowerCase())
  );
  const staffRole: string = normalizeRole(role) || getStaffRole(staff);

  const handlePictureUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const dataUrl = ev.target?.result as string;
      setProfilePicture(dataUrl);
      await updateRecord(staff.staff_id, { profilePicture: dataUrl });
      if (isOwnProfile) {
        localStorage.setItem("staff_profile_picture", dataUrl);
        window.dispatchEvent(
          new CustomEvent("profile-picture-updated", { detail: dataUrl })
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDetails = async () => {
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    if (!position) return;
    const { error: saveError } = await updateRecord(staff.staff_id, {
      name,
      position,
      department,
      gender,
      address,
      email,
      phone,
      profilePicture,
      role: staffRole,
      is_clinician: CLINICIAN_POSITIONS.includes(position),
      ...(branchSupportReady
        ? { primaryBranchId: primaryBranchId || null, branchIds: additionalBranchIds }
        : {}),
    });
    if (saveError) {
      toast.error("Failed to save staff details");
      return;
    }

    if (staff.authUserId) {
      const { data: existingUser } = await adminSupabase
        .from("users")
        .select("id")
        .eq("id", staff.authUserId)
        .maybeSingle();
      if (existingUser) {
        const { error: userError } = await adminSupabase
          .from("users")
          .update({ full_name: name, role: staffRole })
          .eq("id", staff.authUserId);
        if (userError) {
          console.error("Failed to sync to users table:", userError);
          toast.error("Staff record saved but user sync failed");
          return;
        }
      }
    }

    if (profilePicture && isOwnProfile) {
      localStorage.setItem("staff_profile_picture", profilePicture);
      window.dispatchEvent(
        new CustomEvent("profile-picture-updated", { detail: profilePicture })
      );
    }
    toast.success("Profile details saved");
    navigate(`/${hospital_slug}/staff`);
  };

  const handleSaveSettings = async () => {
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    await updateRecord(staff.staff_id, {
      canLogin,
      password: canLogin ? password : "",
      role: staffRole,
      availability_status: availabilityStatus as any,
    });

    // New: Update password in Auth if changed and already linked
    if (canLogin && password.length >= 6 && staff.authUserId && password !== staff.password) {
      try {
        const { error } = await adminSupabase.auth.admin.updateUserById(staff.authUserId, { password });
        if (error) throw error;
        toast.success("Password updated in authentication system");
      } catch (err: any) {
        toast.error("Failed to update authentication password");
        console.error(err);
        return;
      }
    }

    if (canLogin && password.length >= 6 && staff.email) {
      if (!staff.canLogin) {
        const seatCheck = await checkSeatLimit();
        if (!seatCheck.allowed) {
          setShowUpgradeModal(true);
          return;
        }
      }
      saveCustomAccount(staff.email, { name: staff.name, role: staffRole });

      // Only attempt to create if not already linked
      if (!staff.authUserId) {
        try {
          const { data, error } = await adminSupabase.auth.admin.createUser({
            email: staff.email,
            password,
            email_confirm: true,
            user_metadata: { full_name: staff.name, role: staffRole },
          });
          if (error) {
            const errMsg = typeof error === "string" ? error : error.message || "";
            if (errMsg.includes("already registered")) {
              const { data: existingUser } = await adminSupabase
                .from("users")
                .select("id")
                .eq("email", staff.email)
                .maybeSingle();
              const targetUserId = existingUser?.id;
              if (!targetUserId) {
                const { data: authList } = await adminSupabase.auth.admin.listUsers();
                const authUser = authList?.users?.find(
                  (u: any) => u.email?.toLowerCase() === staff.email.toLowerCase()
                );
                if (authUser) {
                  const { error: insertErr } = await adminSupabase
                    .from("users")
                    .insert({
                      id: authUser.id,
                      full_name: staff.name,
                      email: staff.email,
                      role: staffRole,
                      status: "active",
                    });
                  if (!insertErr) {
                    await updateRecord(staff.staff_id, { authUserId: authUser.id });
                    await adminSupabase.auth.admin.updateUserById(authUser.id, {
                      password,
                      user_metadata: { full_name: staff.name, role: staffRole },
                    });
                  }
                }
              } else {
                await updateRecord(staff.staff_id, { authUserId: targetUserId });
                await adminSupabase.auth.admin.updateUserById(targetUserId, {
                  password,
                  user_metadata: { full_name: staff.name, role: staffRole },
                });
              }
              toast.success("Login access granted (account already exists)");
            } else {
              toast.error(errMsg || "Failed to create account");
            }
            return;
          }
          if (data?.user?.id) {
            await updateRecord(staff.staff_id, { authUserId: data.user.id });
          }
          toast.success("Login access granted");
        } catch (err: any) {
          toast.error(err?.message || "Failed to create account");
          return;
        }
      }
    } else if (!canLogin && staff.email) {
      removeCustomAccount(staff.email);
      toast.success("Login access revoked");
    }

    toast.success("Staff settings saved");
  };

  const handleDelete = async () => {
    try { assertBranchWritable(); } catch (err: any) { toast.error(err?.message || "Select a specific branch to make changes"); return; }
    await deleteRecord(staff.staff_id);
    setShowDeleteConfirm(false);
    navigate(`/${hospital_slug}/staff`);
  };

  const currentPrimaryBranchId = staff.primaryBranchId || "";
  const currentAdditionalBranchIds = (staff.branchIds || []).filter((id) => id !== staff.primaryBranchId);
  const branchChanged =
    primaryBranchId !== currentPrimaryBranchId ||
    JSON.stringify([...additionalBranchIds].sort()) !== JSON.stringify([...currentAdditionalBranchIds].sort());

  const changed =
    name !== staff.name ||
    position !== staff.position ||
    department !== staff.department ||
    gender !== staff.gender ||
    address !== staff.address ||
    email !== staff.email ||
    phone !== staff.phone ||
    profilePicture !== staff.profilePicture ||
    branchChanged;

  const settingsChanged =
    canLogin !== staff.canLogin ||
    (canLogin && password !== staff.password) ||
    staffRole !== getStaffRole(staff) ||
    availabilityStatus !== staff.availability_status;

  const nameParts = name.split(" ");
  const firstName = nameParts[0] || "";
  const lastName = nameParts.slice(1).join(" ") || "";

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
      className="space-y-6 animate-in fade-in duration-500"
    >
      {/* Back Button + Header */}
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate(`/${hospital_slug}/staff`)}
          className="h-8 w-8"
        >
          <ArrowLeft className="w-4 h-4" />
        </Button>
        <div className="flex items-center gap-3 flex-1">
          {/* Profile Picture */}
          <div className="relative shrink-0">
            <div
              onClick={() => fileInputRef.current?.click()}
              className="w-12 h-12 rounded-full bg-slate-100 border-2 border-slate-200 flex items-center justify-center overflow-hidden cursor-pointer hover:border-sky-300 transition-colors group"
            >
              {profilePicture ? (
                <img
                  src={profilePicture}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-5 h-5 text-slate-400 group-hover:text-sky-500 transition-colors" />
              )}
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors rounded-full flex items-center justify-center">
                <Camera className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePictureUpload}
              className="hidden"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900 truncate">
              {name}
            </h1>
            <p className="text-sm text-slate-500">{staff.staff_id}</p>
          </div>
        </div>
        <Badge className={STATUS_STYLES[staff.availability_status]}>
          {staff.availability_status}
        </Badge>
      </div>

      {/* Tabbed Workspace */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="p-6">
          <Tabs defaultValue="details" className="space-y-4">
            <TabsList className="bg-slate-100 p-0.5">
              <TabsTrigger
                value="details"
                className="gap-1.5 data-[state=active]:bg-white text-xs"
              >
                <User className="w-3.5 h-3.5" />
                Staff Details
              </TabsTrigger>

              <TabsTrigger
                value="settings"
                className="gap-1.5 data-[state=active]:bg-white text-xs"
              >
                <Settings className="w-3.5 h-3.5" />
                Settings
              </TabsTrigger>

              <TabsTrigger
                value="activity"
                className="gap-1.5 data-[state=active]:bg-white text-xs"
              >
                <History className="w-3.5 h-3.5" />
                Activity Logs
              </TabsTrigger>
            </TabsList>

            {/* === DETAILS TAB === */}
            <TabsContent value="details" className="mt-0 pt-4">
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="edName">Full Name</Label>
                    <Input
                      id="edName"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Staff ID</Label>
                    <Input
                      value={staff.staff_id}
                      disabled
                      className="bg-slate-50 text-slate-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="edDept">Department Category</Label>
                    <Select value={department} onValueChange={(v) => { setDepartment(v); setPosition(""); }}>
                      <SelectTrigger className="w-full h-10" id="edDept">
                        <SelectValue placeholder="Select department..." />
                      </SelectTrigger>
                      <SelectContent>
                        {DEPARTMENT_CATEGORIES.map((cat) => (
                          <SelectItem key={cat} value={cat}>
                            {cat}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edPosition">Position</Label>
                    <Select
                      value={position}
                      onValueChange={setPosition}
                      disabled={!department}
                    >
                      <SelectTrigger className="w-full h-10" id="edPosition">
                        <SelectValue placeholder={department ? "Select a position..." : "Pick a department first"} />
                      </SelectTrigger>
                      <SelectContent>
                        {getPositionsForDepartment(department).map((opt) => (
                          <SelectItem key={opt} value={opt}>
                            {opt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="edGender">Gender</Label>
                    <Select value={gender} onValueChange={setGender}>
                      <SelectTrigger className="w-full h-10" id="edGender">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Male">Male</SelectItem>
                        <SelectItem value="Female">Female</SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edEmail">Email</Label>
                    <Input
                      id="edEmail"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="edPhone">Phone</Label>
                    <Input
                      id="edPhone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edAddress">Home Address</Label>
                  <textarea
                    id="edAddress"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    rows={2}
                    className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 resize-none"
                  />
                </div>

                {branchSupportReady && multiBranchEnabled && activeBranches.length > 0 && (
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-800">Branch Assignment</p>
                      <p className="text-xs text-slate-500">Choose this staff member's primary location and any additional locations.</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="edPrimaryBranch">Primary Branch</Label>
                      <select
                        id="edPrimaryBranch"
                        value={primaryBranchId}
                        onChange={(e) => {
                          const next = e.target.value;
                          setPrimaryBranchId(next);
                          setAdditionalBranchIds((prev) => prev.filter((id) => id !== next));
                        }}
                        className="h-10 w-full sm:w-72 rounded-lg border border-input bg-white px-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                      >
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

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <span className="text-xs text-slate-400">
                    {changed
                      ? "You have unsaved changes"
                      : "All details are up to date"}
                  </span>
                  <Button
                    onClick={handleSaveDetails}
                    disabled={!changed}
                    size="sm"
                    className="gap-2 bg-sky-600 hover:bg-sky-700"
                  >
                    Save Details
                  </Button>
                </div>
              </div>
            </TabsContent>

            {/* === SETTINGS TAB === */}
            <TabsContent value="settings" className="mt-0 pt-4">
              <div className="space-y-6">
                {/* Login Toggle */}
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Account Access
                  </h3>
                  <div className="flex items-center justify-between p-4 rounded-lg bg-slate-50 border border-slate-200">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Allow system login
                      </p>
                      <p className="text-xs text-slate-500">
                        Grants this staff member access to the iCare software
                      </p>
                    </div>
                    <button
                      onClick={() => setCanLogin(!canLogin)}
                      className={cn(
                        "relative w-11 h-6 rounded-full transition-colors",
                        canLogin ? "bg-sky-600" : "bg-slate-300"
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform",
                          canLogin && "translate-x-5"
                        )}
                      />
                    </button>
                  </div>

                  {canLogin && (
                    <div className="space-y-4 pl-1">
                      <div className="space-y-1.5">
                        <Label htmlFor="edRole">System Role</Label>
                        <RoleSelect id="edRole" value={staffRole} onValueChange={setRole} />
                        <p className="text-xs text-slate-400">
                          HospitalAdmin is a senior role with full access. Admin uses the RBAC matrix permissions.
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="edPassword">
                          Set Password{" "}
                          <span className="text-xs text-slate-400 font-normal">
                            (minimum 6 characters)
                          </span>
                        </Label>
                        <Input
                          id="edPassword"
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter a password for this staff"
                          minLength={6}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Availability Status */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Availability Status
                  </h3>
                  <div className="space-y-1.5">
                    <Label htmlFor="edStatus">Current Status</Label>
                    <Select
                      value={availabilityStatus}
                      onValueChange={setAvailabilityStatus}
                    >
                      <SelectTrigger className="w-full sm:w-64 h-10" id="edStatus">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Active">
                          <span className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" />
                            Active
                          </span>
                        </SelectItem>
                        <SelectItem value="Off-Duty">
                          <span className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-slate-400" />
                            Off-Duty
                          </span>
                        </SelectItem>
                        <SelectItem value="On Leave">
                          <span className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-400" />
                            On Leave
                          </span>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Save + Delete */}
                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="gap-2"
                    onClick={() => setShowDeleteConfirm(true)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Profile
                  </Button>
                  <Button
                    onClick={handleSaveSettings}
                    disabled={!settingsChanged}
                    size="sm"
                    className="gap-2 bg-sky-600 hover:bg-sky-700"
                  >
                    Save Settings
                  </Button>
                </div>
              </div>
            </TabsContent>

            {/* === ACTIVITY LOGS TAB === */}
            <TabsContent value="activity" className="mt-0 pt-4">
              <Card className="border-none shadow-none">
                <CardHeader className="px-0 pt-0">
                  <CardTitle className="text-sm font-bold text-slate-700">
                    Activity Logs
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-0">
                  {!staff.authUserId ? (
                    <div className="text-center py-12 text-slate-400 space-y-2">
                      <p className="text-sm font-medium">No auth user linked</p>
                      <p className="text-xs opacity-70">This staff member has no login account, so no activity logs are available.</p>
                    </div>
                  ) : auditLogs.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 space-y-2">
                      <p className="text-sm font-medium">No logs yet</p>
                      <p className="text-xs opacity-70">Actions performed by this staff member will appear here.</p>
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-[500px] overflow-y-auto pr-1">
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="flex items-center justify-between py-2.5 px-3 rounded-lg hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {log.action}
                              </p>
                              {log.entity && (
                                <p className="text-[11px] text-slate-400 truncate">
                                  {log.entity}
                                  {log.entity_id ? ` — ${log.entity_id.slice(0, 8)}` : ""}
                                </p>
                              )}
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono shrink-0 ml-4">
                            {formatTimestamp(log.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <UpgradeSubscriptionModal
        open={showUpgradeModal}
        onOpenChange={setShowUpgradeModal}
        resourceType="seats"
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              Delete Staff Profile
            </DialogTitle>
            <DialogDescription>
              This action permanently removes{" "}
              <span className="font-semibold text-slate-900">{staff.name}</span>{" "}
              from the workforce roster. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowDeleteConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              className="gap-2"
            >
              <Trash2 className="w-4 h-4" />
              Delete Permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
