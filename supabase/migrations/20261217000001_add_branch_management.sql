-- ============================================================
-- Branch management foundation.
-- Idempotent: safe to re-run.
-- ============================================================

create extension if not exists pgcrypto;

-- 1. Branches
create table if not exists public.branches (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   text not null references public.tenants(tenant_id) on delete cascade,
  name        text not null,
  code        text not null,
  address     text not null default '',
  phone       text not null default '',
  email       text not null default '',
  is_active   boolean not null default true,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'branches_tenant_id_code_key') then
    create unique index branches_tenant_id_code_key on public.branches(tenant_id, upper(code));
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'branches_one_default_per_tenant') then
    create unique index branches_one_default_per_tenant on public.branches(tenant_id) where is_default;
  end if;
end $$;

-- 2. Staff branch assignments
create table if not exists public.staff_branch_assignments (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   text not null references public.tenants(tenant_id) on delete cascade,
  staff_id    text not null references public.staff(staff_id) on delete cascade,
  branch_id   uuid not null references public.branches(id) on delete cascade,
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (staff_id, branch_id)
);

do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'staff_branch_assignments_one_primary_per_staff') then
    create unique index staff_branch_assignments_one_primary_per_staff
      on public.staff_branch_assignments(staff_id) where is_primary;
  end if;
end $$;

alter table public.staff add column if not exists primary_branch_id uuid references public.branches(id) on delete set null;

-- 3. Backfill one default branch per existing tenant.
insert into public.branches (tenant_id, name, code, is_active, is_default)
select t.tenant_id, t.hospital_name || ' - Main Campus', 'MAIN', true, true
from public.tenants t
where not exists (select 1 from public.branches b where b.tenant_id = t.tenant_id and b.is_default)
on conflict (tenant_id, (upper(code))) do nothing;

-- Resolve cases where MAIN existed but was not marked default.
update public.branches b
set is_default = true
where b.code = 'MAIN'
  and not exists (
    select 1 from public.branches d
    where d.tenant_id = b.tenant_id and d.is_default
  );

-- 4. Backfill staff assignments to the tenant default branch.
insert into public.staff_branch_assignments (tenant_id, staff_id, branch_id, is_primary)
select s.tenant_id, s.staff_id, coalesce(s.primary_branch_id, d.id), true
from public.staff s
join public.branches d on d.tenant_id = s.tenant_id and d.is_default
where s.tenant_id is not null
  and not exists (
    select 1 from public.staff_branch_assignments a
    where a.staff_id = s.staff_id and a.is_primary
  )
on conflict (staff_id, branch_id) do update set is_primary = true;

update public.staff s
set primary_branch_id = a.branch_id
from public.staff_branch_assignments a
where a.staff_id = s.staff_id and a.is_primary and s.primary_branch_id is null;

-- 5. Branch-aware columns on operational tables that exist in this deployment.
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
    'audit_logs', 'notifications'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and (select relkind from pg_class where oid = to_regclass('public.' || t)) = 'r' then
      execute format('alter table public.%I add column if not exists branch_id uuid references public.branches(id) on delete set null', t);
    end if;
  end loop;
end $$;

-- 6. RLS policies. Tenant isolation is enforced in the application query layer.
alter table public.branches enable row level security;
drop policy if exists "branches_select_authenticated" on public.branches;
create policy "branches_select_authenticated" on public.branches for select to authenticated using (true);
drop policy if exists "branches_insert_authenticated" on public.branches;
create policy "branches_insert_authenticated" on public.branches for insert to authenticated with check (true);
drop policy if exists "branches_update_authenticated" on public.branches;
create policy "branches_update_authenticated" on public.branches for update to authenticated using (true) with check (true);

alter table public.staff_branch_assignments enable row level security;
drop policy if exists "staff_branch_assignments_select_authenticated" on public.staff_branch_assignments;
create policy "staff_branch_assignments_select_authenticated" on public.staff_branch_assignments for select to authenticated using (true);
drop policy if exists "staff_branch_assignments_insert_authenticated" on public.staff_branch_assignments;
create policy "staff_branch_assignments_insert_authenticated" on public.staff_branch_assignments for insert to authenticated with check (true);
drop policy if exists "staff_branch_assignments_update_authenticated" on public.staff_branch_assignments;
create policy "staff_branch_assignments_update_authenticated" on public.staff_branch_assignments for update to authenticated using (true) with check (true);
drop policy if exists "staff_branch_assignments_delete_authenticated" on public.staff_branch_assignments;
create policy "staff_branch_assignments_delete_authenticated" on public.staff_branch_assignments for delete to authenticated using (true);

grant select, insert, update, delete on public.branches to authenticated;
grant select, insert, update, delete on public.staff_branch_assignments to authenticated;
