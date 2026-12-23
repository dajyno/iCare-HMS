import { useState, useMemo, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel } from "@/src/lib/supabase";
import { generateInvoiceNumber } from "@/src/lib/invoiceNumber";
import { computeTotalWithVat } from "../Billing/billingTypes";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import {
  Search,
  ChevronDown,
  ArrowLeft,
  Loader2,
  Check,
  Trash2,
  Scan,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ChipGrid from "./ChipGrid";
import { toast } from "sonner";
import ReferredByInput from "@/src/components/ReferredByInput";

const RadiologyNewExam = ({ onBack, initialPatientId }: { onBack: () => void; initialPatientId?: string }) => {
  const { settings } = useGlobalSettings();
  const queryClient = useQueryClient();
  const [selectedExams, setSelectedExams] = useState<Set<string>>(new Set());
  const [patientId, setPatientId] = useState(initialPatientId || "");
  const [patientQuery, setPatientQuery] = useState("");
  const [folderNo, setFolderNo] = useState("");
  const [referredBy, setReferredBy] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  const [customSaved, setCustomSaved] = useState<{ name: string; price: number }[]>([]);
  const [customInputRows, setCustomInputRows] = useState<{ id: string; name: string; price: string }[]>([
    { id: "row-0", name: "", price: "" },
  ]);

  const { data: patients } = useQuery({
    queryKey: ["patients"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, first_name, last_name, patient_id")
        .eq("status", "active")
        .order("last_name", { ascending: true });
      if (error) throw error;
      return toCamel(data);
    },
  });

  const { data: dbCategories } = useQuery({
    queryKey: ["radiology-categories-with-exams"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("radiology_categories")
        .select("*, radiology_exams(id, name, price)")
        .order("name");
      if (error) throw error;
      return toCamel(data);
    },
  });

  const displayCategories = useMemo(() => {
    if (dbCategories && dbCategories.length > 0) {
      return dbCategories.map((c: any) => {
        const exams = new Map<string, number>();
        for (const e of c.radiologyExams || []) {
          if (e?.name) exams.set(e.name, Number(e.price ?? 0));
        }
        return {
          id: c.id,
          name: c.name,
          icon: "Scan",
          exams: [...exams.entries()],
        };
      });
    }
    return [];
  }, [dbCategories]);

  useEffect(() => {
    if (displayCategories.length > 0 && expandedCategories.size === 0) {
      setExpandedCategories(new Set(displayCategories.map((c) => c.id)));
    }
  }, [displayCategories, expandedCategories]);

  useEffect(() => {
    if (initialPatientId && Array.isArray(patients)) {
      const match = patients.find((p: any) => p.id === initialPatientId);
      if (match) {
        setPatientId(initialPatientId);
        setPatientQuery(`${match.firstName} ${match.lastName}`);
        setFolderNo(match.patientId);
      }
    }
  }, [initialPatientId, patients]);

  const toggleExam = useCallback((examName: string) => {
    setSelectedExams((prev) => {
      const next = new Set(prev);
      if (next.has(examName)) next.delete(examName);
      else next.add(examName);
      return next;
    });
  }, []);

  const selectPatient = useCallback(
    (id: string) => {
      setPatientId(id);
      const p = Array.isArray(patients)
        ? patients.find((p: any) => p.id === id)
        : null;
      if (p) {
        setPatientQuery(`${p.firstName} ${p.lastName}`);
        setFolderNo(p.patientId);
      }
    },
    [patients]
  );

  const allSelectedExamNames = useMemo(() => {
    const names = Array.from(selectedExams);
    for (const item of customSaved) {
      if (item.name.trim()) names.push(item.name.trim());
    }
    return [...new Set(names)];
  }, [selectedExams, customSaved]);

  const toggleCategory = (id: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSaveCustom = (rowIndex: number) => {
    const row = customInputRows[rowIndex];
    if (!row || !row.name.trim()) return;
    const price = parseFloat(row.price) || 0;
    setCustomSaved((prev) => {
      const exists = prev.some((item) => item.name === row.name.trim());
      if (exists) return prev;
      return [...prev, { name: row.name.trim(), price }];
    });
    setCustomInputRows((prev) => {
      const next = prev.filter((_, i) => i !== rowIndex);
      if (next.length === 0) {
        return [{ id: `row-${Date.now()}`, name: "", price: "" }];
      }
      return next;
    });
  };

  const handleDeleteCustom = (idx: number) => {
    setCustomSaved((prev) => prev.filter((_, i) => i !== idx));
  };

  const generateBatchId = () => {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 8);
    return `BATCH-${timestamp}-${random}`.toUpperCase();
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      const { data: allExams } = await supabase
        .from("radiology_exams")
        .select("id, name");
      const existingMap = new Map<string, string>();
      if (allExams) {
        for (const t of allExams) existingMap.set(t.name, t.id);
      }

      const customPriceMap = new Map<string, number>();
      for (const item of customSaved) {
        customPriceMap.set(item.name, item.price);
      }

      const examIdMap = new Map<string, string>();

      for (const name of allSelectedExamNames) {
        if (existingMap.has(name)) {
          examIdMap.set(name, existingMap.get(name)!);
          continue;
        }
        const price = customPriceMap.get(name) ?? 0;
        const { data: catData } = await supabase
          .from("radiology_categories")
          .select("id")
          .limit(1);
        const fallbackCatId = catData?.[0]?.id;
        if (fallbackCatId) {
          await supabase
            .from("radiology_exams")
            .insert({
              name,
              category_id: fallbackCatId,
              price,
              status: "active",
            });
          const { data: newExam } = await supabase
            .from("radiology_exams")
            .select("id")
            .eq("name", name)
            .single();
          if (newExam) examIdMap.set(name, newExam.id);
        }
      }

      const batchId = generateBatchId();

      const validRequests = allSelectedExamNames
        .filter((name) => examIdMap.has(name))
        .map((name) => ({
          patient_id: patientId,
          exam_id: examIdMap.get(name),
          folder_no: folderNo || null,
          batch_id: batchId,
          status: "Requested" as const,
          payment_status: "Unpaid",
          referred_by: referredBy.trim() ? referredBy.trim() : null,
        }));

      if (validRequests.length === 0) {
        throw new Error("No examinations could be registered.");
      }

      const { data: createdRequests, error: reqError } = await supabase
        .from("radiology_requests")
        .insert(validRequests)
        .select();
      if (reqError) throw reqError;
      const createdIds = createdRequests.map((r: any) => r.id);

      // Auto-create invoice for the radiology requests (with retry on collision)
      const examIds = allSelectedExamNames
        .filter((name) => examIdMap.has(name))
        .map((name) => examIdMap.get(name))
        .filter(Boolean);
      const { data: examPrices } = await supabase
        .from("radiology_exams")
        .select("id, name, price, category:radiology_categories(name)")
        .in("id", examIds);

      const priceMap = new Map<string, { name: string; price: number; category?: string | null }>();
      if (examPrices) {
        for (const e of examPrices) {
          priceMap.set(e.id, { name: e.name, price: Number(e.price ?? 0), category: e.category?.name });
        }
      }

      let invoiceData: any = null;
      let invoiceError: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const invoiceNumber = await generateInvoiceNumber(supabase);
        const subtotal = createdRequests.reduce((sum: number, req: any) => {
          const info = priceMap.get(req.exam_id);
          return sum + (info?.price ?? 0);
        }, 0);
        const totalAmount = computeTotalWithVat(subtotal, settings.vatPercentage, settings.vatEnabled);

        const { data: invData, error: invError } = await supabase
          .from("invoices")
          .insert({
            invoice_number: invoiceNumber,
            patient_id: patientId,
            total_amount: totalAmount,
            amount_paid: 0,
            balance: totalAmount,
            status: "Unpaid",
            source_type: "Radiology",
          })
          .select("id")
          .maybeSingle();

        if (invData) {
          invoiceData = invData;
          break;
        }

        invoiceError = invError;
        // If unique violation, retry with new number
        if ((invError as any)?.code === "23505") continue;

        break;
      }

      if (!invoiceData) {
        // Cleanup: remove orphaned radiology requests
        await supabase.from("radiology_requests").delete().in("id", createdIds);
        throw invoiceError || new Error("Failed to create invoice");
      }

      const invoiceId = invoiceData.id;

      const itemsPayload = createdRequests.map((req: any) => {
        const info = priceMap.get(req.exam_id);
        return {
          invoice_id: invoiceId,
          description: info?.name ?? "Radiology Exam",
          category: info?.category ?? null,
          quantity: 1,
          unit_price: info?.price ?? 0,
          total: info?.price ?? 0,
        };
      });

      const { error: itemsError } = await supabase.from("invoice_items").insert(itemsPayload);
      if (itemsError) throw itemsError;

      const { error: linkError } = await supabase
        .from("radiology_requests")
        .update({ invoice_id: invoiceId })
        .in("id", createdIds);
      if (linkError) throw linkError;
    },
    onSuccess: () => {
      toast.success("Radiology request created successfully");
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-requests"] });
      queryClient.invalidateQueries({ queryKey: ["radiologyExams"] });
      queryClient.invalidateQueries({ queryKey: ["radiology-categories-with-exams"] });
      onBack();
    },
    onError: (err) => {
      toast.error("Failed to save: " + err.message);
    },
  });

  const canSubmit = patientId && allSelectedExamNames.length > 0;

  const matchedPatients = useMemo(() => {
    if (!patientQuery || patientId) return [];
    return (Array.isArray(patients) ? patients : []).filter(
      (p: any) =>
        `${p.firstName} ${p.lastName} ${p.patientId}`
          .toLowerCase()
          .includes(patientQuery.toLowerCase())
    ).slice(0, 8);
  }, [patients, patientQuery, patientId]);

  return (
    <div className="flex flex-col min-h-full">
      <div className="flex-1 space-y-6 pb-32">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="text-slate-400 hover:text-slate-700 -ml-2"
              onClick={onBack}
            >
              <ArrowLeft className="w-4 h-4 mr-1" />
              Back
            </Button>
            <div className="h-5 w-px bg-slate-200" />
            <div className="p-1.5 rounded-lg bg-indigo-50">
              <Scan className="w-4 h-4 text-indigo-500" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900">
                New Examination
              </h1>
              <p className="text-[10px] text-slate-500">
                Select imaging exams to order for the patient
              </p>
            </div>
          </div>
        </div>

        {/* Patient Sync - Search by Folder No */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex items-end gap-4 flex-wrap">
            <div className="flex-1 min-w-[200px]">
              <Label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Patient Folder No.
              </Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <Input
                  value={patientQuery}
                  onChange={(e) => {
                    setPatientQuery(e.target.value);
                    setPatientId("");
                    setFolderNo("");
                  }}
                  placeholder="Search patient by name, Folder No, or ID..."
                  className="pl-9 h-9 text-sm"
                />
                {patientQuery && !patientId && matchedPatients.length > 0 && (
                  <div className="absolute top-full mt-1 left-0 right-0 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto">
                    {matchedPatients.map((p: any) => (
                      <button
                        key={p.id}
                        type="button"
                        className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 flex items-center justify-between"
                        onClick={() => selectPatient(p.id)}
                      >
                        <span className="font-medium text-slate-800">
                          {p.firstName} {p.lastName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {p.patientId}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {patientId && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] text-emerald-600 font-medium">
                    {patientQuery}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {folderNo}
                  </span>
                </div>
              )}
              {!patientId && <div className="h-[18px]" />}
            </div>

            <div className="min-w-[220px] flex-1">
              <Label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Referred By
              </Label>
              <ReferredByInput
                value={referredBy}
                onChange={setReferredBy}
                placeholder="Optional — search or add referrer (e.g. Dr. Smith)"
                className="h-9 text-sm"
              />
              <div className="h-[18px]" />
            </div>
          </div>
        </div>

        {/* Searchable Chip-Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {displayCategories.length === 0 ? (
            <div className="col-span-full text-center py-16 text-slate-400">
              <Scan className="w-10 h-10 mx-auto mb-2 text-slate-200" />
              <p className="text-sm">No categories found. Add categories in Radiology Settings first.</p>
            </div>
          ) : displayCategories.map((category) => {
            const isExpanded = expandedCategories.has(category.id);
            const catSelectedCount =
              category.exams.filter(([name]: [string, number]) => selectedExams.has(name)).length;

            return (
              <div
                key={category.id}
                className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleCategory(category.id)}
                  className="w-full flex items-center justify-between px-4 py-2.5 bg-slate-50/80 border-b border-slate-100"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      {category.name}
                    </span>
                    {catSelectedCount > 0 && (
                      <span className="text-[10px] font-bold text-[#005EB8] bg-[#005EB8]/10 px-1.5 py-0.5 rounded">
                        {catSelectedCount}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                      isExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: "easeInOut" }}
                      className="overflow-hidden"
                    >
                      <div className="p-3 space-y-1.5">
                        {category.exams.map(([exam, price]: [string, number]) => (
                          <ChipGrid
                            key={exam}
                            label={exam}
                            sublabel={`₦${price.toFixed(2)}`}
                            selected={selectedExams.has(exam)}
                            onToggle={() => toggleExam(exam)}
                          />
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>

        {/* Custom Exams - Unified Input */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/80">
            <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
              Custom Exams
            </span>
          </div>
          <div className="p-4">
            {/* Saved custom exam chips */}
            {customSaved.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {customSaved.map((item, idx) => (
                  <div
                    key={`saved-${item.name}-${idx}`}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#005EB8]/10 text-[#005EB8] text-[12px] font-medium"
                  >
                    <span>{item.name}</span>
                    <span className="text-slate-300">—</span>
                    <span>₦{item.price.toFixed(2)}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustom(idx)}
                      className="text-slate-400 hover:text-red-500 transition-colors ml-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Input rows */}
            <div className="space-y-2">
              {customInputRows.map((row, idx) => (
                <div key={row.id} className="flex gap-2 items-center">
                  <Input
                    value={row.name}
                    onChange={(e) =>
                      setCustomInputRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSaveCustom(idx);
                    }}
                    placeholder="Enter custom exam name..."
                    className="h-9 text-xs border-dashed border-slate-300 flex-1"
                  />
                  <Input
                    type="number"
                    value={row.price}
                    onChange={(e) =>
                      setCustomInputRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, price: e.target.value } : r))
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSaveCustom(idx);
                    }}
                    placeholder="Price"
                    className="h-9 text-xs w-24 border-dashed border-slate-300"
                    step="0.01"
                    min="0"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveCustom(idx)}
                    disabled={!row.name.trim()}
                    className="h-9 w-9 rounded-lg flex items-center justify-center bg-emerald-50 text-emerald-600 hover:bg-emerald-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Add new line button */}
            <button
              type="button"
              onClick={() =>
                setCustomInputRows((prev) => [
                  ...prev,
                  { id: `row-${Date.now()}`, name: "", price: "" },
                ])
              }
              className="mt-2 w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed border-slate-300 text-[11px] text-slate-500 hover:border-[#005EB8] hover:text-[#005EB8] hover:bg-[#005EB8]/5 transition-all"
            >
              <Plus className="w-3 h-3" />
              Add new line
            </button>
          </div>
        </div>
      </div>

      {/* Fixed Footer */}
      <motion.div
        layout
        className="fixed bottom-0 left-0 md:left-64 right-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 shadow-[0_-2px_12px_rgba(0,0,0,0.06)] px-6"
      >
        {submitMutation.isPending && (
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 2, ease: "easeInOut" }}
            className="h-0.5 bg-[#005EB8] origin-left"
            style={{ transformOrigin: "left" }}
          />
        )}
        <div className="flex items-center justify-between py-3">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">
                {allSelectedExamNames.length}
              </span>
              <span className="text-xs text-slate-500">
                Exam{allSelectedExamNames.length !== 1 ? "s" : ""} Selected
              </span>
            </div>
          </div>

          <motion.button
            type="button"
            onClick={() => submitMutation.mutate()}
            disabled={!canSubmit || submitMutation.isPending}
            whileTap={canSubmit ? { scale: 0.95 } : {}}
            className={`relative h-10 px-6 rounded-lg text-xs font-bold tracking-wide uppercase transition-all ${
              canSubmit && !submitMutation.isPending
                ? "bg-[#005EB8] text-white shadow-sm hover:bg-[#004d9a]"
                : "bg-slate-200 text-slate-400 cursor-not-allowed"
            }`}
          >
            {submitMutation.isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Transmitting...
              </span>
            ) : (
              "Create Request"
            )}
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
};

export default RadiologyNewExam;
