-- Two database users, neither the owner:
--   educrm_staff  serves staff screens. Row rules apply. It cannot read contacts at all.
--   educrm_sys    serves the gateway, sign-in and jobs.
create table teams (id int primary key, name text not null);
create table users (
  id int generated always as identity primary key, name text not null, email text not null unique, pass_hash text not null,
  role text not null check (role in ('counsellor','teamlead','manager','admin')), team_id int references teams, desk text,
  languages text[] not null default '{}', courses text[] not null default '{}',
  status text not null default 'active' check (status in ('active','paused','suspended')),
  absent boolean not null default false, lead_limit int not null default 40, last_login timestamptz);
create table devices (
  id int generated always as identity primary key, name text not null, fingerprint text not null unique,
  status text not null check (status in ('pending','active','removed')), expires_at timestamptz,
  last_user int references users, last_seen timestamptz);
create table sessions (
  token_hash text primary key, user_id int not null references users, device_id int not null references devices,
  created_at timestamptz not null default now(), last_seen timestamptz not null default now());

create sequence lead_ref start 2300;
create table leads (
  id int generated always as identity primary key, ref text not null unique default 'S-' || nextval('lead_ref'),
  name text not null, course text not null, intake text not null default 'July 2027', city text, languages text[] not null default '{}',
  source text not null, phone_mask text, email_mask text,
  stage text not null default 'New' check (stage in ('New','Contacted','Counselled','Applied','Offer','Enrolled','Lost')),
  furthest int not null default 0, lost_reason text,
  owner_id int references users, team_id int references teams, allocation_reason text,
  created_at timestamptz not null default now(),
  inquiry_at timestamptz not null default now(),      -- starts the seven-day contact clock
  ongoing_consent_at timestamptz,                     -- consent to contact after the clock ends
  under18 boolean not null default false, parent_consent_at timestamptz,
  opted_out_at timestamptz, erased_at timestamptz, delete_after timestamptz,
  first_reply_at timestamptz, reply_due_at timestamptz, passes int not null default 0,
  unanswered_since timestamptz, unanswered_topic text, last_contact_at timestamptz, last_contact text,
  merged_into int references leads, is_sample boolean not null default false, is_decoy boolean not null default false,
  link_hash text unique);
create index on leads (owner_id); create index on leads (team_id);

create table contact_vault (
  id int generated always as identity primary key, lead_id int not null references leads on delete cascade,
  kind text not null check (kind in ('phone','email')), cipher bytea not null, keyed_hash text not null, unique (lead_id, kind));
create index on contact_vault (keyed_hash);

create table events (
  id bigint generated always as identity primary key, lead_id int not null references leads on delete cascade,
  channel text not null check (channel in ('call','whatsapp','sms','email','webchat','video','walkin','website','system')),
  direction text not null check (direction in ('in','out','none')), at timestamptz not null default now(),
  title text not null, body text not null default '', provider_id text, simulated boolean not null default false,
  actor int references users, unique (channel, provider_id));
create index on events (lead_id, at desc);

create table consents (
  id int generated always as identity primary key, lead_id int not null references leads on delete cascade,
  kind text not null check (kind in ('data','telecom','ongoing','parent')), granted boolean not null,
  version text not null, wording text not null, proof text not null, at timestamptz not null default now());
create table followups (
  id int generated always as identity primary key, lead_id int not null references leads on delete cascade,
  due_at timestamptz not null, what text not null, done_at timestamptz);
create table calls (
  id text primary key, lead_id int not null references leads on delete cascade, user_id int not null references users,
  started_at timestamptz not null default now(), ended_at timestamptz, transcript jsonb, draft jsonb, confirmed_at timestamptz);
create table inbox (
  id int generated always as identity primary key, channel text not null, title text not null, sender_mask text not null,
  sender_kind text, sender_cipher bytea, body text not null default '', at timestamptz not null default now(), done_at timestamptz, provider_id text, unique (channel, provider_id));
create table reveals (
  id int generated always as identity primary key, lead_id int not null references leads on delete cascade,
  asked_by int not null references users, reason text not null, asked_at timestamptz not null default now(),
  first_by int references users, second_by int references users, declined_by int references users,
  usable_until timestamptz, opened_at timestamptz,
  check (first_by <> asked_by and second_by <> asked_by and first_by <> second_by),
  check (usable_until is null or (first_by is not null and second_by is not null)));
create table duplicates (
  id int generated always as identity primary key, a int not null references leads on delete cascade, b int not null references leads on delete cascade,
  status text not null default 'open' check (status in ('open','merged','separate')), decided_at timestamptz, undo jsonb);

