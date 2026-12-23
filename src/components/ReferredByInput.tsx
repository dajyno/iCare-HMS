import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Check, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { supabase } from "@/src/lib/supabase";

interface ReferredByInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

/**
 * Deduplicates referrer names case-insensitively while keeping the most
 * frequently used spelling as the canonical label.
 */
function buildCanonicalReferrers(rawNames: (string | null | undefined)[]): string[] {
  const counts = new Map<string, Map<string, number>>();
  for (const raw of rawNames) {
    const trimmed = (raw || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    let variants = counts.get(key);
    if (!variants) {
      variants = new Map();
      counts.set(key, variants);
    }
    variants.set(trimmed, (variants.get(trimmed) ?? 0) + 1);
  }

  const canonical: string[] = [];
  for (const variants of counts.values()) {
    let best = "";
    let bestCount = -1;
    for (const [label, count] of variants.entries()) {
      if (count > bestCount) {
        best = label;
        bestCount = count;
      }
    }
    if (best) canonical.push(best);
  }

  return canonical.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function ReferredByInput({
  value,
  onChange,
  placeholder = "Optional — search or add referrer",
  className = "h-9 text-sm",
}: ReferredByInputProps) {
  const [open, setOpen] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: referrers = [] } = useQuery({
    queryKey: ["known-referrers"],
    staleTime: 60_000,
    queryFn: async () => {
      const [labRes, radRes] = await Promise.all([
        (supabase as any)
          .from("lab_requests")
          .select("referred_by")
          .not("referred_by", "is", null),
        (supabase as any)
          .from("radiology_requests")
          .select("referred_by")
          .not("referred_by", "is", null),
      ]);
      const names: string[] = [];
      for (const row of (labRes.data as any[]) || []) {
        if (row?.referred_by) names.push(row.referred_by);
      }
      for (const row of (radRes.data as any[]) || []) {
        if (row?.referred_by) names.push(row.referred_by);
      }
      return buildCanonicalReferrers(names);
    },
  });

  const query = value.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!query) return referrers.slice(0, 8);
    return referrers
      .filter((name) => name.toLowerCase().includes(query))
      .slice(0, 8);
  }, [referrers, query]);

  const hasExactMatch = useMemo(() => {
    if (!query) return false;
    return referrers.some((name) => name.toLowerCase() === query);
  }, [referrers, query]);

  const handleSelect = (name: string) => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    onChange(name);
    setOpen(false);
  };

  return (
    <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
      <Input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
          setOpen(true);
        }}
        onBlur={() => {
          blurTimerRef.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder}
        className={`pl-9 ${className}`}
        autoComplete="off"
      />
      {open && (matches.length > 0 || (query && !hasExactMatch)) && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-56 overflow-y-auto py-1">
          {matches.map((name) => {
            const isSelected = name.toLowerCase() === query;
            return (
              <button
                key={name}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelect(name)}
                className="w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-sky-50 hover:text-sky-700 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="truncate">{name}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" />}
              </button>
            );
          })}
          {query && !hasExactMatch && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(value.trim())}
              className={`w-full px-3 py-2 text-left text-sm text-sky-600 hover:bg-sky-50 flex items-center gap-2 transition-colors ${
                matches.length > 0 ? "border-t border-slate-100 mt-1 pt-2" : ""
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Add new referrer: <strong className="font-semibold">{value.trim()}</strong>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default ReferredByInput;
