-- Split the old `Administrator` role into a distinct, selectable `Admin` role.
-- `HospitalAdmin` remains the senior administrative role and is unchanged.

-- 1. Migrate existing users to the new role name.
update public.users
set role = 'Admin'
where role = 'Administrator';

-- 2. Update the role CHECK constraint to match the application role set.
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check
  check (role in (
    'SuperAdmin','HospitalAdmin','ChiefMedicalOfficer',
    'Doctor','Nurse','LabTechnician','Pharmacist','Radiologist',
    'Accountant','FrontDesk','Admin'
  ));

-- 3. Migrate saved RBAC matrices (global_settings.settings->'rbacMatrix').
do $$
begin
  if to_regclass('public.global_settings') is null then
    return;
  end if;

  update public.global_settings
  set settings = jsonb_set(
    settings,
    '{rbacMatrix,Admin}',
    settings -> 'rbacMatrix' -> 'Administrator'
  )
  where settings -> 'rbacMatrix' ? 'Administrator'
    and not (settings -> 'rbacMatrix' ? 'Admin');

  update public.global_settings
  set settings = jsonb_set(
    settings,
    '{rbacMatrix}',
    (settings -> 'rbacMatrix') - 'Administrator'
  )
  where settings -> 'rbacMatrix' ? 'Administrator';
end $$;

-- Note: legacy auth.users.raw_user_meta_data->>'role' = 'Administrator' is
-- normalized to 'Admin' at sign-in by the application until metadata refreshes.
