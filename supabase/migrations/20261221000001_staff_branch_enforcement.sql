-- ============================================================
-- Staff branch enforcement.
-- Idempotent: safe to re-run.
-- Requires: 20261217000001_add_branch_management.sql
--           20261218000001_operational_branch_scope.sql
-- ============================================================

-- Resolve the staff row for the current auth user. Authentication is still
-- owned by Supabase Auth; this only maps auth.uid() to the HR staff record.
create or replace function public.current_staff_id()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select s.staff_id
  from public.staff s
  where auth.uid() is not null
    and (
      s.auth_user_id = auth.uid()
      or (s.email is not null and lower(s.email) = lower(coalesce(auth.jwt()->>'email', '')))
    )
  order by case when s.auth_user_id = auth.uid() then 0 else 1 end
  limit 1;
$$;

-- All branches the current user may work in: primary branch plus explicit
-- additional assignments. SECURITY DEFINER avoids needing SELECT access to the
-- staff tables from every client.
create or replace function public.current_staff_branch_ids()
returns setof uuid
language sql
security definer
stable
set search_path = public
as $$
  select distinct x.branch_id
  from public.staff s
  left join public.staff_branch_assignments a on a.staff_id = s.staff_id
  cross join lateral (values (s.primary_branch_id), (a.branch_id)) as x(branch_id)
  where auth.uid() is not null
    and (
      s.auth_user_id = auth.uid()
      or (s.email is not null and lower(s.email) = lower(coalesce(auth.jwt()->>'email', '')))
    )
    and x.branch_id is not null;
$$;

create or replace function public.current_user_can_view_all_branches()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    exists (
      select 1
      from public.users u
      where u.id = auth.uid()
        and lower(u.role::text) in ('superadmin', 'hospitaladmin', 'chiefmedicalofficer')
    )
    or lower(coalesce(auth.jwt()->>'email', '')) = 'admin@icare.com'
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in
      ('superadmin', 'hospitaladmin', 'chiefmedicalofficer');
$$;

create or replace function public.current_user_can_write_branch(p_branch_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select public.current_user_can_view_all_branches()
    or (
      p_branch_id is not null
      and p_branch_id in (select public.current_staff_branch_ids())
    );
$$;

grant execute on function public.current_staff_id() to authenticated;
grant execute on function public.current_staff_branch_ids() to authenticated;
grant execute on function public.current_user_can_view_all_branches() to authenticated;
grant execute on function public.current_user_can_write_branch(uuid) to authenticated;

-- Restrictive RLS: these are ANDed with existing permissive tenant policies,
-- so a staff member cannot read or write rows outside their assigned branches
-- even if they call the REST API directly.
do $$
declare
  t text;
  policy_name text;
  allow_name text;
  v_rls boolean;
begin
  foreach t in array array[
    'patients', 'appointments', 'consultations', 'vital_signs',
    'prescriptions', 'prescription_items', 'lab_tests', 'lab_requests',
    'lab_results', 'invoices', 'invoice_items', 'payments',
    'suppliers', 'purchase_orders', 'purchase_order_items',
    'wards', 'beds', 'admissions', 'discharges',
    'radiology_categories', 'radiology_exams', 'radiology_requests',
    'radiology_results', 'audit_logs', 'notifications',
    'accounting_income', 'accounting_expenses', 'bank_accounts',
    'reconciliation_sessions', 'reconciliation_entries',
    'inpatient_vitals', 'inpatient_medication_schedules',
    'inpatient_fluid_entries', 'inpatient_clinical_notes',
    'messages', 'message_conversations', 'message_participants',
    'branch_inventory'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and exists (
         select 1
         from information_schema.columns
         where table_schema = 'public'
           and table_name = t
           and column_name = 'branch_id'
       )
    then
      select relrowsecurity into v_rls
      from pg_class
      where oid = to_regclass('public.' || t);

      execute format('alter table public.%I enable row level security', t);

      -- Tables that previously had RLS disabled had no policies at all.
      -- Add a neutral permissive policy so the restrictive policy has
      -- something to AND with.
      if coalesce(v_rls, false) = false then
        allow_name := 'branch_scope_allow_authenticated_' || t;
        execute format('drop policy if exists %I on public.%I', allow_name, t);
        execute format(
          'create policy %I on public.%I for all to authenticated using (true) with check (true)',
          allow_name,
          t
        );
      end if;

      policy_name := 'branch_assignment_scope_' || t;
      execute format('drop policy if exists %I on public.%I', policy_name, t);
      execute format($policy$
        create policy %I on public.%I as restrictive for all to authenticated
        using (
          public.current_user_can_view_all_branches()
          or branch_id in (select public.current_staff_branch_ids())
        )
        with check (
          public.current_user_can_view_all_branches()
          or branch_id in (select public.current_staff_branch_ids())
        )
      $policy$, policy_name, t);
    end if;
  end loop;
end $$;

-- Stock RPCs are SECURITY DEFINER, so they need their own assignment check.
create or replace function public.adjust_branch_medication_stock(
  p_tenant_id text,
  p_branch_id uuid,
  p_medication_id uuid,
  p_quantity_delta integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_qty integer;
begin
  if not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.tenant_id = p_tenant_id
  ) then
    raise exception 'Branch does not belong to tenant';
  end if;

  if not public.current_user_can_write_branch(p_branch_id) then
    raise exception 'You are not assigned to this branch';
  end if;

  insert into public.branch_inventory (tenant_id, branch_id, medication_id, quantity, reorder_level)
  values (p_tenant_id, p_branch_id, p_medication_id, greatest(p_quantity_delta, 0), 0)
  on conflict (branch_id, medication_id) do update
    set quantity = greatest(public.branch_inventory.quantity + p_quantity_delta, 0),
        updated_at = now()
  returning quantity into v_qty;
  return v_qty;
end;
$$;

create or replace function public.set_branch_medication_stock(
  p_tenant_id text,
  p_branch_id uuid,
  p_medication_id uuid,
  p_quantity integer,
  p_reorder_level integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.tenant_id = p_tenant_id
  ) then
    raise exception 'Branch does not belong to tenant';
  end if;

  if not public.current_user_can_write_branch(p_branch_id) then
    raise exception 'You are not assigned to this branch';
  end if;

  insert into public.branch_inventory (tenant_id, branch_id, medication_id, quantity, reorder_level)
  values (
    p_tenant_id,
    p_branch_id,
    p_medication_id,
    greatest(coalesce(p_quantity, 0), 0),
    greatest(coalesce(p_reorder_level, 0), 0)
  )
  on conflict (branch_id, medication_id) do update
    set quantity = greatest(coalesce(p_quantity, 0), 0),
        reorder_level = case
          when p_reorder_level is null then public.branch_inventory.reorder_level
          else greatest(p_reorder_level, 0)
        end,
        updated_at = now();
end;
$$;

grant execute on function public.adjust_branch_medication_stock(text, uuid, uuid, integer) to authenticated;
grant execute on function public.set_branch_medication_stock(text, uuid, uuid, integer, integer) to authenticated;
