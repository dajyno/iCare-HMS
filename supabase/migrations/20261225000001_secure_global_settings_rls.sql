-- ============================================================
-- Secure global_settings with tenant-scoped RLS.
--
-- Previously RLS was disabled on this table so tenant isolation relied on
-- the frontend query proxy. That is not a security boundary: the public
-- anon key could read every tenant's settings, and authenticated users
-- could write rows for other tenants.
--
-- Idempotent: safe to re-run.
-- Requires: 20261217000001_add_branch_management.sql
--           (global_settings.tenant_id + composite PK)
-- ============================================================

-- Resolve the tenant of the signed-in auth user. SECURITY DEFINER avoids
-- depending on the caller's RLS visibility into public.users.
create or replace function public.current_user_tenant_id()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select u.tenant_id
  from public.users u
  where auth.uid() is not null
    and u.id = auth.uid()
  limit 1;
$$;

revoke all on function public.current_user_tenant_id() from public;
grant execute on function public.current_user_tenant_id() to authenticated;

alter table public.global_settings enable row level security;

-- Remove any legacy policies, including the original USING (true) ones.
drop policy if exists "authenticated read global_settings" on public.global_settings;
drop policy if exists "authenticated insert global_settings" on public.global_settings;
drop policy if exists "authenticated update global_settings" on public.global_settings;
drop policy if exists "global_settings_select_own_tenant" on public.global_settings;
drop policy if exists "global_settings_insert_own_tenant" on public.global_settings;
drop policy if exists "global_settings_update_own_tenant" on public.global_settings;

create policy "global_settings_select_own_tenant" on public.global_settings
  for select to authenticated
  using (tenant_id = public.current_user_tenant_id());

create policy "global_settings_insert_own_tenant" on public.global_settings
  for insert to authenticated
  with check (tenant_id = public.current_user_tenant_id());

create policy "global_settings_update_own_tenant" on public.global_settings
  for update to authenticated
  using (tenant_id = public.current_user_tenant_id())
  with check (tenant_id = public.current_user_tenant_id());

-- Global settings are not public pre-login data. Authenticated users may
-- read/upsert only their own tenant's row. Platform admin provisioning and
-- tenant deletion continue to use the service role, which bypasses RLS.
revoke all on table public.global_settings from anon, authenticated;
grant select, insert, update on table public.global_settings to authenticated;
grant select, insert, update, delete on table public.global_settings to service_role;
