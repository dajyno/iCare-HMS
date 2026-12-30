-- ============================================================
-- Inpatient <-> Pharmacy integration.
-- Links inpatient MAR medication orders to pharmacy prescriptions and
-- records administered doses in the dispensing log.
-- Idempotent: safe to re-run.
-- Requires: 20261224000001_dispensing_log.sql
--           20261221000001_staff_branch_enforcement.sql
-- ============================================================

-- 1. Link prescriptions and invoices to inpatient admissions.
alter table public.prescriptions
  add column if not exists admission_id uuid references public.admissions(id) on delete set null;

create index if not exists prescriptions_admission_idx
  on public.prescriptions(admission_id);

create unique index if not exists prescriptions_admission_unique
  on public.prescriptions(admission_id)
  where admission_id is not null;

alter table public.prescription_items
  add column if not exists inpatient_schedule_id uuid
  references public.inpatient_medication_schedules(id) on delete set null;

create index if not exists prescription_items_inpatient_schedule_idx
  on public.prescription_items(inpatient_schedule_id);

-- Store the linked prescription item on the MAR schedule so the inpatient
-- module can dispense without an extra lookup.
alter table public.inpatient_medication_schedules
  add column if not exists prescription_item_id uuid
  references public.prescription_items(id) on delete set null;

create index if not exists inpatient_medication_schedules_prescription_item_idx
  on public.inpatient_medication_schedules(prescription_item_id);

-- Earlier builds created admission-linked prescriptions with status 'Paid'.
-- Inpatient orders are settled on the discharge invoice, not upfront.
update public.prescriptions
set status = 'Pending'
where admission_id is not null and status = 'Paid';

alter table public.invoices
  add column if not exists admission_id uuid references public.admissions(id) on delete set null;

create index if not exists invoices_admission_idx
  on public.invoices(admission_id);

-- 2. Prescription items can be edited/removed by the inpatient MAR so the
-- linked pharmacy order stays in sync with the MAR schedule. Branch-scoped
-- restrictive policies from 20261221000001 still apply on top of these.
drop policy if exists "Authenticated users can update prescription items" on public.prescription_items;
create policy "Authenticated users can update prescription items"
  on public.prescription_items for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Authenticated users can delete prescription items" on public.prescription_items;
create policy "Authenticated users can delete prescription items"
  on public.prescription_items for delete
  to authenticated
  using (true);

drop policy if exists "Authenticated users can delete prescriptions" on public.prescriptions;
create policy "Authenticated users can delete prescriptions"
  on public.prescriptions for delete
  to authenticated
  using (true);

-- 3. Record an inpatient medication administration as a dispensing event.
-- Atomically validates stock, deducts inventory and writes the immutable
-- dispensing log. Unlike outpatient dispense_prescription(), inpatient doses
-- are recorded one administration at a time and billed on the discharge invoice.
-- Drop any previous definition (including a hypothetical 4-argument version)
-- so the function signature below is always the one PostgREST resolves.
drop function if exists public.dispense_inpatient_dose(text, uuid, integer, uuid, numeric);
drop function if exists public.dispense_inpatient_dose(text, uuid, integer, uuid);

