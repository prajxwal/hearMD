-- Live DB had WITH CHECK (true): anyone, even signed out, could create a doctor row for any user_id
drop policy if exists "Users can insert own doctor profile" on doctors;
create policy "Users can insert own doctor profile" on doctors for insert with check (auth.uid() = user_id);
