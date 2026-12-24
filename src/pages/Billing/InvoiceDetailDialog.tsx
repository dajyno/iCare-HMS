import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  CreditCard,
  Loader2,
  Printer,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Dialog } from "@/components/ui/dialog";
import {
  DetailDialogBody,
  DetailDialogContent,
  DetailDialogFooter,
  DetailDialogHeader,
  DetailSection,
} from "@/components/ui/detail-dialog";
import SearchableSelect from "@/components/ui/searchable-select";
import type { SearchableOption } from "@/components/ui/searchable-select";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { useBankAccounts } from "../Accounting/hooks";
import { useUpdateInvoiceStatus } from "./billingHooks";
import { STATUS_STYLES, SOURCE_STYLES, computeVatAmount } from "./billingTypes";
import type { InvoiceSummary } from "./billingTypes";

interface InvoiceDetailDialogProps {
  invoice: InvoiceSummary | null;
  open: boolean;
  onClose: () => void;
}

const PAYMENT_METHODS = ["Cash", "Card", "Bank Transfer", "Insurance Split"] as const;

const InvoiceDetailDialog = ({ invoice, open, onClose }: InvoiceDetailDialogProps) => {
  const { settings } = useGlobalSettings();
  const updateStatus = useUpdateInvoiceStatus();
  const { data: bankAccounts } = useBankAccounts();
  const [payAmountInput, setPayAmountInput] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "Card" | "Bank Transfer" | "Insurance Split">("Cash");
  const [bankAccountId, setBankAccountId] = useState<string | null>(null);

  useEffect(() => {
    if (invoice) {
      setPayAmountInput(invoice.balance > 0 ? String(invoice.balance) : "");
      setPaymentMethod((invoice.paymentMethod as typeof paymentMethod) || "Cash");
      setBankAccountId(null);
    }
  }, [invoice]);

  useEffect(() => {
    if (paymentMethod === "Cash") setBankAccountId(null);
  }, [paymentMethod]);

  const payAmount = (() => {
    const parsed = parseFloat(payAmountInput);
    return Number.isFinite(parsed) ? parsed : 0;
  })();
  const exceedsBalance = !!invoice && payAmount > invoice.balance;

  const handleProcessPayment = () => {
    if (!invoice || payAmount <= 0 || exceedsBalance) return;
    if (paymentMethod !== "Cash" && !bankAccountId) return;
    updateStatus.mutate(
      {
        id: invoice.id,
        amountPaid: payAmount,
        paymentMethod,
        bankAccountId,
      },
      { onSuccess: () => onClose() }
    );
  };

  const handleGeneratePrint = useCallback(() => {
    if (!invoice) return;
    const hospitalName = settings.hospitalName;
    const documentTitle = invoice.status === "Paid" ? "Payment Receipt" : "Invoice";
    const patientName = invoice.patient
      ? `${invoice.patient.firstName ?? ""} ${invoice.patient.lastName ?? ""}`.trim()
      : "—";
    const patientId = invoice.patient?.patientId ?? "—";
    const invDate = invoice.createdAt
      ? format(new Date(invoice.createdAt), "MMM dd, yyyy HH:mm")
      : "—";
    const paidDate = invoice.paidAt
      ? format(new Date(invoice.paidAt), "MMM dd, yyyy")
      : null;
    const itemsHtml = (invoice.items ?? [])
      .map(
        (item) => `
        <tr>
          <td class="cell">${item.description}</td>
          <td class="cell right">${item.quantity}</td>
          <td class="cell right">₦${item.unitPrice.toFixed(2)}</td>
          <td class="cell right">₦${item.total.toFixed(2)}</td>
        </tr>`
      )
      .join("");

    const subtotal = invoice.items?.reduce((s, i) => s + i.total, 0) ?? 0;
    const vatAmount = computeVatAmount(subtotal, settings.vatPercentage, settings.vatEnabled);
    const grandTotal = subtotal + vatAmount;

    const vatRow = settings.vatEnabled && settings.vatPercentage > 0
      ? `<tr class="total-row"><td colspan="3">VAT (${settings.vatPercentage}%)</td><td class="right">₦${vatAmount.toFixed(2)}</td></tr>`
      : "";

    const paymentTerms = settings.invoicePaymentTerms
      ? `<div style="margin-top:16px; font-size:11px; color:#64748b;"><strong style="color:#1e293b;">Payment Terms:</strong><br/>${settings.invoicePaymentTerms}</div>`
      : "";

    const conditions = settings.invoiceConditions
      ? `<div style="margin-top:8px; font-size:11px; color:#64748b;"><strong style="color:#1e293b;">Conditions & Footnotes:</strong><br/>${settings.invoiceConditions}</div>`
      : "";

    const printWindow = window.open("", "_blank");
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>${documentTitle} - ${hospitalName}</title>
        <style>
          body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 40px; color: #1e293b; }
          .hospital-name { text-align: center; font-size: 22px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
          .title { text-align: center; font-size: 16px; font-weight: 600; color: #005EB8; margin-bottom: 6px; }
          .divider { border: none; border-top: 2px solid #e2e8f0; margin: 16px 0; }
          .meta-row { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
          .meta-label { color: #64748b; }
          .meta-value { font-weight: 600; }
          table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
          th { text-align: left; font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; padding: 6px 4px; border-bottom: 1px solid #e2e8f0; }
          th.right { text-align: right; }
          .cell { padding: 8px 4px; border-bottom: 1px solid #f1f5f9; }
          .cell.right { text-align: right; font-family: 'Courier New', monospace; }
          .total-row td { padding: 10px 4px; font-weight: 700; border-top: 2px solid #e2e8f0; }
          .total-row td.right { font-size: 16px; font-family: 'Courier New', monospace; }
          .paid-badge { display: inline-block; background: #dcfce7; color: #166534; padding: 2px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; }
          .footer { margin-top: 32px; text-align: center; font-size: 11px; color: #94a3b8; }
          @media print { body { padding: 20px; } }
        </style>
      </head>
      <body>
        <div class="hospital-name">${hospitalName}</div>
        <div class="title">${documentTitle}</div>
        <hr class="divider" />
        <div class="meta-row"><span class="meta-label">Invoice:</span><span class="meta-value">${invoice.invoiceNumber}</span></div>
        <div class="meta-row"><span class="meta-label">Patient:</span><span class="meta-value">${patientName}</span></div>
        <div class="meta-row"><span class="meta-label">Patient ID:</span><span class="meta-value">${patientId}</span></div>
        <div class="meta-row"><span class="meta-label">Date:</span><span class="meta-value">${invDate}</span></div>
        <div class="meta-row"><span class="meta-label">Source:</span><span class="meta-value">${invoice.sourceType}</span></div>
        <div class="meta-row"><span class="meta-label">Status:</span><span class="meta-value"><span class="paid-badge">${invoice.status}</span></span></div>
        ${paidDate ? `<div class="meta-row"><span class="meta-label">Paid On:</span><span class="meta-value">${paidDate}</span></div>` : ""}
        ${invoice.paymentMethod ? `<div class="meta-row"><span class="meta-label">Payment Method:</span><span class="meta-value">${invoice.paymentMethod}</span></div>` : ""}
        <hr class="divider" />
        <table>
          <thead>
            <tr><th>Item</th><th class="right">Qty</th><th class="right">Unit Price</th><th class="right">Total</th></tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
          <tfoot>
            <tr class="total-row"><td colspan="3">Subtotal</td><td class="right">₦${subtotal.toFixed(2)}</td></tr>
            ${vatRow}
            <tr class="total-row"><td colspan="3">Total</td><td class="right">₦${grandTotal.toFixed(2)}</td></tr>
            <tr class="total-row"><td colspan="3">Amount Paid</td><td class="right">₦${invoice.amountPaid.toFixed(2)}</td></tr>
            <tr class="total-row"><td colspan="3">Balance</td><td class="right">₦${invoice.balance.toFixed(2)}</td></tr>
          </tfoot>
        </table>
        <hr class="divider" />
        <div style="text-align:center; font-size:14px; font-weight:700; margin-top:4px;">
          Total Paid: ₦${invoice.amountPaid.toFixed(2)}
        </div>
        ${paymentTerms}
        ${conditions}
        <div class="footer">This is a system-generated ${documentTitle.toLowerCase()} from ${hospitalName}</div>
      </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 300);
  }, [invoice, settings]);

  const items = invoice?.items ?? [];
  const subtotal = items.reduce((sum, item) => sum + item.total, 0);
  const vatAmount = computeVatAmount(subtotal, settings.vatPercentage, settings.vatEnabled);
  const isPaid = invoice?.status === "Paid";
  const bankAccountRequired = paymentMethod !== "Cash" && !bankAccountId;
  const paymentDisabled =
    updateStatus.isPending || payAmount <= 0 || exceedsBalance || bankAccountRequired;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DetailDialogContent size="lg">
        {invoice && (
          <>
            <DetailDialogHeader
              leading={
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700">
                  <ReceiptText className="h-5 w-5" />
                </div>
              }
              title={<span className="font-mono">{invoice.invoiceNumber}</span>}
              subtitle={
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3 w-3" />
                  {format(new Date(invoice.createdAt), "MMM dd, yyyy h:mm a")}
                </span>
              }
              badge={
                <Badge
                  variant="outline"
                  className={`text-[10px] font-bold uppercase tracking-wider ${STATUS_STYLES[invoice.status] ?? "bg-slate-50 text-slate-600"}`}
                >
                  {invoice.status}
                </Badge>
              }
            />

            <DetailDialogBody className="space-y-5">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Patient</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">
                    {[invoice.patient?.firstName, invoice.patient?.lastName].filter(Boolean).join(" ") || "Unknown patient"}
                  </p>
                  <p className="font-mono text-xs text-slate-500">{invoice.patient?.patientId ?? "—"}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Badge
                    variant="outline"
                    className={`h-auto whitespace-normal py-1 text-left text-[10px] font-semibold leading-snug ${SOURCE_STYLES[invoice.sourceType] ?? "bg-slate-50 text-slate-600"}`}
                  >
                    {invoice.sourceType || "General"}
                  </Badge>
                  {invoice.paidAt && (
                    <Badge
                      variant="outline"
                      className="border-emerald-200 bg-emerald-50 text-[10px] font-semibold text-emerald-700"
                    >
                      Paid {format(new Date(invoice.paidAt), "MMM dd, yyyy")}
                    </Badge>
                  )}
                </div>
              </div>

              <DetailSection title={`Line items (${items.length})`}>
                {items.length > 0 ? (
                  <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200/70">
                    {items.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-3 p-3.5">
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-medium text-slate-800">{item.description}</p>
                          <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                            {item.quantity} × ₦{item.unitPrice.toFixed(2)}
                          </p>
                        </div>
                        <span className="whitespace-nowrap font-mono text-sm font-semibold tabular-nums text-slate-900">
                          ₦{item.total.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 p-4 text-sm italic text-slate-400">
                    No line items
                  </p>
                )}
              </DetailSection>

              <div className="space-y-2 rounded-xl border border-slate-200/70 bg-slate-50/60 p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Subtotal</span>
                  <span className="font-mono tabular-nums text-slate-700">₦{subtotal.toFixed(2)}</span>
                </div>
                {settings.vatEnabled && settings.vatPercentage > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">VAT ({settings.vatPercentage}%)</span>
                    <span className="font-mono tabular-nums text-slate-700">₦{vatAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Amount Paid</span>
                  <span className="font-mono tabular-nums text-emerald-600">₦{invoice.amountPaid.toFixed(2)}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-slate-900">Balance Due</span>
                  <span className={`font-mono text-xl font-extrabold tabular-nums sm:text-2xl ${invoice.balance > 0 ? "text-slate-900" : "text-emerald-600"}`}>
                    ₦{invoice.balance.toFixed(2)}
                  </span>
                </div>
              </div>

              {!isPaid && (
                <DetailSection title="Record payment">
                  <div className="space-y-4 rounded-xl border border-slate-200/70 p-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="invoice-payment-amount" className="text-xs font-semibold text-slate-600">
                        Payment amount (₦)
                      </Label>
                      <Input
                        id="invoice-payment-amount"
                        type="text"
                        inputMode="decimal"
                        value={payAmountInput}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "" || /^\d*\.?\d*$/.test(value)) {
                            setPayAmountInput(value);
                          }
                        }}
                        aria-invalid={exceedsBalance}
                        className="h-10 bg-white font-mono"
                      />
                      {exceedsBalance && (
                        <p className="flex items-start gap-1.5 text-[11px] text-red-600">
                          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                          Amount cannot exceed the balance due of ₦{invoice.balance.toFixed(2)}.
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => setPayAmountInput(invoice.balance > 0 ? String(invoice.balance) : "")}
                        className="text-[11px] font-medium text-sky-600 hover:text-sky-800"
                      >
                        Pay full balance (₦{invoice.balance.toFixed(2)})
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold text-slate-600">Payment method</Label>
                      <div className="grid grid-cols-2 gap-2">
                        {PAYMENT_METHODS.map((method) => (
                          <button
                            key={method}
                            type="button"
                            onClick={() => setPaymentMethod(method)}
                            aria-pressed={paymentMethod === method}
                            className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors ${
                              paymentMethod === method
                                ? "border-sky-300 bg-sky-50 text-sky-700"
                                : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                            }`}
                          >
                            <Wallet className="h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 break-words">{method}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {paymentMethod !== "Cash" && (
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-slate-600">Deposit to bank account</Label>
                        <SearchableSelect
                          value={bankAccountId ?? undefined}
                          onValueChange={(value) => setBankAccountId(value)}
                          options={(bankAccounts ?? []).map(
                            (bank): SearchableOption => ({
                              value: bank.bank_id,
                              label: bank.bank_name,
                            })
                          )}
                          placeholder="Select bank account..."
                        />
                        {bankAccountRequired && (
                          <p className="flex items-start gap-1.5 text-[11px] text-amber-600">
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                            Select a bank account to continue with this payment method.
                          </p>
                        )}
                      </div>
                    )}

                    {updateStatus.error && (
                      <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{(updateStatus.error as any)?.message || "Failed to update payment status"}</span>
                      </p>
                    )}
                  </div>
                </DetailSection>
              )}

              {isPaid && (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                  <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Payment received
                    {invoice.paidAt ? ` on ${format(new Date(invoice.paidAt), "MMM dd, yyyy")}` : ""}
                    {invoice.paymentMethod ? ` via ${invoice.paymentMethod}` : ""}.
                  </span>
                </div>
              )}
            </DetailDialogBody>

            <DetailDialogFooter>
              <Button
                variant="outline"
                className="h-10 w-full gap-2 sm:w-auto"
                onClick={handleGeneratePrint}
              >
                <Printer className="h-4 w-4" />
                {isPaid ? "Print Receipt" : "Print Invoice"}
              </Button>
              {!isPaid && (
                <Button
                  className="h-10 w-full gap-2 bg-emerald-600 font-bold text-white hover:bg-emerald-700 sm:w-auto"
                  onClick={handleProcessPayment}
                  disabled={paymentDisabled}
                >
                  {updateStatus.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="h-4 w-4" />
                  )}
                  {updateStatus.isPending
                    ? "Processing..."
                    : payAmount < invoice.balance
                      ? `Pay ₦${payAmount.toFixed(2)}`
                      : "Process Full Payment"}
                </Button>
              )}
            </DetailDialogFooter>
          </>
        )}
      </DetailDialogContent>
    </Dialog>
  );
};

export default InvoiceDetailDialog;
