// Tables and the first fee sheet for university counselling. Safe to repeat: what the manager changed later is kept.
import { readFileSync } from 'node:fs'
import type { Client } from 'pg'
export const COURSES: [name: string, length: string, who: string][] = [
  ['MBA', 'Usually 2 years', 'A bachelor’s degree. Each university adds its own rules'], ['MCA', 'Usually 2 years', 'A bachelor’s degree, often with maths or computers'], ['M.Com', 'Usually 2 years', 'A bachelor’s degree, often in commerce'], ['MA', 'Usually 2 years', 'A bachelor’s degree'],
  ['BBA', 'Usually 3 years', 'Class 12 passed'], ['BCA', 'Usually 3 years', 'Class 12 passed, maths at some universities'], ['B.Com', 'Usually 3 years', 'Class 12 passed'], ['BA', 'Usually 3 years', 'Class 12 passed'],
]
export async function universities(db: Client, fresh: boolean) {
  await db.query(`create table if not exists universities (id int generated always as identity primary key, slug text not null unique, name text not null, city text not null, status text not null, status_source text, intakes text, site text);
    create table if not exists programmes (id int generated always as identity primary key, university_id int not null references universities, course text not null, length text not null, fee text, total int, source text, checked_on date, open boolean not null default true, unique (university_id, course));
    alter table universities add column if not exists facts jsonb; alter table programmes add column if not exists facts jsonb;
    alter table leads add column if not exists university_id int references universities; grant select (university_id) on leads to educrm_staff;
    create table if not exists portal (id int generated always as identity primary key, lead_id int not null unique references leads on delete cascade, university_id int not null references universities, asked_at timestamptz, agreed_at timestamptz, deb_at timestamptz, applied_at timestamptz, accepted_at timestamptz, paid_at timestamptz, reference text);
    alter table portal enable row level security; drop policy if exists sys_all on portal; create policy sys_all on portal to educrm_sys using (true) with check (true);
    grant select, insert, update, delete on universities, programmes, portal to educrm_sys; grant select on universities, programmes to educrm_staff; grant usage on all sequences in schema public to educrm_sys;
    alter table consents drop constraint if exists consents_kind_check; alter table consents add constraint consents_kind_check check (kind in ('data','telecom','ongoing','parent','share'))`)
  const day = (s: string | null) => (s ? new Date(`${s} UTC`).toISOString().slice(0, 10) : null)
  for (const u of JSON.parse(readFileSync(new URL('./universities.json', import.meta.url), 'utf8'))) {
    await db.query('insert into universities (slug,name,city,status,status_source,intakes,site) values ($1,$2,$3,$4,$5,$6,$7) on conflict (slug) do nothing', [u.slug, u.name, u.city, u.status, u.statusSource, u.intakes || null, u.site])
    for (const p of u.programmes) await db.query('insert into programmes (university_id,course,length,fee,total,source,checked_on) select id,$2,$3,$4,$5,$6,$7 from universities where slug=$1 on conflict do nothing', [u.slug, p.course, p.length, p.fee, p.total, p.source, day(p.checked)])
  }
  // NAAC, NIRF, exams and who can apply, in short words, each with the official page it came from.
  for (const [slug, { programmes, ...facts }] of Object.entries(JSON.parse(readFileSync(new URL('./unifacts.json', import.meta.url), 'utf8')) as Record<string, any>)) {
    await db.query('update universities set facts=$2 where slug=$1 and facts is null', [slug, facts])
    for (const [course, f] of Object.entries(programmes)) await db.query('update programmes p set facts=$3 from universities u where u.id=p.university_id and u.slug=$1 and p.course=$2 and p.facts is null', [slug, course, f])
  }
  const sample = !!(await db.query('select 1 from leads where is_sample limit 1')).rowCount, old = !!(await db.query(`select 1 from courses where name='BA Economics'`)).rowCount
  if (fresh && !sample) for (const c of COURSES) await db.query('insert into courses (name,length,eligibility,checked_on) values ($1,$2,$3,current_date) on conflict do nothing', c)
  if (!sample || !old) return
  // Sample students only: move them to the online courses, once, and give the later ones an invented university history.
  await db.query('begin')
  await db.query(`insert into courses (name,length,total_fee,first_payment,eligibility,checked_on,seats) values ('MCA','2 years',420000,105000,'','2026-12-18',40),('M.Com','2 years',180000,45000,'','2026-12-18',40),('MA','2 years',150000,38000,'','2026-12-18',40),('B.Com','3 years',240000,40000,'','2026-12-18',40) on conflict do nothing`)
  await db.query(`insert into courses (name,length,total_fee,first_payment,eligibility,checked_on,seats) select 'BA',length,total_fee,first_payment,eligibility,checked_on,seats from courses where name='BA Economics' on conflict do nothing`)
  for (const [name, , who] of COURSES) await db.query('update courses set eligibility=$2 where name=$1', [name, who])
  await db.query(`create temp table swap as select id, course as was, case when course='BA Economics' then case when id>20 and id%2=0 then 'MA' else 'BA' end when id>20 and id%4=1 then case course when 'MBA' then 'MCA' when 'BCA' then 'B.Com' when 'BBA' then 'M.Com' else course end else course end as now from leads where is_sample and not is_decoy;
    update leads l set course=s.now, allocation_reason=replace(allocation_reason, s.was||' ', s.now||' ') from swap s where s.id=l.id and s.now<>s.was;
    update events e set body=replace(e.body, s.was, s.now) from swap s where s.id=e.lead_id and s.now<>s.was;
    update events set body=replace(replace(replace(replace(replace(replace(body,'fees and hostel','fees and exams'),'two colleges','two universities'),'Wants hostel details.','Wants to know how the exams work.'),'Offer sent. Will choose a hostel this week.','The university said yes. Will pay on its portal this week.'),'Paid the first instalment.','Paid the first fee on the university portal.'),'calls and WhatsApp.','calls and messages.') where lead_id in (select id from swap);
    update followups set what=case what when 'Hostel visit' then 'Explain online exams' when 'Hostel choice' then 'Remind about the portal fee' when 'Send fee sheet' then 'Send a shortlist' else what end where lead_id in (select id from swap);
    update leads set unanswered_topic='Fee question' where is_sample and unanswered_topic='Hostel question';
    update inbox set body=replace(body,'Is the BCA evening batch open?','Can I do the BCA online while working?') where body like 'Is the BCA%';
    update users set courses=array_remove(courses,'BA Economics') || array['BA','MA'] where 'BA Economics'=any(courses);
    update users set courses=courses || array['MCA'] where 'BCA'=any(courses); update users set courses=courses || array['M.Com'] where 'MBA'=any(courses); update users set courses=courses || array['B.Com'] where 'BBA'=any(courses);
    delete from courses where name='BA Economics' and not exists (select 1 from leads where course='BA Economics');
    update leads l set university_id=(select p.university_id from programmes p where p.course=l.course order by md5(p.university_id||'-'||l.id) limit 1) where l.is_sample and not l.is_decoy and l.furthest>=2;
    insert into portal (lead_id,university_id,asked_at,agreed_at,deb_at,applied_at,accepted_at,paid_at,reference) select id, university_id, t, t, t, t, case when furthest>=4 then t end, case when furthest>=5 then t end, 'SAMPLE-'||id from (select *, coalesce(last_contact_at,created_at) t from leads) l where is_sample and not is_decoy and furthest>=3 and university_id is not null on conflict do nothing`)
  await db.query('commit')
}
