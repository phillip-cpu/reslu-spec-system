// Runs only in an ephemeral PGlite database. Pass the locally installed module path if needed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { PGlite } = await import(process.argv[2] || "@electric-sql/pglite");
const db = new PGlite();
const job = "00000000-0000-4000-a000-000000000001";
const actor = "00000000-0000-4000-a000-000000000002";
const item = "00000000-0000-4000-a000-000000000003";
const other = "00000000-0000-4000-a000-000000000004";
const version = "2026-12-09T00:00:00Z";
await db.exec(`
  create role authenticated; create role anon; create role service_role bypassrls;
  create schema auth; create schema private;
  create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
  create view profiles as select auth.uid() as id, case when current_setting('fixture.admin',true)='yes' then 'admin' else 'designer' end as role;
  create table projects(id uuid primary key,status text,project_stage text,deleted_at timestamptz);
  create table items(id uuid primary key, project_id uuid, category text,item_code text,name text,
    status text,cost_scope text,ordered_at date,delivered_at date,lead_time_weeks numeric,
    client_approved boolean,quantity numeric,updated_at timestamptz,deleted_at timestamptz);
  insert into projects values ('${job}','active','design',null);
  insert into items(id,project_id,status,client_approved,quantity,updated_at)
    values ('${item}','${job}','Quoted',true,1,'${version}'),('${other}','${job}','Quoted',true,1,'${version}');
  grant usage on schema private,auth to authenticated;
  grant select on profiles,projects,items to authenticated;
`);
await db.exec(await readFile(new URL("../supabase/migrations/20261209130000_selected_procurement_releases.sql",import.meta.url),"utf8"));
await db.exec("set role authenticated; set fixture.admin='no'");
const decide = (scope, action, purpose=null, id=null, stamp=null) => db.query(
  "select record_procurement_decision($1,$2,$3,$4,$5,$6)",[job,scope,action,purpose,id,stamp]);
const visible = async () => (await db.query("select id from released_procurement_items")).rows.map(row=>row.id);
await assert.rejects(decide(null,"scope","design"), /Administrator required/);
await db.exec("set fixture.admin='yes'");
await assert.rejects(db.exec("insert into procurement_scopes(project_id,purpose) values ('"+job+"','imports')"), /permission denied/);
assert.deepEqual(await visible(),[]);
await decide(null,"scope","quote");
await assert.rejects(decide(1,"release",null,item,version), /ineligible/);
await decide(1,"scope","forecast");
await assert.rejects(decide(2,"release",null,item,version), /ineligible/);
await decide(2,"scope","design");
await assert.rejects(decide(1,"release",null,item,version), /scope changed/);
await assert.rejects(decide(3,"release",null,item,"2026-12-01"), /Item changed/);
await decide(3,"release",null,item,version);
await decide(3,"release",null,item,version);
assert.deepEqual(await visible(),[item]);
await db.exec("set fixture.admin='no'");
assert.deepEqual(await visible(),[]);
await db.exec("set fixture.admin='yes'");
await decide(3,"revoke",null,item,version);
assert.deepEqual(await visible(),[]);
await decide(3,"release",null,item,version);
for (const [table, patch, undo] of [
  ["projects","project_stage='quoting'","project_stage='design'"],
  ["projects","status='archived'","status='active'"],
  ["items","status='On Site'","status='Quoted'"],
  ["items","delivered_at=current_date","delivered_at=null"],
  ["items","updated_at=now()","updated_at='"+version+"'"],
  ["items","client_approved=false","client_approved=true"],
]) {
  await db.exec("reset role; update "+table+" set "+patch+"; set role authenticated");
  assert.deepEqual(await visible(),[]);
  await db.exec("reset role; update "+table+" set "+undo+"; set role authenticated");
}
await decide(3,"scope","hold");
await decide(4,"scope","design");
assert.deepEqual(await visible(),[]);
assert.equal((await db.query("select count(*)::int as n from procurement_item_decisions")).rows[0].n,3);
assert.equal((await db.query("select count(*)::int as n from items where ordered_at is not null")).rows[0].n,0);
await db.close();
console.log("Passed disposable PostgreSQL release, role, scope, item revision, suppression and audit checks.");
