-- ============================================================
-- Dispensing log: immutable record of drugs actually dispensed.
-- Idempotent: safe to re-run.
-- Requires: 20261218000001_operational_branch_scope.sql
--           20261221000001_staff_branch_enforcement.sql
-- ============================================================

create table if not exists public.dispenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  prescription_id uuid not null references public.prescriptions(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  invoice_id uuid references public.invoices(id) on delete set null,
  dispensed_by uuid references public.users(id) on delete set null,
  dispensed_by_name text not null,
  dispensed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.dispense_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  dispense_id uuid not null references public.dispenses(id) on delete cascade,
  prescription_id uuid not null references public.prescriptions(id) on delete restrict,
  prescription_item_id uuid references public.prescription_items(id) on delete set null,
  medication_id uuid references public.medications(id) on delete set null,
  medication_name text not null,
  strength text,
  unit_of_measurement text,
  dosage text,
  frequency text,
  duration text,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null default 0,
  line_total numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists dispenses_tenant_branch_date_idx
  on public.dispenses(tenant_id, branch_id, dispensed_at desc);
create index if not exists dispenses_prescription_idx
  on public.dispenses(prescription_id);
create index if not exists dispense_items_dispense_idx
  on public.dispense_items(dispense_id);
create index if not exists dispense_items_prescription_idx
  on public.dispense_items(prescription_id);
create index if not exists dispense_items_prescription_item_idx
  on public.dispense_items(prescription_item_id);

-- The log is append-only. All writes happen through the SECURITY DEFINER
-- function below, and reads for the UI happen through get_dispensing_log().
-- A read-only grant + branch-restricted policy also lets the prescription
-- queue load cumulative dispensed quantities for partially filled orders.
alter table public.dispenses enable row level security;
alter table public.dispense_items enable row level security;
revoke all on public.dispenses from anon, authenticated;
revoke all on public.dispense_items from anon, authenticated;
grant select on public.dispenses to authenticated;
grant select on public.dispense_items to authenticated;

drop policy if exists "dispenses_select_authenticated" on public.dispenses;
create policy "dispenses_select_authenticated" on public.dispenses
  for select to authenticated using (true);
drop policy if exists "dispense_items_select_authenticated" on public.dispense_items;
create policy "dispense_items_select_authenticated" on public.dispense_items
  for select to authenticated using (true);

drop policy if exists "branch_assignment_scope_dispenses" on public.dispenses;
create policy "branch_assignment_scope_dispenses" on public.dispenses
  as restrictive for all to authenticated
  using (
    public.current_user_can_view_all_branches()
    or branch_id in (select public.current_staff_branch_ids())
  )
  with check (
    public.current_user_can_view_all_branches()
    or branch_id in (select public.current_staff_branch_ids())
  );

drop policy if exists "branch_assignment_scope_dispense_items" on public.dispense_items;
create policy "branch_assignment_scope_dispense_items" on public.dispense_items
  as restrictive for all to authenticated
  using (
    public.current_user_can_view_all_branches()
    or branch_id in (select public.current_staff_branch_ids())
  )
  with check (
    public.current_user_can_view_all_branches()
    or branch_id in (select public.current_staff_branch_ids())
  );

-- Atomically validates stock, deducts inventory, writes the log, and updates
-- the prescription status. Any error rolls back the whole operation.
create or replace function public.dispense_prescription(
  p_tenant_id text,
  p_prescription_id uuid,
  p_branch_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rx public.prescriptions%rowtype;
  v_rx_item public.prescription_items%rowtype;
  v_med public.medications%rowtype;
  v_input jsonb;
  v_index integer;
  v_item_id uuid;
  v_qty integer;
  v_already integer;
  v_stock integer;
  v_unit_price numeric(12,2);
  v_dispense_id uuid;
  v_invoice_id uuid;
  v_dispenser_name text;
  v_all_done boolean;
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_tenant_id is null or btrim(p_tenant_id) = '' then
    raise exception 'Tenant is required';
  end if;
  if p_prescription_id is null then
    raise exception 'Prescription is required';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Select at least one medication to dispense';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.tenant_id = p_tenant_id
  ) then
    raise exception 'You are not authorized for this hospital';
  end if;

  select * into v_rx
  from public.prescriptions
  where id = p_prescription_id and tenant_id = p_tenant_id
  for update;

  if not found then
    raise exception 'Prescription not found';
  end if;
  if v_rx.status in ('Pending', 'Unpaid') then
    raise exception 'Prescription must be marked as Paid before dispensing';
  end if;
  if v_rx.status not in ('Paid', 'PartiallyDispensed') then
    raise exception 'Prescription cannot be dispensed in its current state';
  end if;

  if p_branch_id is not null then
    if not exists (
      select 1 from public.branches b
      where b.id = p_branch_id and b.tenant_id = p_tenant_id
    ) then
      raise exception 'Branch not found for this hospital';
    end if;
    if not public.current_user_can_write_branch(p_branch_id) then
      raise exception 'You are not assigned to this branch';
    end if;
    if v_rx.branch_id is not null and v_rx.branch_id <> p_branch_id then
      raise exception 'Prescription belongs to a different branch';
    end if;
  end if;

  select i.id into v_invoice_id
  from public.invoices i
  where i.prescription_id = v_rx.id and i.tenant_id = p_tenant_id
  order by i.created_at desc
  limit 1;

  select nullif(btrim(u.full_name), '') into v_dispenser_name
  from public.users u
  where u.id = auth.uid();
  v_dispenser_name := coalesce(
    v_dispenser_name,
    nullif(auth.jwt() ->> 'email', ''),
    'Unknown user'
  );

  insert into public.dispenses (
    tenant_id, branch_id, prescription_id, patient_id, invoice_id,
    dispensed_by, dispensed_by_name, dispensed_at
  )
  values (
    p_tenant_id, p_branch_id, v_rx.id, v_rx.patient_id, v_invoice_id,
    auth.uid(), v_dispenser_name, now()
  )
  returning id into v_dispense_id;

  for v_index in 0 .. jsonb_array_length(p_items) - 1
  loop
    v_input := p_items -> v_index;
    begin
      v_item_id := nullif(btrim(coalesce(v_input ->> 'prescription_item_id', '')), '')::uuid;
      v_qty := coalesce((v_input ->> 'quantity')::integer, 0);
    exception when others then
      raise exception 'Invalid dispensing item';
    end;

    if v_item_id is null or v_qty is null or v_qty <= 0 then
      raise exception 'Each dispensed item needs a valid quantity';
    end if;

    select * into v_rx_item
    from public.prescription_items pi
    where pi.id = v_item_id and pi.prescription_id = v_rx.id
    for update;

    if not found then
      raise exception 'Prescription item does not belong to this prescription';
    end if;
    if v_rx_item.medication_id is null then
      raise exception 'Prescription item has no medication';
    end if;

    select * into v_med
    from public.medications m
    where m.id = v_rx_item.medication_id;
    if not found then
      raise exception 'Medication no longer exists in the catalog';
    end if;

    select coalesce(sum(di.quantity), 0) into v_already
    from public.dispense_items di
    where di.prescription_item_id = v_item_id;

    if v_already + v_qty > v_rx_item.quantity then
      raise exception 'Cannot dispense % of %; only % remaining',
        v_qty, v_med.name, greatest(v_rx_item.quantity - v_already, 0);
    end if;

    if p_branch_id is not null then
      select bi.quantity into v_stock
      from public.branch_inventory bi
      where bi.branch_id = p_branch_id and bi.medication_id = v_rx_item.medication_id
      for update;
      if not found then
        v_stock := 0;
      end if;
      if v_stock < v_qty then
        raise exception 'Insufficient stock for %: % available, % requested',
          v_med.name, v_stock, v_qty;
      end if;
      update public.branch_inventory bi
      set quantity = bi.quantity - v_qty, updated_at = now()
      where bi.branch_id = p_branch_id and bi.medication_id = v_rx_item.medication_id;
    else
      select m.quantity_in_stock into v_stock
      from public.medications m
      where m.id = v_rx_item.medication_id
      for update;
      if coalesce(v_stock, 0) < v_qty then
        raise exception 'Insufficient stock for %: % available, % requested',
          v_med.name, coalesce(v_stock, 0), v_qty;
      end if;
      update public.medications m
      set quantity_in_stock = m.quantity_in_stock - v_qty
      where m.id = v_rx_item.medication_id;
    end if;

    v_unit_price := coalesce(v_med.unit_price, 0)::numeric(12, 2);

    insert into public.dispense_items (
      tenant_id, branch_id, dispense_id, prescription_id, prescription_item_id,
      medication_id, medication_name, strength, unit_of_measurement,
      dosage, frequency, duration, quantity, unit_price, line_total
    )
    values (
      p_tenant_id, p_branch_id, v_dispense_id, v_rx.id, v_rx_item.id,
      v_med.id, coalesce(v_med.name, 'Unknown medication'), v_med.strength,
      v_med.unit_of_measurement, v_rx_item.dosage, v_rx_item.frequency,
      v_rx_item.duration, v_qty, v_unit_price, round(v_unit_price * v_qty, 2)
    );
  end loop;

  select not exists (
    select 1
    from public.prescription_items pi
    where pi.prescription_id = v_rx.id
      and pi.quantity > 0
      and coalesce((
        select sum(di.quantity)
        from public.dispense_items di
        where di.prescription_item_id = pi.id
      ), 0) < pi.quantity
  ) into v_all_done;

  v_status := case when v_all_done then 'Dispensed' else 'PartiallyDispensed' end;
  update public.prescriptions set status = v_status where id = v_rx.id;

  return jsonb_build_object('dispense_id', v_dispense_id, 'status', v_status);
end;
$$;

revoke all on function public.dispense_prescription(text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.dispense_prescription(text, uuid, uuid, jsonb) to authenticated;

-- Server-side filtered and paginated ledger. One row per dispensed drug line;
-- each row also carries the full set of items for its dispensing event.
create or replace function public.get_dispensing_log(
  p_tenant_id text,
  p_branch_id uuid default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_patient_search text default null,
  p_drug_search text default null,
  p_page integer default 1,
  p_page_size integer default 10
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_patient text := nullif(btrim(coalesce(p_patient_search, '')), '');
  v_drug text := nullif(btrim(coalesce(p_drug_search, '')), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := greatest(1, least(coalesce(p_page_size, 10), 100));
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
  if p_branch_id is not null then
    if not exists (
      select 1 from public.branches b
      where b.id = p_branch_id and b.tenant_id = p_tenant_id
    ) then
      raise exception 'Branch not found for this hospital';
    end if;
    if not public.current_user_can_write_branch(p_branch_id) then
      raise exception 'You are not assigned to this branch';
    end if;
  end if;

  with filtered as (
    select
      di.id,
      di.dispense_id,
      d.dispensed_at,
      d.prescription_id,
      d.invoice_id,
      d.dispensed_by_name,
      d.branch_id,
      b.name as branch_name,
      pt.id as patient_uuid,
      pt.patient_id as patient_code,
      btrim(coalesce(pt.first_name, '') || ' ' || coalesce(pt.last_name, '')) as patient_name,
      inv.invoice_number,
      di.prescription_item_id,
      di.medication_id,
      di.medication_name,
      di.strength,
      di.unit_of_measurement,
      di.dosage,
      di.frequency,
      di.duration,
      di.quantity,
      di.unit_price,
      di.line_total
    from public.dispenses d
    join public.dispense_items di on di.dispense_id = d.id
    join public.patients pt on pt.id = d.patient_id
    left join public.invoices inv on inv.id = d.invoice_id
    left join public.branches b on b.id = d.branch_id
    where d.tenant_id = p_tenant_id
      and (
        (p_branch_id is not null and d.branch_id = p_branch_id)
        or (
          p_branch_id is null
          and (
            public.current_user_can_view_all_branches()
            or d.branch_id in (select public.current_staff_branch_ids())
          )
        )
      )
      and (p_date_from is null or d.dispensed_at >= p_date_from)
      and (p_date_to is null or d.dispensed_at < p_date_to)
      and (
        v_patient is null
        or (coalesce(pt.first_name, '') || ' ' || coalesce(pt.last_name, '')) ilike '%' || v_patient || '%'
        or pt.patient_id ilike '%' || v_patient || '%'
      )
      and (
        v_drug is null
        or di.medication_name ilike '%' || v_drug || '%'
        or coalesce(di.strength, '') ilike '%' || v_drug || '%'
      )
  ),
  paged as (
    select *
    from filtered
    order by dispensed_at desc, id desc
    limit v_page_size
    offset (v_page - 1) * v_page_size
  ),
  enriched as (
    select
      p.*,
      (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', x.id,
            'medication_name', x.medication_name,
            'strength', x.strength,
            'unit_of_measurement', x.unit_of_measurement,
            'dosage', x.dosage,
            'frequency', x.frequency,
            'duration', x.duration,
            'quantity', x.quantity,
            'unit_price', x.unit_price,
            'line_total', x.line_total
          )
          order by x.created_at, x.id
        ), '[]'::jsonb)
        from public.dispense_items x
        where x.dispense_id = p.dispense_id
      ) as event_items
    from paged p
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.dispensed_at desc, e.id desc)
      from enriched e
    ), '[]'::jsonb),
    'total', (select count(*) from filtered),
    'stats', (
      select jsonb_build_object(
        'units_dispensed', coalesce(sum(quantity), 0),
        'drug_lines', count(*),
        'prescriptions_filled', count(distinct prescription_id)
      )
      from filtered
    )
  )
  into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_dispensing_log(text, uuid, timestamptz, timestamptz, text, text, integer, integer) from public, anon;
grant execute on function public.get_dispensing_log(text, uuid, timestamptz, timestamptz, text, text, integer, integer) to authenticated;
