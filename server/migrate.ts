// Runs once per start with the owner password: creates the schema and sample data if the database is empty.
// node server/migrate.ts --reset   wipes everything and seeds again, so sample dates are fresh.
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { env, secret } from './config.ts'
import { seed, seedTimes, start } from './seed.ts'
import { universities } from './unisetup.ts'
const db = new pg.Client({ host: env.DB_HOST ?? 'db', port: Number(env.DB_PORT ?? 5432), database: 'educrm', user: 'educrm_owner', password: readFileSync((env.OWNER_DIR ?? '/run/owner') + '/db_owner', 'utf8').trim() })
await db.connect()
if (process.argv.includes('--reset')) { await db.query('drop schema public cascade; create schema public'); console.log('Old data removed.') }
const has = (await db.query(`select to_regclass('public.leads') t`)).rows[0].t
for (const u of ['staff', 'sys']) {
  const found = (await db.query('select 1 from pg_roles where rolname=$1', [`educrm_${u}`])).rowCount
  await db.query(`${found ? 'alter' : 'create'} role educrm_${u} login password '${secret(`db_${u}`).replace(/[^0-9a-f]/g, '')}'`)
}
if (!has) {
  await db.query('begin')
  await db.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  if (env.SAMPLE_DATA === 'false') await start(db); else await seed(db)
  await db.query('commit')
  console.log(env.SAMPLE_DATA === 'false' ? 'Database created, empty and ready for real students.' : 'Database created with sample data.')
} else console.log('Database is already set up.')
// Additions for databases made by an earlier version. Safe to repeat.
await db.query(`alter table events add column if not exists delivery text; alter table events add column if not exists delivery_note text;
  create table if not exists mail_cursor (mailbox text primary key, validity text not null, uid bigint not null);
  grant select, insert, update on mail_cursor to educrm_sys;
  alter table users add column if not exists temp_pass boolean not null default false; alter table users add column if not exists phone_cipher bytea; alter table users add column if not exists phone_mask text;
  alter table calls add column if not exists provider_id text; alter table calls add column if not exists state text; alter table calls add column if not exists seconds int;
  create table if not exists links (hash text primary key, lead_id int not null references leads on delete cascade, at timestamptz not null default now());
  create table if not exists leave (user_id int not null references users, day date not null, primary key (user_id, day));
  create table if not exists backups (id int generated always as identity primary key, at timestamptz not null default now(), file text not null, ok boolean not null, detail text not null);
  create table if not exists documents (id int generated always as identity primary key, lead_id int not null references leads on delete cascade, kind text not null,
    status text not null default 'asked' check (status in ('asked','again','received','checked')), file bytea, mime text, note text, asked_at timestamptz not null default now(), reminded_at timestamptz, uploaded_at timestamptz, checked_by int references users, unique (lead_id, kind));
  alter table documents enable row level security;
  drop policy if exists sys_all on documents; create policy sys_all on documents to educrm_sys using (true) with check (true);
  drop policy if exists staff_rows on documents; create policy staff_rows on documents to educrm_staff using (exists (select 1 from leads l where l.id = lead_id));
  grant select, insert, update, delete on links, leave, documents to educrm_sys; grant select on backups to educrm_sys; grant usage on all sequences in schema public to educrm_sys;
  alter table documents add column if not exists ai_told boolean not null default false;
  create table if not exists ai_settings (feature text primary key, enabled boolean not null);
  create table if not exists ai_use (id bigint generated always as identity primary key, at timestamptz not null default now(), feature text not null, user_id int references users, lead_ref text, model text not null,
    ok boolean not null default false, ms int, tokens_in int, tokens_out int, cost numeric);
  create index if not exists ai_use_at on ai_use (at);
  grant select, insert, update on ai_settings, ai_use to educrm_sys; grant usage on all sequences in schema public to educrm_sys;
  create table if not exists applications (id int generated always as identity primary key, lead_id int not null unique references leads on delete cascade, answers bytea not null, status text not null default 'draft' check (status in ('draft','sent','returned')), note text, updated_at timestamptz not null default now(), submitted_at timestamptz);
  create table if not exists payments (id int generated always as identity primary key, lead_id int references leads on delete set null, purpose text not null, amount int not null check (amount > 0), status text not null default 'due' check (status in ('due','paid','cancelled')), due_on date not null,
    provider_id text unique, url text, simulated boolean not null default false, method text, paid_at timestamptz, opened_at timestamptz, checked_at timestamptz, created_by int references users, created_at timestamptz not null default now());
  create index if not exists payments_lead on payments (lead_id);
  create table if not exists slots (id int generated always as identity primary key, team_id int not null references teams, kind text not null, starts_at timestamptz not null, minutes int not null, places int not null, place text not null default '', created_by int references users, cancelled_at timestamptz);
  create unique index if not exists slots_once on slots (team_id, kind, starts_at) where cancelled_at is null;
  create table if not exists bookings (id int generated always as identity primary key, slot_id int not null references slots, lead_id int not null references leads on delete cascade, status text not null default 'booked' check (status in ('booked','cancelled','came')), code text not null unique, followup_id int references followups on delete set null, reminded_at timestamptz, came_at timestamptz, created_at timestamptz not null default now(), unique (slot_id, lead_id));
  create table if not exists sequences (key text primary key, steps jsonb not null, enabled_at timestamptz);
  create table if not exists sequence_runs (id int generated always as identity primary key, sequence text not null references sequences, lead_id int not null references leads on delete cascade, ref int not null default 0, began timestamptz not null, step int not null, next_at timestamptz, state text not null default 'on', why text, sent_at timestamptz, created_at timestamptz not null default now(), unique (sequence, lead_id, ref, began));
  create table if not exists agents (id int generated always as identity primary key, name text not null, code text not null unique, rate int not null, active boolean not null default true, key_hash text unique, created_at timestamptz not null default now());
  create table if not exists agent_payouts (id int generated always as identity primary key, agent_id int not null references agents, amount int not null check (amount > 0), note text not null, by_user int references users, at timestamptz not null default now());
  create table if not exists ad_leads (id text primary key, at timestamptz not null default now(), tries int not null default 0, next_at timestamptz, done_at timestamptz);
  alter table leads add column if not exists agent_id int references agents; alter table leads add column if not exists agent_rate int; grant select (agent_id) on leads to educrm_staff;
  do $$ begin if not exists (select 1 from information_schema.columns where table_name='courses' and column_name='seats') then
    alter table courses add column seats int;
    -- Sample figures for sample data only. A real course starts with no limit until the manager sets one.
    if exists (select 1 from leads where is_sample) then update courses set seats = case name when 'MBA' then 60 when 'BBA' then 60 when 'BCA' then 40 when 'BA Economics' then 30 end; end if; end if; end $$;
  do $$ declare t text; begin foreach t in array array['applications','payments','bookings'] loop execute format('alter table %I enable row level security', t); execute format('drop policy if exists sys_all on %I', t); execute format('create policy sys_all on %I to educrm_sys using (true) with check (true)', t); end loop;
    foreach t in array array['payments','bookings'] loop execute format('drop policy if exists staff_rows on %I', t); execute format('create policy staff_rows on %I to educrm_staff using (exists (select 1 from leads l where l.id = lead_id))', t); end loop; end $$;
  grant select, insert, update, delete on applications, payments, slots, bookings, sequences, sequence_runs, agents, agent_payouts, ad_leads to educrm_sys; grant usage on all sequences in schema public to educrm_sys;
  grant select (id, lead_id, purpose, amount, status, due_on, paid_at, method, simulated) on payments to educrm_staff; grant select (id, slot_id, lead_id, status) on bookings to educrm_staff;
  grant select (id, lead_id, kind, status, mime, note, uploaded_at) on documents to educrm_staff;
  create table if not exists settings (key text primary key, value text not null); grant select, insert, update on settings to educrm_sys;
  alter table courses add column if not exists open boolean not null default true; alter table payments add column if not exists claim text; alter table links add column if not exists given_by int references users;
  alter table leads add column if not exists parent_note text; grant select (parent_note) on leads to educrm_staff; grant select (claim) on payments to educrm_staff;
  drop table if exists coaching; delete from ai_settings where feature in ('note','numbers','practice');
  update calls set ended_at=started_at where ended_at is null and provider_id is null`)
await universities(db, !has)
if (!has && env.SAMPLE_DATA === 'false') await db.query('update users set temp_pass=true')
if (!has && env.SAMPLE_DATA !== 'false') await seedTimes(db)
await db.end()
