-- RLS hardening + index cleanup
--
-- 1. A consultation could point at ANOTHER doctor's patient: the insert/update checks only looked at
--    doctor_id. The agent (service role) then loaded that patient's details and history into the
--    attacker's referral letter. Require the patient to belong to the same doctor.
-- 2. Policies applied to every role (incl. anon) and re-ran auth.uid() per row. Scope them to
--    `authenticated` and wrap auth.uid() in a subselect so Postgres evaluates it once per query.
-- 3. anon/authenticated held TRUNCATE/TRIGGER/REFERENCES (not covered by RLS). anon needs nothing.
-- 4. Indexes: match the list queries (owner + newest first); drop duplicates of unique indexes and a
--    btree on name that can't serve the '%term%' searches.

-- Helper: the signed-in user's doctor id (security definer so policies don't recurse through doctors RLS)
create or replace function public.current_doctor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
    select id from public.doctors where user_id = (select auth.uid())
$$;
revoke all on function public.current_doctor_id() from public, anon;
grant execute on function public.current_doctor_id() to authenticated;

-- doctors
drop policy if exists "Users can view own doctor profile" on public.doctors;
drop policy if exists "Users can insert own doctor profile" on public.doctors;
drop policy if exists "Users can update own doctor profile" on public.doctors;
create policy "Users can view own doctor profile" on public.doctors
    for select to authenticated using (user_id = (select auth.uid()));
create policy "Users can insert own doctor profile" on public.doctors
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Users can update own doctor profile" on public.doctors
    for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- patients
drop policy if exists "Doctors can view own patients" on public.patients;
drop policy if exists "Doctors can insert patients" on public.patients;
drop policy if exists "Doctors can update own patients" on public.patients;
drop policy if exists "Doctors can delete own patients" on public.patients;
create policy "Doctors can view own patients" on public.patients
    for select to authenticated using (created_by = (select public.current_doctor_id()));
create policy "Doctors can insert patients" on public.patients
    for insert to authenticated with check (created_by = (select public.current_doctor_id()));
create policy "Doctors can update own patients" on public.patients
    for update to authenticated
    using (created_by = (select public.current_doctor_id()))
    with check (created_by = (select public.current_doctor_id()));
create policy "Doctors can delete own patients" on public.patients
    for delete to authenticated using (created_by = (select public.current_doctor_id()));

-- consultations: own doctor_id AND a patient of that same doctor
drop policy if exists "Doctors can view own consultations" on public.consultations;
drop policy if exists "Doctors can insert consultations" on public.consultations;
drop policy if exists "Doctors can update own consultations" on public.consultations;
drop policy if exists "Doctors can delete own consultations" on public.consultations;
create policy "Doctors can view own consultations" on public.consultations
    for select to authenticated using (doctor_id = (select public.current_doctor_id()));
create policy "Doctors can insert consultations" on public.consultations
    for insert to authenticated
    with check (
        doctor_id = (select public.current_doctor_id())
        and patient_id in (select id from public.patients where created_by = (select public.current_doctor_id()))
    );
create policy "Doctors can update own consultations" on public.consultations
    for update to authenticated
    using (doctor_id = (select public.current_doctor_id()))
    with check (
        doctor_id = (select public.current_doctor_id())
        and patient_id in (select id from public.patients where created_by = (select public.current_doctor_id()))
    );
create policy "Doctors can delete own consultations" on public.consultations
    for delete to authenticated using (doctor_id = (select public.current_doctor_id()));

-- Grants: anon never touches these tables; nobody needs TRUNCATE/TRIGGER/REFERENCES via the API
revoke all on public.doctors, public.patients, public.consultations from anon;
revoke truncate, trigger, references on public.doctors, public.patients, public.consultations from authenticated;

-- Indexes
drop index if exists public.idx_doctors_user_id;          -- duplicate of doctors_user_id_key
drop index if exists public.idx_patients_patient_number;  -- duplicate of patients_patient_number_key
drop index if exists public.idx_patients_name;            -- btree can't serve ilike '%term%'
drop index if exists public.idx_patients_created_by;
drop index if exists public.idx_consultations_doctor_id;
create index if not exists idx_patients_created_by_created_at on public.patients (created_by, created_at desc);
create index if not exists idx_consultations_doctor_id_created_at on public.consultations (doctor_id, created_at desc);

-- Keep the helper out of the REST API (exposed schemas get /rpc endpoints)
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
alter function public.current_doctor_id() set schema private;
