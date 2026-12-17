import React from "react";
import { Building2 } from "lucide-react";
import { useBranch, ALL_BRANCHES } from "../context/BranchContext";

const BranchSelector: React.FC = () => {
  const { activeBranches, currentBranchId, setCurrentBranchId, multiBranchEnabled, canViewAllBranches, loading } = useBranch();

  if (!multiBranchEnabled || loading || activeBranches.length === 0) return null;

  return (
    <div className="flex items-center gap-2 shrink-0">
      <Building2 className="w-4 h-4 text-slate-400 hidden sm:block" />
      <select
        aria-label="Active branch"
        value={currentBranchId}
        onChange={(e) => setCurrentBranchId(e.target.value)}
        className="h-8 max-w-[170px] rounded-full border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 shadow-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
      >
        {canViewAllBranches && <option value={ALL_BRANCHES}>All Branches</option>}
        {activeBranches.map((branch) => (
          <option key={branch.id} value={branch.id}>{branch.name}</option>
        ))}
      </select>
    </div>
  );
};

export default BranchSelector;
