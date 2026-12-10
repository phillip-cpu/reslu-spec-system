const {PGlite}=require("@electric-sql/pglite");
const {readFileSync}=require("node:fs");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
(async()=>{
 const db=new PGlite();
 const project=randomUUID(),other=randomUUID(),section=randomUUID(),item=randomUUID(),clone=randomUUID();
 try{
 await db.exec("create schema job_revision_private; create table cost_sections(id uuid primary key, project_id uuid not null);create table items(id uuid primary key,project_id uuid not null,quantity numeric,price_trade numeric,markup_pct numeric)");
 await db.query("insert into items values($1,$2,3,42.13,30)",[item,project]);
 await db.query("insert into cost_sections values($1,$2)",[section,project]);
 const read=async()=>(await db.query("select quantity,price_trade,markup_pct from items where id=$1",[item])).rows;
 const prior=await read();
 await db.exec(readFileSync("supabase/migrations/20261210090000_estimate_product_sections.sql","utf8"));
 assert.equal((await db.query("select estimate_section_id from items")).rows[0].estimate_section_id,null);
 await db.query("update items set estimate_section_id=$1",[section]);
 assert.deepEqual(await read(),prior);
 await assert.rejects(db.query("update items set project_id=$1",[other]));
 const copied=await db.query("select job_revision_private.clone_json($1::jsonb,$2::jsonb) as result",[JSON.stringify({estimate_section_id:section}),JSON.stringify({[section]:clone})]);
 assert.equal(copied.rows[0].result.estimate_section_id,clone);
 await db.query("delete from cost_sections where id=$1",[section]);
 assert.equal((await db.query("select estimate_section_id from items")).rows[0].estimate_section_id,null);
 assert.deepEqual(await read(),prior);
 console.log("PASS additive migration, same-project FK, independent prices, revision remapping and section deletion");
 }finally{await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
