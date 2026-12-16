-- ============================================================
-- iCare HIMS - Messaging recipient visibility backfill
-- Some staff were linked to auth users before tenant_id was written
-- to public.users. Copy the tenant from the linked staff record so
-- tenant-scoped user queries (messaging, seat counts, etc.) find them.
-- Safe to re-run.
-- ============================================================

update public.users u
set tenant_id = s.tenant_id
from public.staff s
where s.auth_user_id = u.id
  and s.tenant_id is not null
  and (u.tenant_id is null or u.tenant_id <> s.tenant_id);
