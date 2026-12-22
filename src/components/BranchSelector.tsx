import React from "react";
import { Building2, Lock } from "lucide-react";
import { useBranch, ALL_BRANCHES } from "../context/BranchContext";

const BranchSelector: React.FC = () => {
  const { visibleBranches, currentBranchId, setCurrentBranchId, branchSystemReady, canViewAllBranches, canWrite, loading } = useBranch();

  if (!branchSystemReady || loading || visibleBranches.length === 0) return null;
  const readOnly = !canWrite;

  return (
    <div className="flex items-center gap-2 shrink-0">
      <Building2 className="w-4 h-4 text-slate-400 hidden sm:block" />
      <select
        aria-label="Active branch"
        value={currentBranchId}
        onChange={(e) => setCurrentBranchId(e.target.value)}
        className="h-8 max-w-[190px] rounded-full border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 shadow-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
      >
        {canViewAllBranches && <option value={ALL_BRANCHES}>All Branches</option>}
        {visibleBranches.map((branch) => (
          <option key={branch.id} value={branch.id}>{branch.name}</option>
        ))}
      </select>
      {readOnly && (
        <span
          title="All Branches is a read-only overview. Select a specific branch to make changes."
          className="hidden items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200 sm:inline-flex"
        >
          <Lock className="w-3 h-3" /> Read only
        </span>
      )}
    </div>
  );
};

export default BranchSelector;
