import { useState, useMemo, useCallback, useEffect } from "react";
import { motion } from "motion/react";
import {
  Pill,
  Calendar,
  User,
  Hash,
  CheckCircle2,
  Loader2,
  FileText,
  AlertCircle,
  Clock,
  Minus,
  Plus,
  BedDouble,
} from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import {
  DetailDialogBody,
  DetailDialogFooter,
  DetailDialogHeader,
} from "@/components/ui/detail-dialog";
import PrescriptionBadge from "./PrescriptionBadge";
import { useDispense } from "../hooks";
import type { PharmacyPrescription } from "../types";

interface DispenseResult {
  status: string;
  remaining: boolean;
}

const QuantityInput = ({
  value,
  max,
  ariaLabel,
  onChange,
}: {
  value: number;
  max: number;
  ariaLabel: string;
  onChange: (quantity: number) => void;
}) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string) => {
    if (raw === "") {
      setDraft(String(value));
      return;
    }
    const parsed = parseInt(raw, 10);
    const clamped = Math.min(Math.max(parsed || 1, 1), max);
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      value={draft}
      onChange={(event) => {
        const raw = event.target.value.replace(/[^\d]/g, "");
        if (raw === "") {
          setDraft("");
          return;
        }
        const parsed = parseInt(raw, 10);
        if (parsed === 0) {
          setDraft("0");
          return;
        }
        const clamped = Math.min(parsed, max);
        setDraft(String(clamped));
        if (clamped !== value) onChange(clamped);
      }}
      onBlur={(event) => commit(event.target.value.replace(/[^\d]/g, ""))}
      className="h-7 w-12 rounded-md border border-slate-200 bg-white text-center font-mono text-xs tabular-nums text-slate-800 focus:border-sky-400 focus:outline-none"
    />
  );
};

