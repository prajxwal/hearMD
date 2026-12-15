-- DB assigns patient numbers: clients can't see other doctors' patients (RLS), so they can't pick the next one
create sequence if not exists patient_number_seq;
select setval('patient_number_seq', coalesce((select max(substring(patient_number from 3)::int) from patients where patient_number ~ '^P-[0-9]+$'), 0) + 1, false);
alter table patients alter column patient_number set default 'P-' || lpad(nextval('patient_number_seq')::text, 4, '0');
