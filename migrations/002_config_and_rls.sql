-- Grading scale: UGC unified scale from the CSTU ICT curriculum (applied to the score out of 100)
insert into grading_scale (min_score, grade, grade_point) values
  (80,'A+',4.00),(75,'A',3.75),(70,'A-',3.50),(65,'B+',3.25),(60,'B',3.00),
  (55,'B-',2.75),(50,'C+',2.50),(45,'C',2.25),(40,'D',2.00),(0,'F',0.00);

-- Attendance marks out of 30 (university table out of 10, multiplied by 3). CONFIRM with supervisor.
insert into attendance_scale (min_percent, marks) values
  (90,30),(85,27),(80,24),(75,21),(70,18),(65,15),(60,12),(0,0);

-- Row-level security on every table, with NO policies: Supabase's public API roles
-- (anon / authenticated) can read nothing. Only the backend connection (table owner /
-- postgres role) can access data, and it enforces roles in Express middleware.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon, authenticated;
    revoke all on all sequences in schema public from anon, authenticated;
    revoke all on all functions in schema public from anon, authenticated;
  end if;
end $$;
