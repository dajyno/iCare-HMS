-- ============================================================
-- Prevent invoice overpayment at the database level.
--
-- The old useUpdateInvoiceStatus hook read the optimistic cache inside
-- mutationFn and added the payment twice, allowing amount_paid to exceed
-- total_amount. The frontend now recomputes from the authoritative database
-- row and rejects overpayments, but the database should enforce the same rule.
--
-- NOT VALID: the constraint applies to every new insert and update without
-- failing on historical overpaid rows created by the old bug. Those rows are
-- handled separately by the reviewed repair script, not by this migration.
-- (Historical rows that are not modified remain untouched.)
--
-- Idempotent: safe to re-run.
-- ============================================================

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'invoices_amount_paid_within_total'
      and conrelid = 'public.invoices'::regclass
  ) then
    alter table public.invoices
      add constraint invoices_amount_paid_within_total
      check (amount_paid <= total_amount + 0.000001) not valid;
  end if;
end $$;