create or replace function public.dispense_inpatient_dose(
  p_tenant_id text,
  p_prescription_item_id uuid,
  p_quantity integer,
  p_branch_id uuid default null,
  p_unit_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.prescription_items%rowtype;
  v_rx public.prescriptions%rowtype;
  v_med public.medications%rowtype;
  v_dispense_id uuid;
  v_branch_id uuid;
  v_dispenser_name text;
  v_unit_price numeric(12, 2);
  v_stock integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tenant_id is null or btrim(p_tenant_id) = '' then
    raise exception 'Tenant is required';
  end if;
  if p_prescription_item_id is null then
    raise exception 'Prescription item is required';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be greater than zero';
  end if;
  if p_unit_price is not null and p_unit_price < 0 then
    raise exception 'Unit price cannot be negative';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.tenant_id = p_tenant_id
  ) then
    raise exception 'You are not authorized for this hospital';
  end if;

  select * into v_item
  from public.prescription_items pi
  where pi.id = p_prescription_item_id;
  if not found then
    raise exception 'Prescription item not found';
  end if;
  if v_item.medication_id is null then
    raise exception 'Prescription item has no medication';
  end if;

  select * into v_rx
  from public.prescriptions rx
  where rx.id = v_item.prescription_id and rx.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Prescription not found';
  end if;
  if v_rx.admission_id is null then
    raise exception 'Prescription is not linked to an inpatient admission';
  end if;
  if v_rx.status = 'Cancelled' then
    raise exception 'Prescription has been cancelled';
  end if;

  if not exists (
    select 1 from public.admissions a
    where a.id = v_rx.admission_id and a.patient_id = v_rx.patient_id
  ) then
    raise exception 'Admission does not match prescription';
  end if;

  v_branch_id := p_branch_id;
  if v_branch_id is not null then
    if not exists (
      select 1 from public.branches b
      where b.id = v_branch_id and b.tenant_id = p_tenant_id
    ) then
      raise exception 'Branch not found for this hospital';
    end if;
    if not public.current_user_can_write_branch(v_branch_id) then
      raise exception 'You are not assigned to this branch';
    end if;
    if v_rx.branch_id is not null and v_rx.branch_id <> v_branch_id then
      raise exception 'Prescription belongs to a different branch';
    end if;
  elsif v_rx.branch_id is not null then
    -- Callers that omit the branch cannot bypass branch assignment when the
    -- prescription already belongs to a branch.
    v_branch_id := v_rx.branch_id;
    if not public.current_user_can_write_branch(v_branch_id) then
      raise exception 'You are not assigned to this branch';
    end if;
  end if;

  select * into v_med
  from public.medications m
  where m.id = v_item.medication_id;
  if not found then
    raise exception 'Medication no longer exists in the catalog';
  end if;

  if v_branch_id is not null then
    select bi.quantity into v_stock
    from public.branch_inventory bi
    where bi.branch_id = v_branch_id and bi.medication_id = v_med.id
    for update;
    if not found then
      v_stock := 0;
    end if;
    if v_stock < p_quantity then
      raise exception 'Insufficient stock for %: % available, % requested',
        v_med.name, v_stock, p_quantity;
    end if;
    update public.branch_inventory bi
    set quantity = bi.quantity - p_quantity, updated_at = now()
    where bi.branch_id = v_branch_id and bi.medication_id = v_med.id;
  else
    select m.quantity_in_stock into v_stock
    from public.medications m
    where m.id = v_med.id
    for update;
    if coalesce(v_stock, 0) < p_quantity then
      raise exception 'Insufficient stock for %: % available, % requested',
        v_med.name, coalesce(v_stock, 0), p_quantity;
    end if;
    update public.medications m
    set quantity_in_stock = m.quantity_in_stock - p_quantity
    where m.id = v_med.id;
  end if;

  select nullif(btrim(u.full_name), '') into v_dispenser_name
  from public.users u
  where u.id = auth.uid();
  v_dispenser_name := coalesce(
    v_dispenser_name,
    nullif(auth.jwt() ->> 'email', ''),
    'Unknown user'
  );
  v_unit_price := coalesce(p_unit_price, v_med.unit_price::numeric, 0)::numeric(12, 2);

  insert into public.dispenses (
    tenant_id, branch_id, prescription_id, patient_id, invoice_id,
    dispensed_by, dispensed_by_name, dispensed_at
  )
  values (
    p_tenant_id, v_branch_id, v_rx.id, v_rx.patient_id, null,
    auth.uid(), v_dispenser_name, now()
  )
  returning id into v_dispense_id;

  insert into public.dispense_items (
    tenant_id, branch_id, dispense_id, prescription_id, prescription_item_id,
    medication_id, medication_name, strength, unit_of_measurement,
    dosage, frequency, duration, quantity, unit_price, line_total
  )
  values (
    p_tenant_id, v_branch_id, v_dispense_id, v_rx.id, v_item.id,
    v_med.id, coalesce(v_med.name, 'Unknown medication'), v_med.strength,
    v_med.unit_of_measurement, v_item.dosage, v_item.frequency,
    v_item.duration, p_quantity, v_unit_price, round(v_unit_price * p_quantity, 2)
  );

  return jsonb_build_object('dispense_id', v_dispense_id);
end;
$$;

revoke all on function public.dispense_inpatient_dose(text, uuid, integer, uuid, numeric) from public, anon;
grant execute on function public.dispense_inpatient_dose(text, uuid, integer, uuid, numeric) to authenticated;

-- 4. Link the dispenses recorded during an admission to its discharge invoice
-- so the Dispensing Log can show the invoice reference once billed.
create or replace function public.attach_inpatient_dispenses_to_invoice(
  p_tenant_id text,
  p_admission_id uuid,
  p_invoice_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tenant_id is null or btrim(p_tenant_id) = '' then
    raise exception 'Tenant is required';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.tenant_id = p_tenant_id
  ) then
    raise exception 'You are not authorized for this hospital';
  end if;
  if not exists (
    select 1
    from public.invoices i
    join public.admissions a on a.patient_id = i.patient_id
    where i.id = p_invoice_id
      and i.admission_id = p_admission_id
      and i.tenant_id = p_tenant_id
      and a.id = p_admission_id
  ) then
    raise exception 'Invoice does not belong to this admission';
  end if;

  update public.dispenses d
  set invoice_id = p_invoice_id
  from public.prescriptions rx
  where d.prescription_id = rx.id
    and rx.admission_id = p_admission_id
    and d.tenant_id = p_tenant_id
    and d.invoice_id is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.attach_inpatient_dispenses_to_invoice(text, uuid, uuid) from public, anon;
grant execute on function public.attach_inpatient_dispenses_to_invoice(text, uuid, uuid) to authenticated;