create table views (id bigint generated always as identity primary key, user_id int not null references users, device_id int, lead_id int not null references leads on delete cascade, at timestamptz not null default now());
create index on views (user_id, at desc);
create table alerts (
  id int generated always as identity primary key, kind text not null, title text not null, detail text not null,
  user_id int references users, device_name text, at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open','cleared','incident')), finding text, decided_by int references users, decided_at timestamptz);
create table rights_requests (
  id int generated always as identity primary key, lead_id int not null references leads on delete cascade, kind text not null,
  detail text not null default '', at timestamptz not null default now(), due_at timestamptz not null default now() + interval '90 days', done_at timestamptz);
create table spend (source text primary key, amount int not null);
create table courses (name text primary key, length text, total_fee int, first_payment int, eligibility text, checked_on date);

-- Audit log. Rows can only be added, only through audit(), and each carries a hash of the one before.
create table audit_log (
  id bigint generated always as identity (start 20001) primary key, at timestamptz not null, actor text not null, device text not null,
  ip text not null, action text not null, lead_ref text, result text not null, prev_hash text not null, hash text not null);
create function audit_hash(prev text, id bigint, at timestamptz, actor text, device text, ip text, action text, lead_ref text, result text)
returns text language sql stable set timezone = 'UTC' as $$
  select encode(sha256(convert_to(jsonb_build_array(prev, id, at::text, actor, device, ip, action, lead_ref, result)::text, 'UTF8')), 'hex') $$;
create function audit(p_actor text, p_device text, p_ip text, p_action text, p_ref text, p_result text) returns bigint
language plpgsql security definer set search_path = public as $$
declare prev text; rid bigint; t timestamptz;
begin
  perform pg_advisory_xact_lock(7001);
  t := clock_timestamp();
  select hash into prev from audit_log order by id desc limit 1;
  prev := coalesce(prev, 'start');
  rid := nextval(pg_get_serial_sequence('audit_log', 'id'));
  insert into audit_log overriding system value
    values (rid, t, p_actor, p_device, p_ip, p_action, p_ref, p_result, prev, audit_hash(prev, rid, t, p_actor, p_device, p_ip, p_action, p_ref, p_result));
  return rid;
end $$;
-- Returns the first entry that does not add up, or null when the chain is whole.
create function audit_check() returns bigint language sql stable security definer set search_path = public as $$
  select min(id) from (select *, lag(hash, 1, 'start') over (order by id) as want from audit_log) x
  where prev_hash <> want or hash <> audit_hash(prev_hash, id, at, actor, device, ip, action, lead_ref, result) $$;
create function audit_frozen() returns trigger language plpgsql as $$ begin raise exception 'The audit log cannot be changed'; end $$;
create trigger audit_no_change before update or delete on audit_log for each row execute function audit_frozen();
create trigger audit_no_truncate before truncate on audit_log for each statement execute function audit_frozen();
revoke execute on function audit(text,text,text,text,text,text), audit_check() from public;

-- Who is asking. Set for each request inside its own transaction.
create function me() returns int language sql stable as $$ select nullif(current_setting('app.uid', true), '')::int $$;
create function my_role() returns text language sql stable as $$ select coalesce(current_setting('app.role', true), '') $$;
create function my_team() returns int language sql stable as $$ select nullif(current_setting('app.team', true), '')::int $$;

alter table leads enable row level security;
create policy sys_all on leads to educrm_sys using (true) with check (true);
create policy staff_rows on leads to educrm_staff
  using (erased_at is null and merged_into is null and ((my_role() = 'counsellor' and owner_id = me()) or (my_role() = 'teamlead' and team_id = my_team()) or my_role() = 'manager'))
  with check ((my_role() = 'counsellor' and owner_id = me()) or (my_role() = 'teamlead' and team_id = my_team()) or my_role() = 'manager');
do $$ declare t text; begin
  foreach t in array array['events','consents','followups','calls','reveals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy sys_all on %I to educrm_sys using (true) with check (true)', t);
    execute format('create policy staff_rows on %I to educrm_staff using (exists (select 1 from leads l where l.id = lead_id)) with check (exists (select 1 from leads l where l.id = lead_id))', t);
  end loop; end $$;

grant usage on schema public to educrm_staff, educrm_sys;
grant select, insert, update, delete on all tables in schema public to educrm_sys;
grant usage on all sequences in schema public to educrm_sys;
revoke all on audit_log from educrm_sys;
grant select on audit_log to educrm_sys;
grant execute on function audit(text,text,text,text,text,text), audit_check() to educrm_sys;

-- Staff screens: read what the row rules allow, never the vault, and never which leads are decoys.
do $$ declare cols text; begin
  select string_agg(quote_ident(column_name), ',') into cols from information_schema.columns
    where table_schema = 'public' and table_name = 'leads' and column_name not in ('is_decoy', 'link_hash');
  execute 'grant select (' || cols || ') on leads to educrm_staff'; end $$;
grant update (stage, furthest, lost_reason, owner_id, allocation_reason, opted_out_at, last_contact_at, last_contact, first_reply_at, reply_due_at, unanswered_since, unanswered_topic) on leads to educrm_staff;
grant select, insert on events, followups, reveals to educrm_staff;
grant select on consents, calls, courses, teams to educrm_staff;
grant update (done_at) on followups to educrm_staff;
grant select (id, name, role, team_id, desk, languages, courses, status, absent, lead_limit) on users to educrm_staff;
grant usage on all sequences in schema public to educrm_staff;