const PrescriptionDetail = ({
  prescription,
  onClose,
}: {
  prescription: PharmacyPrescription;
  onClose: () => void;
}) => {
  const dispense = useDispense();
  const [selectedByKey, setSelectedByKey] = useState<Record<string, number>>({});
  const [dispenseError, setDispenseError] = useState<string | null>(null);
  const [result, setResult] = useState<DispenseResult | null>(null);

  const isInpatient = !!prescription.admissionId;
  const isPaid = prescription.orderStatus === "Paid";
  const isPartiallyCompleted = prescription.orderStatus === "Partially Completed";
  const isUnpaid = prescription.orderStatus === "Unpaid";
  const isCompleted = prescription.orderStatus === "All Completed";
  // Inpatient orders are dispensed dose-by-dose from the MAR; dispensing here
  // would bypass the admission workflow and double-count inventory.
  const canDispense = !isInpatient && (isPaid || isPartiallyCompleted) && !result;

  const alreadyRecorded = prescription.items.some((item) => item.qtyDispensed > 0);

  useEffect(() => {
    setSelectedByKey({});
    setDispenseError(null);
    setResult(null);
  }, [prescription.id]);

  const initials =
    prescription.patientName
      .split(" ")
      .map((n) => n[0])
      .join("")
      .slice(0, 2) || "RX";

  const itemKey = useCallback(
    (index: number, id?: string) => id ?? `idx-${index}`,
    []
  );

  const activePrescription = useMemo<PharmacyPrescription>(
    () => ({
      ...prescription,
      items: prescription.items.map((item, i) => ({
        ...item,
        // For the dispense action, qtyDispensed represents the amount being
        // dispensed in THIS event, not the cumulative lifetime amount.
        qtyDispensed: selectedByKey[itemKey(i, item.id)] ?? 0,
      })),
    }),
    [prescription, selectedByKey, itemKey]
  );

  const selectedItems = activePrescription.items.filter((i) => i.qtyDispensed > 0);
  const anySelected = selectedItems.length > 0;
  const selectedTotal = selectedItems.reduce(
    (sum, item) => sum + item.qtyDispensed * item.unitPrice,
    0
  );

  const setItemQuantity = useCallback(
    (index: number, itemId: string | undefined, quantity: number) => {
      const key = itemKey(index, itemId);
      const item = prescription.items[index];
      if (!item) return;
      const max = item.qtyRemaining ?? Math.max(item.qtyPrescribed - item.qtyDispensed, 0);
      setDispenseError(null);
      setSelectedByKey((prev) => {
        const next = { ...prev };
        if (quantity <= 0 || max <= 0) {
          delete next[key];
        } else {
          next[key] = Math.min(Math.floor(quantity), max);
        }
        return next;
      });
    },
    [prescription, itemKey]
  );

  const toggleItem = useCallback(
    (index: number, itemId: string | undefined) => {
      const key = itemKey(index, itemId);
      const item = prescription.items[index];
      if (!item) return;
      const max = item.qtyRemaining ?? Math.max(item.qtyPrescribed - item.qtyDispensed, 0);
      if (max <= 0) return;
      setDispenseError(null);
      setSelectedByKey((prev) => {
        const next = { ...prev };
        if ((next[key] ?? 0) > 0) {
          delete next[key];
        } else {
          next[key] = max;
        }
        return next;
      });
    },
    [prescription, itemKey]
  );

  const handleDispense = async () => {
    setDispenseError(null);
    if (!anySelected) {
      setDispenseError("Select at least one medication to dispense.");
      return;
    }
    try {
      const response = await dispense.mutateAsync(activePrescription);
      setResult({
        status: response.status,
        remaining: response.status === "PartiallyDispensed",
      });
    } catch (err: any) {
      const msg = err?.message || err?.toString() || "Dispense failed";
      setDispenseError(msg);
      console.error("Dispense error:", err);
    }
  };

  const header = (
    <DetailDialogHeader
      leading={
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sm font-bold text-sky-700">
          {initials}
        </div>
      }
      title={prescription.patientName}
      subtitle={
        <span className="font-mono text-[11px] text-slate-500">
          {prescription.patientCode}
        </span>
      }
      badge={
        <div className="flex flex-wrap items-center gap-2">
          {isInpatient && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-700">
              <BedDouble className="h-3 w-3" />
              Inpatient
            </span>
          )}
          <PrescriptionBadge
            status={
              result
                ? result.remaining
                  ? "Partially Completed"
                  : "All Completed"
                : prescription.orderStatus
            }
          />
        </div>
      }
    />
  );

  if (result) {
    return (
      <>
        {header}
        <DetailDialogBody className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-600">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {result.remaining
                ? "Selected items dispensed"
                : "Prescription dispensed successfully"}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            {result.remaining
              ? "Stock has been deducted and this event was recorded in the Dispensing Log. The remaining items are still available to dispense from this prescription later."
              : "Stock has been deducted, this event was recorded in the Dispensing Log, and the prescription is now fully completed."}
          </p>
        </DetailDialogBody>
        <DetailDialogFooter>
          <Button
            className="h-10 w-full bg-slate-900 font-semibold text-white hover:bg-slate-800 sm:w-auto"
            onClick={onClose}
          >
            Back to Queue
          </Button>
        </DetailDialogFooter>
      </>
    );
  }

  return (
    <>
      {header}

      <DetailDialogBody className="space-y-5">
        {isInpatient && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
            <BedDouble className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Inpatient medication — doses are administered and dispensed from the
              Inpatient MAR and billed on the discharge invoice. This order is
              read-only here so stock and the dispensing log stay in sync.
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
            <Hash className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="break-all font-mono text-xs">
              {prescription.id.slice(0, 8).toUpperCase()}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
            <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="break-words text-xs">
              {prescription.prescribedBy.startsWith("Doctor")
                ? "Attending Physician"
                : prescription.prescribedBy}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="text-xs">
              Rx: {format(new Date(prescription.prescriptionDate), "MMM dd, yyyy h:mm a")}
            </span>
          </div>
          {prescription.invoiceNumber && (
            <div className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="break-all font-mono text-xs">{prescription.invoiceNumber}</span>
            </div>
          )}
          {isCompleted && (
            <div className="flex items-start gap-2 text-sm text-emerald-600 sm:col-span-2">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="text-xs font-semibold">
                {alreadyRecorded
                  ? "All items have been dispensed and recorded."
                  : "Completed before dispensing history was recorded."}
              </span>
            </div>
          )}
          {isPartiallyCompleted && (
            <div className="flex items-start gap-2 text-sm text-amber-600 sm:col-span-2">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="text-xs font-semibold">
                Partially dispensed — the remaining quantities can be dispensed now or later.
              </span>
            </div>
          )}
        </div>

        <div>
          <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Medications
          </h3>
          <div className="space-y-2">
            {prescription.items.map((item, i) => {
              const remaining =
                item.qtyRemaining ?? Math.max(item.qtyPrescribed - item.qtyDispensed, 0);
              // Inpatient items are per-dose orders tracked in the MAR; they are
              // never selected or dispensed from this dialog.
              const exhausted = !isInpatient && remaining <= 0;
              const selectedQty = selectedByKey[itemKey(i, item.id)] ?? 0;
              const selected = selectedQty > 0;
              const selectable = canDispense && !exhausted;
              return (
                <motion.div
                  key={itemKey(i, item.id)}
                  layout
                  className={`rounded-xl border p-3.5 transition-all ${
                    selected
                      ? "border-emerald-200/60 bg-emerald-50/40"
                      : exhausted
                        ? "border-slate-200/60 bg-slate-50/70"
                        : "border-slate-200/60 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleItem(i, item.id)}
                      className="mt-0.5 shrink-0"
                      disabled={!selectable}
                      aria-label={`${selected ? "Unselect" : "Select"} ${item.itemName}`}
                      aria-pressed={selected}
                    >
                      <motion.div
                        layout
                        animate={
                          selected
                            ? { backgroundColor: "rgb(16 185 129)", borderColor: "rgb(16 185 129)" }
                            : { backgroundColor: "rgb(255 255 255)", borderColor: "rgb(203 213 225)" }
                        }
                        transition={{ type: "spring", mass: 0.5, damping: 12 }}
                        className={`flex h-5 w-5 items-center justify-center rounded-md border-2 ${
                          !selectable ? "cursor-not-allowed opacity-40" : ""
                        }`}
                      >
                        {selected && (
                          <motion.svg
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.2 }}
                            viewBox="0 0 24 24"
                            className="h-3 w-3 text-white"
                          >
                            <motion.path
                              fill="none"
                              stroke="currentColor"
                              strokeWidth={3}
                              d="M5 13l4 4L19 7"
                              initial={{ pathLength: 0 }}
                              animate={{ pathLength: 1 }}
                              transition={{ duration: 0.25, delay: 0.1 }}
                            />
                          </motion.svg>
                        )}
                      </motion.div>
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <Pill
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                              selected
                                ? "text-emerald-500"
                                : exhausted
                                  ? "text-slate-400"
                                  : "text-sky-500"
                            }`}
                          />
                          <span
                            className={`break-words text-sm font-semibold ${
                              selected
                                ? "text-emerald-800"
                                : exhausted
                                  ? "text-slate-500"
                                  : "text-slate-900"
                            }`}
                          >
                            {item.itemName}
                          </span>
                          {item.strength && (
                            <span className="text-[11px] font-mono text-slate-400">
                              {item.strength}
                            </span>
                          )}
                        </div>
                        <span className="whitespace-nowrap text-[11px] font-mono tabular-nums text-slate-400">
                          SKU: {item.sku}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span>
                          <span className="font-medium text-slate-600">Dosage:</span> {item.dosage}
                        </span>
                        <span>
                          <span className="font-medium text-slate-600">Freq:</span> {item.frequency}
                        </span>
                        <span>
                          <span className="font-medium text-slate-600">Duration:</span>{" "}
                          {item.duration}
                        </span>
                        <span>
                          <span className="font-medium text-slate-600">Route:</span> {item.route}
                        </span>
                        <span>
                          <span className="font-medium text-slate-600">
                            {isInpatient ? "Dose qty:" : "Qty:"}
                          </span>{" "}
                          {item.qtyPrescribed}
                          {item.unitOfMeasurement ? ` ${item.unitOfMeasurement}` : ""}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <span className="font-mono tabular-nums text-slate-500">
                          Unit: ₦{item.unitPrice.toFixed(2)}
                        </span>
                        {isInpatient ? (
                          <span className="font-mono tabular-nums text-emerald-600">
                            Doses dispensed: {item.qtyDispensed}
                          </span>
                        ) : (
                          <>
                            {item.qtyDispensed > 0 && (
                              <span className="font-mono tabular-nums text-emerald-600">
                                Already dispensed: {item.qtyDispensed}
                              </span>
                            )}
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                exhausted ? "text-slate-400" : "text-sky-700"
                              }`}
                            >
                              Remaining: {remaining}
                            </span>
                          </>
                        )}
                        {selected && (
                          <span className="font-mono font-semibold tabular-nums text-emerald-600">
                            Sub: ₦{(selectedQty * item.unitPrice).toFixed(2)}
                          </span>
                        )}
                      </div>

                      {selected && selectable && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-medium text-slate-600">
                            Dispense now:
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${item.itemName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                              disabled={selectedQty <= 1}
                              onClick={() => setItemQuantity(i, item.id, selectedQty - 1)}
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <QuantityInput
                              value={selectedQty}
                              max={remaining}
                              ariaLabel={`Quantity to dispense for ${item.itemName}`}
                              onChange={(quantity) => setItemQuantity(i, item.id, quantity)}
                            />
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${item.itemName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                              disabled={selectedQty >= remaining}
                              onClick={() => setItemQuantity(i, item.id, selectedQty + 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                          <span className="text-[11px] text-slate-400">of {remaining} remaining</span>
                        </div>
                      )}
                      {exhausted && canDispense && (
                        <p className="mt-1.5 text-[11px] font-medium text-slate-400">
                          Fully dispensed for this prescription.
                        </p>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>

        {anySelected && canDispense && (
          <div className="space-y-2 rounded-xl border border-slate-200/60 bg-slate-50/50 p-4">
            <div className="flex justify-between text-sm font-bold">
              <span className="text-slate-900">Total for this dispensing</span>
              <span className="font-mono tabular-nums text-sky-700">
                ₦{selectedTotal.toFixed(2)}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Quantity shown is what will be dispensed in this event. Any unselected or reduced
              quantities stay on the prescription as remaining.
            </p>
          </div>
        )}
      </DetailDialogBody>

      <DetailDialogFooter className="flex-col gap-3 sm:flex-col sm:items-stretch">
        {isUnpaid && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-600">
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Awaiting payment — prescription will be available to dispense once marked as Paid
              in Billing.
            </span>
          </div>
        )}
        {isInpatient ? (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <BedDouble className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Dispensing is handled through the Inpatient MAR for this admission.
            </span>
          </div>
        ) : (
          !canDispense &&
          !isUnpaid &&
          !isCompleted && (
            <div className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-500">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>Payment must be completed before dispensing.</span>
            </div>
          )
        )}
        {isCompleted && (
          <div className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {alreadyRecorded
                ? "This prescription has been fully dispensed."
                : "No dispensing record exists for this pre-log prescription."}
            </span>
          </div>
        )}
        {dispenseError && (
          <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{dispenseError}</span>
          </div>
        )}
        {canDispense && (
          <Button
            className="h-11 w-full bg-sky-600 text-sm font-bold text-white hover:bg-sky-700"
            disabled={dispense.isPending || !anySelected}
            onClick={handleDispense}
          >
            {dispense.isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Dispensing...
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" /> Dispense &amp; Log
              </span>
            )}
          </Button>
        )}
      </DetailDialogFooter>
    </>
  );
};

export default PrescriptionDetail;
