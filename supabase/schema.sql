-- hearMD Database Schema
-- Run these commands in Supabase SQL Editor

-- Enable Row Level Security
ALTER TABLE IF EXISTS doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS consultations ENABLE ROW LEVEL SECURITY;

-- Drop existing tables (be careful in production!)
DROP TABLE IF EXISTS consultations CASCADE;
DROP TABLE IF EXISTS patients CASCADE;
DROP TABLE IF EXISTS doctors CASCADE;

-- Doctors Table
CREATE TABLE doctors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) > 0 AND char_length(full_name) <= 200),
    email TEXT,
    registration_number TEXT NOT NULL CHECK (char_length(trim(registration_number)) > 0 AND char_length(registration_number) <= 100),
    specialization TEXT NOT NULL CHECK (char_length(trim(specialization)) > 0 AND char_length(specialization) <= 200),
    clinic_name TEXT CHECK (clinic_name IS NULL OR char_length(clinic_name) <= 300),
    clinic_address TEXT CHECK (clinic_address IS NULL OR char_length(clinic_address) <= 500),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id),
    UNIQUE(registration_number)
);

-- Patients Table
-- DB assigns patient numbers: clients can't see other doctors' patients (RLS), so they can't pick the next one
CREATE SEQUENCE patient_number_seq;
CREATE TABLE patients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_number TEXT UNIQUE DEFAULT 'P-' || lpad(nextval('patient_number_seq')::text, 4, '0'),
    name TEXT NOT NULL CHECK (char_length(trim(name)) > 0 AND char_length(name) <= 200),
    age INTEGER NOT NULL CHECK (age >= 0 AND age <= 150),
    gender TEXT NOT NULL CHECK (gender IN ('Male', 'Female', 'Other')),
    dob DATE,
    phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 15),
    created_by UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Consultations Table
CREATE TABLE consultations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
    consent_logged BOOLEAN DEFAULT false,
    status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'recording', 'completed')),
    transcript TEXT,
    chief_complaint TEXT CHECK (chief_complaint IS NULL OR char_length(chief_complaint) <= 500),
    history_of_present_illness JSONB DEFAULT '[]'::jsonb,
    past_medical_history JSONB DEFAULT '[]'::jsonb,
    examination JSONB DEFAULT '[]'::jsonb,
    diagnosis TEXT CHECK (diagnosis IS NULL OR char_length(diagnosis) <= 500),
    prescription JSONB DEFAULT '[]'::jsonb,
    instructions TEXT CHECK (instructions IS NULL OR char_length(instructions) <= 2000),
    agent_output JSONB DEFAULT NULL,
    agent_thread_id TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultations ENABLE ROW LEVEL SECURITY;

-- Helper: the signed-in user's doctor id (security definer so policies don't recurse through doctors RLS)
create schema if not exists private; -- not exposed over the REST API
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.current_doctor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
    select id from public.doctors where user_id = (select auth.uid())
$$;
revoke all on function private.current_doctor_id() from public, anon;
grant execute on function private.current_doctor_id() to authenticated;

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
    for select to authenticated using (created_by = (select private.current_doctor_id()));
create policy "Doctors can insert patients" on public.patients
    for insert to authenticated with check (created_by = (select private.current_doctor_id()));
create policy "Doctors can update own patients" on public.patients
    for update to authenticated
    using (created_by = (select private.current_doctor_id()))
    with check (created_by = (select private.current_doctor_id()));
create policy "Doctors can delete own patients" on public.patients
    for delete to authenticated using (created_by = (select private.current_doctor_id()));

-- consultations: own doctor_id AND a patient of that same doctor
drop policy if exists "Doctors can view own consultations" on public.consultations;
drop policy if exists "Doctors can insert consultations" on public.consultations;
drop policy if exists "Doctors can update own consultations" on public.consultations;
drop policy if exists "Doctors can delete own consultations" on public.consultations;
create policy "Doctors can view own consultations" on public.consultations
    for select to authenticated using (doctor_id = (select private.current_doctor_id()));
create policy "Doctors can insert consultations" on public.consultations
    for insert to authenticated
    with check (
        doctor_id = (select private.current_doctor_id())
        and patient_id in (select id from public.patients where created_by = (select private.current_doctor_id()))
    );
create policy "Doctors can update own consultations" on public.consultations
    for update to authenticated
    using (doctor_id = (select private.current_doctor_id()))
    with check (
        doctor_id = (select private.current_doctor_id())
        and patient_id in (select id from public.patients where created_by = (select private.current_doctor_id()))
    );
create policy "Doctors can delete own consultations" on public.consultations
    for delete to authenticated using (doctor_id = (select private.current_doctor_id()));

-- Grants: anon never touches these tables; nobody needs TRUNCATE/TRIGGER/REFERENCES via the API
revoke all on public.doctors, public.patients, public.consultations from anon;
revoke truncate, trigger, references on public.doctors, public.patients, public.consultations from authenticated;

-- Indexes (match the list queries: owner + newest first)
create index idx_patients_created_by_created_at on public.patients (created_by, created_at desc);
create index idx_consultations_doctor_id_created_at on public.consultations (doctor_id, created_at desc);
create index idx_consultations_patient_id on public.consultations (patient_id);
create index idx_consultations_created_at on public.consultations (created_at desc);
