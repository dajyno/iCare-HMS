import { useState, useMemo, useCallback } from "react";
import { motion } from "motion/react";
import { Pill, Calendar, User, Hash, CheckCircle2, Loader2, FileText, AlertCircle, Clock } from "lucide-react";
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

const PrescriptionDetail = ({
  prescription,
  onClose,
}: {
  prescription: PharmacyPrescription;
  onClose: () => void;
}) => {
  const [dispensedMap, setDispensedMap] = useState<Record<number, number>>({});
  const dispense = useDispense();
  const [dispenseError, setDispenseError] = useState<string | null>(null);
  const [dispensed, setDispensed] = useState(false);

  const isPaid = prescription.orderStatus === "Paid";
  const isUnpaid = prescription.orderStatus === "Unpaid";
  const isCompleted = prescription.orderStatus === "All Completed";
  const canDispense = isPaid && !dispensed;

  const initials =
    prescription.patientName
      .split(" ")
      .map((n) => n[0])
      .join("")
      .slice(0, 2) || "RX";

  const activePrescription = useMemo(() => ({
    ...prescription,
    items: prescription.items.map((item, i) => ({
      ...item,
      qtyDispensed: dispensedMap[i] ?? 0,
    })),
  }), [prescription, dispensedMap]);

  const anyDispensed = (Object.values(dispensedMap) as number[]).some((v) => v > 0);

  const toggleItem = useCallback((index: number) => {
    setDispensedMap((prev: any) => {
      const already = prev[index] ?? 0;
      if (already > 0) {
        const next = { ...prev };
        delete next[index];
        return next;
      }
      return { ...prev, [index]: prescription.items[index]?.qtyPrescribed ?? 1 };
    });
  }, [prescription]);

  const handleDispense = async () => {
    setDispenseError(null);
    if (!anyDispensed) {
      setDispenseError("Check at least one medication to dispense.");
      return;
    }
    try {
      await dispense.mutateAsync(activePrescription);
      setDispensed(true);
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
      badge={<PrescriptionBadge status={prescription.orderStatus} />}
    />
  );

  if (dispensed) {
    return (
      <>
        {header}
        <DetailDialogBody className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-600">
            <CheckCircle2 className="h-4 w-4" />
            <span>Dispensed successfully</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            Stock has been deducted and prescription marked as completed.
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
            <div className="flex items-center gap-2 text-sm text-emerald-600">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span className="text-xs font-semibold">
                Dispensed: {format(new Date(), "MMM dd, yyyy")}
              </span>
            </div>
          )}
        </div>

        <div>
          <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Medications
          </h3>
          <div className="space-y-2">
            {activePrescription.items.map((item, i) => {
              const selected = item.qtyDispensed > 0;
              return (
                <motion.div
                  key={i}
                  layout
                  className={`rounded-xl border p-3.5 transition-all ${
                    selected
                      ? "border-emerald-200/60 bg-emerald-50/40"
                      : "border-slate-200/60 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      onClick={() => toggleItem(i)}
                      className="mt-0.5 shrink-0"
                      disabled={!canDispense}
                      aria-label={`${selected ? "Unselect" : "Select"} ${item.itemName}`}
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
                          !canDispense ? "cursor-not-allowed opacity-40" : ""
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
                              selected ? "text-emerald-500" : "text-sky-500"
                            }`}
                          />
                          <span
                            className={`break-words text-sm font-semibold ${
                              selected ? "text-emerald-800" : "text-slate-900"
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
                          <span className="font-medium text-slate-600">Qty:</span>{" "}
                          {item.qtyPrescribed}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <span className="font-mono tabular-nums text-slate-500">
                          Unit: ₦{item.unitPrice.toFixed(2)}
                        </span>
                        {selected && (
                          <span className="font-mono font-semibold tabular-nums text-emerald-600">
                            Sub: ₦{(item.qtyDispensed * item.unitPrice).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>

        {anyDispensed && canDispense && (
          <div className="space-y-2 rounded-xl border border-slate-200/60 bg-slate-50/50 p-4">
            <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold">
              <span className="text-slate-900">Total</span>
              <span className="font-mono tabular-nums text-sky-700">
                ₦
                {activePrescription.items
                  .reduce((s, i) => s + i.qtyDispensed * i.unitPrice, 0)
                  .toFixed(2)}
              </span>
            </div>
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
        {!canDispense && !isUnpaid && !isCompleted && (
          <div className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-500">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>Payment must be completed before dispensing.</span>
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
            disabled={dispense.isPending}
            onClick={handleDispense}
          >
            {dispense.isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Dispensing...
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" /> Dispense & Log
              </span>
            )}
          </Button>
        )}
      </DetailDialogFooter>
    </>
  );
};

export default PrescriptionDetail;
