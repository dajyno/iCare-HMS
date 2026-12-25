-- ============================================================
-- ONE-TIME REVIEWED DATA REPAIR - NOT AN AUTOMATIC MIGRATION
-- ============================================================
-- Do not place this file in supabase/migrations.
--
-- Purpose: reconcile invoices whose amount_paid was doubled by the old
-- useUpdateInvoiceStatus bug, using accounting_income as the source of truth
-- for the amount actually collected.
--
-- Expected result on the current live data (reviewed against accounting_income):
--   * 24 invoices with amount_paid = 2 x total_amount and matching accounting
--     income equal to total_amount -> set amount_paid = total_amount,
--     balance = 0, keep status Paid and paid_at unchanged.
--   * PHA-1798024222511 (total 3, amount_paid 4, two test payments of 1 each
--     recorded in accounting income) -> set amount_paid = 2, balance = 1,
--     status PartiallyPaid, paid_at = null.
--   * Every other overpaid invoice is left untouched and listed as SKIP.
--
-- Review the preview SELECT before running. If you want a dry run, change the
-- final COMMIT to ROLLBACK.
--
-- After this repair, if you have also applied
-- 20261225000002_invoice_payment_guards.sql, you may optionally run:
--   ALTER TABLE public.invoices VALIDATE CONSTRAINT invoices_amount_paid_within_total;
-- ============================================================

begin;

-- 1) PREVIEW: current anomalies + recorded accounting income + planned action.
with income as (
  select i.id as invoice_id,
         coalesce(sum(ai.amount), 0) as recorded_income,
         count(ai.id) as income_rows
  from public.invoices i
  left join public.accounting_income ai
    on ai.description = 'Payment for ' || i.invoice_number
  group by i.id
)
select i.invoice_number,
       i.total_amount,
       i.amount_paid as current_amount_paid,
       i.balance as current_balance,
       i.status as current_status,
       i.paid_at as current_paid_at,
       inc.recorded_income,
       inc.income_rows,
       case
         when abs(i.amount_paid - i.total_amount * 2) <= 0.000001
              and i.total_amount > 0
              and abs(inc.recorded_income - i.total_amount) <= 0.000001
           then 'REPAIR: Paid (amount_paid = total_amount, balance = 0)'
         when i.invoice_number = 'PHA-1798024222511'
              and abs(i.total_amount - 3) <= 0.000001
              and abs(i.amount_paid - 4) <= 0.000001
              and abs(inc.recorded_income - 2) <= 0.000001
           then 'REPAIR: PartiallyPaid (amount_paid = 2, balance = 1, paid_at = null)'
         else 'SKIP: no repair rule matched'
       end as planned_action
from public.invoices i
join income inc on inc.invoice_id = i.id
where i.amount_paid > i.total_amount + 0.000001
order by i.invoice_number;

-- 2) REPAIR A: exact-double invoices confirmed fully paid by accounting income.
update public.invoices i
set amount_paid = total_amount,
    balance = 0,
    status = 'Paid'
where i.amount_paid > i.total_amount + 0.000001
  and abs(i.amount_paid - i.total_amount * 2) <= 0.000001
  and i.total_amount > 0
  and abs((
    select coalesce(sum(ai.amount), 0)::double precision
    from public.accounting_income ai
    where ai.description = 'Payment for ' || i.invoice_number
  ) - i.total_amount) <= 0.000001;

-- 3) REPAIR B: PHA-1798024222511 has two recorded test payments of 1 each.
update public.invoices i
set amount_paid = 2,
    balance = 1,
    status = 'PartiallyPaid',
    paid_at = null
where i.invoice_number = 'PHA-1798024222511'
  and abs(i.total_amount - 3) <= 0.000001
  and abs(i.amount_paid - 4) <= 0.000001
  and abs((
    select coalesce(sum(ai.amount), 0)::double precision
    from public.accounting_income ai
    where ai.description = 'Payment for ' || i.invoice_number
  ) - 2) <= 0.000001;

-- 4) VERIFY: should return zero rows after the repair.
select i.invoice_number,
       i.total_amount,
       i.amount_paid,
       i.balance,
       i.status
from public.invoices i
where i.amount_paid > i.total_amount + 0.000001
order by i.invoice_number;

commit;
