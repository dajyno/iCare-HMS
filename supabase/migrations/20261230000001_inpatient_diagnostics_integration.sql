-- ============================================================
-- Inpatient <-> Laboratory / Radiology integration.
-- Links tests ordered during an admission to that admission and defers
-- their charges to the discharge invoice. Only tests that were actually
-- performed are attached to the invoice.
-- Idempotent: safe to re-run.
-- ============================================================

-- 1. Link lab and radiology requests to inpatient admissions.
alter table public.lab_requests
  add column if not exists admission_id uuid references public.admissions(id) on delete set null;

alter table public.lab_requests
  add column if not exists unit_price numeric(12, 2);

create index if not exists lab_requests_admission_idx
  on public.lab_requests(admission_id);

alter table public.radiology_requests
  add column if not exists admission_id uuid references public.admissions(id) on delete set null;

alter table public.radiology_requests
  add column if not exists unit_price numeric(12, 2);

create index if not exists radiology_requests_admission_idx
  on public.radiology_requests(admission_id);

-- Ensure the admission scope used by the discharge invoice exists even if
-- this migration is applied independently of the pharmacy integration.
alter table public.invoices
  add column if not exists admission_id uuid references public.admissions(id) on delete set null;

create index if not exists invoices_admission_idx
  on public.invoices(admission_id);

-- 2. Link performed admission diagnostics to the discharge invoice.
-- The client uses the same performance rule for the billing preview:
--   Laboratory: SampleCollected/InProgress/AwaitingValidation/Completed
--               or a lab result exists.
--   Radiology:  InProgress/Completed or a radiology result exists.
-- Cancelled and still-pending requests are never attached.
drop function if exists public.attach_inpatient_diagnostics_to_invoice(text, uuid, uuid);

create or replace function public.attach_inpatient_diagnostics_to_invoice(
  p_tenant_id text,
  p_admission_id uuid,
  p_invoice_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice public.invoices%rowtype;
  v_branch_id uuid;
  v_lab_count integer := 0;
  v_radiology_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tenant_id is null or btrim(p_tenant_id) = '' then
    raise exception 'Tenant is required';
  end if;
  if p_admission_id is null or p_invoice_id is null then
    raise exception 'Admission and invoice are required';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.tenant_id = p_tenant_id
  ) then
    raise exception 'You are not authorized for this hospital';
  end if;

  select * into v_invoice
  from public.invoices i
  where i.id = p_invoice_id
    and i.tenant_id = p_tenant_id
    and i.admission_id = p_admission_id;
  if not found then
    raise exception 'Invoice does not belong to this admission';
  end if;

  if not exists (
    select 1 from public.admissions a
    where a.id = p_admission_id
      and a.patient_id = v_invoice.patient_id
      and a.tenant_id = p_tenant_id
  ) then
    raise exception 'Admission does not match invoice patient';
  end if;

  v_branch_id := v_invoice.branch_id;
  if v_branch_id is not null and not public.current_user_can_write_branch(v_branch_id) then
    raise exception 'You are not assigned to this branch';
  end if;

  update public.lab_requests lr
  set invoice_id = p_invoice_id
  where lr.tenant_id = p_tenant_id
    and lr.admission_id = p_admission_id
    and lr.invoice_id is null
    and lr.status <> 'Cancelled'
    and (
      lr.status in ('SampleCollected', 'InProgress', 'AwaitingValidation', 'Completed')
      or exists (
        select 1 from public.lab_results res
        where res.request_id = lr.id
      )
    );
  get diagnostics v_lab_count = row_count;

  update public.radiology_requests rr
  set invoice_id = p_invoice_id
  where rr.tenant_id = p_tenant_id
    and rr.admission_id = p_admission_id
    and rr.invoice_id is null
    and rr.status <> 'Cancelled'
    and (
      rr.status in ('InProgress', 'Completed')
      or exists (
        select 1 from public.radiology_results res
        where res.request_id = rr.id
      )
    );
  get diagnostics v_radiology_count = row_count;

  return jsonb_build_object(
    'lab_count', v_lab_count,
    'radiology_count', v_radiology_count
  );
end;
$$;

revoke all on function public.attach_inpatient_diagnostics_to_invoice(text, uuid, uuid) from public, anon;
grant execute on function public.attach_inpatient_diagnostics_to_invoice(text, uuid, uuid) to authenticated;
