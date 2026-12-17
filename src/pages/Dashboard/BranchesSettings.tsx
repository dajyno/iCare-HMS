import React, { useState } from "react";
import { Building2, Check, MapPin, Plus, RefreshCw } from "lucide-react";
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
            {branches.map((branch) => (
              <div key={branch.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">{branch.name}</p>
                      <span className="font-mono text-[10px] text-slate-500">{branch.code}</span>
                      {branch.isDefault && <Badge variant="outline" className="border-sky-200 bg-sky-50 text-sky-700">Default</Badge>}
                      {!branch.isActive && <Badge variant="outline" className="border-slate-200 bg-slate-50 text-slate-500">Inactive</Badge>}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{branch.address || "No address set"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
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
              </div>
            ))}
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
