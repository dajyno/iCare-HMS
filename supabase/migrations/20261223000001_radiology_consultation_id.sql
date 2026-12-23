-- ============================================================
-- Add consultation_id column to radiology_requests
--
-- Mirrors prescriptions.consultation_id and lab_requests.consultation_id
-- so radiology requests created from ConsultationWorkspace are linked to
-- their originating consultation and queries filtering/selecting
-- consultation_id succeed.
-- ============================================================

alter table public.radiology_requests
  add column if not exists consultation_id uuid references public.consultations(id);

create index if not exists idx_radiology_requests_consultation_id
  on public.radiology_requests (consultation_id);
