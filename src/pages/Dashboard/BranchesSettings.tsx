import React, { useState } from "react";
import { Building2, Check, MapPin, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useBranch } from "@/src/context/BranchContext";

const BranchesSettings: React.FC = () => {
  const { branches, multiBranchEnabled, loading, error, refreshBranches, createBranch, updateBranch } = useBranch();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editSaving, setEditSaving] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!multiBranchEnabled) return;
    setSaving(true);
    const result = await createBranch({ name, code, address, phone, email, isDefault: branches.length === 0 });
    setSaving(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    setName("");
    setCode("");
    setAddress("");
    setPhone("");
    setEmail("");
    toast.success("Branch added");
  };

  const startEdit = (branch: { id: string; name: string; code: string; address: string; phone: string; email: string }) => {
    setEditingId(branch.id);
    setEditName(branch.name);
    setEditCode(branch.code);
    setEditAddress(branch.address || "");
    setEditPhone(branch.phone || "");
    setEditEmail(branch.email || "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditName("");
    setEditCode("");
    setEditAddress("");
    setEditPhone("");
    setEditEmail("");
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    if (!editName.trim() || !editCode.trim()) {
      toast.error("Branch name and code are required.");
      return;
    }
    setEditSaving(true);
    const result = await updateBranch(editingId, {
      name: editName.trim(),
      code: editCode.trim().toUpperCase(),
      address: editAddress,
      phone: editPhone,
      email: editEmail,
    });
    setEditSaving(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success("Branch updated");
    cancelEdit();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-600" />
            Hospital Branches
          </CardTitle>
          <CardDescription>Manage the physical locations for this hospital organization.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {error}
            </div>
          )}
          {!multiBranchEnabled && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
              Multi-branch requires the Enterprise Network plan. Contact your administrator to upgrade.
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-500">{branches.length} branch{branches.length === 1 ? "" : "es"} configured</p>
            <Button variant="ghost" size="sm" onClick={() => void refreshBranches()} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>

          <div className="space-y-2">
            {branches.map((branch) => {
              const isEditing = editingId === branch.id;
              return (
                <div key={branch.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{branch.name}</p>
                          <span className="font-mono text-[10px] text-slate-500">{branch.code}</span>
                          {branch.isDefault && <Badge variant="outline" className="border-sky-200 bg-sky-50 text-sky-700">Default</Badge>}
                          {!branch.isActive && <Badge variant="outline" className="border-slate-200 bg-slate-50 text-slate-500">Inactive</Badge>}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{branch.address || "No address set"}</p>
                        {(branch.phone || branch.email) && (
                          <p className="text-[11px] text-slate-400 mt-0.5">{[branch.phone, branch.email].filter(Boolean).join(" · ")}</p>
                        )}
                      </div>
                    </div>
                    {!isEditing && (
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => startEdit(branch)}>
                          <Pencil className="w-3.5 h-3.5 mr-1" />
                          Edit
                        </Button>
                        {!branch.isDefault && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={!multiBranchEnabled}
                            onClick={async () => {
                              const result = await updateBranch(branch.id, { isDefault: true });
                              if (result.error) toast.error(result.error);
                              else toast.success("Default branch updated");
                            }}
                          >
                            <Check className="w-3.5 h-3.5 mr-1" />
                            Make default
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 text-xs"
                          disabled={!multiBranchEnabled}
                          onClick={async () => {
                            const result = await updateBranch(branch.id, { isActive: !branch.isActive });
                            if (result.error) toast.error(result.error);
                            else toast.success(branch.isActive ? "Branch deactivated" : "Branch activated");
                          }}
                        >
                          {branch.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </div>
                    )}
                  </div>

                  {isEditing && (
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-100 pt-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Branch Name</Label>
                        <Input value={editName} onChange={(e) => setEditName(e.target.value)} className="h-9" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Branch Code</Label>
                        <Input value={editCode} onChange={(e) => setEditCode(e.target.value.toUpperCase())} className="h-9 font-mono" />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className="text-xs">Address</Label>
                        <Input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} className="h-9" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Phone</Label>
                        <Input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} className="h-9" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Email</Label>
                        <Input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} className="h-9" />
                      </div>
                      <div className="sm:col-span-2 flex items-center gap-2">
                        <Button size="sm" className="h-8 bg-sky-600 hover:bg-sky-700" onClick={() => void handleSaveEdit()} disabled={editSaving}>
                          {editSaving ? "Saving..." : "Save changes"}
                        </Button>
                        <Button variant="ghost" size="sm" className="h-8" onClick={cancelEdit} disabled={editSaving}>
                          <X className="w-3.5 h-3.5 mr-1" />
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {branches.length === 0 && !loading && (
              <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                No branches found. Apply the branch database migration to create the default branch.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {multiBranchEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-sky-600" />
              Add Branch
            </CardTitle>
            <CardDescription>Create another location for this hospital.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="branch-name">Branch Name</Label>
                <Input id="branch-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="West Branch" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-code">Branch Code</Label>
                <Input id="branch-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="WEST" required />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="branch-address">Address</Label>
                <Input id="branch-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="12 West Avenue" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-phone">Phone</Label>
                <Input id="branch-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+234..." />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-email">Email</Label>
                <Input id="branch-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="west@hospital.com" />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" className="bg-sky-600 hover:bg-sky-700" disabled={saving}>
                  {saving ? "Saving..." : "Add Branch"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default BranchesSettings;
