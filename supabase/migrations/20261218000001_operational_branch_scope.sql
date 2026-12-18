-- ============================================================
-- Operational branch scope + per-branch stock.
-- Idempotent: safe to re-run.
-- Requires: 20261217000001_add_branch_management.sql
-- ============================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'patients', 'inpatient_vitals', 'inpatient_medication_schedules',
    'inpatient_fluid_entries', 'inpatient_clinical_notes',
    'accounting_income', 'accounting_expenses', 'bank_accounts',
    'reconciliation_sessions', 'reconciliation_entries',
    'messages', 'message_conversations', 'message_participants'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and (select relkind from pg_class where oid = to_regclass('public.' || t)) = 'r' then
      execute format('alter table public.%I add column if not exists branch_id uuid references public.branches(id) on delete set null', t);
    end if;
  end loop;
end $$;

-- Backfill operational rows that do not yet have a branch.
update public.patients p
set branch_id = d.id
from public.branches d
where p.branch_id is null and d.tenant_id = p.tenant_id and d.is_default;

do $$
declare
  t text;
begin
  foreach t in array array[
    'appointments', 'consultations', 'vital_signs', 'prescriptions', 'prescription_items',
    'lab_tests', 'lab_requests', 'lab_results', 'invoices', 'invoice_items', 'payments',
    'inventory_items', 'suppliers', 'purchase_orders', 'purchase_order_items',
    'wards', 'beds', 'admissions', 'discharges',
    'radiology_categories', 'radiology_exams', 'radiology_requests', 'radiology_results',
    'audit_logs', 'notifications', 'medications',
    'inpatient_vitals', 'inpatient_medication_schedules', 'inpatient_fluid_entries',
    'inpatient_clinical_notes', 'accounting_income', 'accounting_expenses', 'bank_accounts',
    'reconciliation_sessions', 'reconciliation_entries',
    'messages', 'message_conversations', 'message_participants'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and (select relkind from pg_class where oid = to_regclass('public.' || t)) = 'r'
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'tenant_id')
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'branch_id') then
      execute format(
        'update public.%1$I x set branch_id = d.id from public.branches d where x.branch_id is null and d.tenant_id = x.tenant_id and d.is_default',
        t
      );
    end if;
  end loop;
end $$;

-- Per-branch stock. The item catalog stays in medications/inventory_items;
-- quantity and reorder level live here for each physical branch.
create table if not exists public.branch_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  medication_id uuid references public.medications(id) on delete cascade,
  inventory_item_id uuid references public.inventory_items(id) on delete cascade,
  quantity integer not null default 0 check (quantity >= 0),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint branch_inventory_one_item_check check (
    (medication_id is null) <> (inventory_item_id is null)
  )
);

do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'branch_inventory_tenant_branch_idx') then
    create index branch_inventory_tenant_branch_idx on public.branch_inventory(tenant_id, branch_id);
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'branch_inventory_medication_unique') then
    create unique index branch_inventory_medication_unique on public.branch_inventory(branch_id, medication_id);
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'branch_inventory_item_unique') then
    create unique index branch_inventory_item_unique on public.branch_inventory(branch_id, inventory_item_id);
  end if;
end $$;

-- Seed existing stock into each tenant's default branch.
insert into public.branch_inventory (tenant_id, branch_id, medication_id, quantity, reorder_level)
select m.tenant_id, d.id, m.id, greatest(coalesce(m.quantity_in_stock, 0), 0), greatest(coalesce(m.reorder_level, 0), 0)
from public.medications m
join public.branches d on d.tenant_id = m.tenant_id and d.is_default
where m.tenant_id is not null
on conflict (branch_id, medication_id) do nothing;

insert into public.branch_inventory (tenant_id, branch_id, inventory_item_id, quantity, reorder_level)
select i.tenant_id, d.id, i.id, greatest(coalesce(i.quantity, 0), 0), greatest(coalesce(i.reorder_level, 0), 0)
from public.inventory_items i
join public.branches d on d.tenant_id = i.tenant_id and d.is_default
where i.tenant_id is not null
on conflict (branch_id, inventory_item_id) do nothing;

alter table public.branch_inventory enable row level security;
drop policy if exists "branch_inventory_select_authenticated" on public.branch_inventory;
create policy "branch_inventory_select_authenticated" on public.branch_inventory for select to authenticated using (true);
drop policy if exists "branch_inventory_insert_authenticated" on public.branch_inventory;
create policy "branch_inventory_insert_authenticated" on public.branch_inventory for insert to authenticated with check (true);
drop policy if exists "branch_inventory_update_authenticated" on public.branch_inventory;
create policy "branch_inventory_update_authenticated" on public.branch_inventory for update to authenticated using (true) with check (true);
drop policy if exists "branch_inventory_delete_authenticated" on public.branch_inventory;
create policy "branch_inventory_delete_authenticated" on public.branch_inventory for delete to authenticated using (true);

grant select, insert, update, delete on public.branch_inventory to authenticated;
