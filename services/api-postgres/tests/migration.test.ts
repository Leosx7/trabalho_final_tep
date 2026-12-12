import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {validateSnapshot,digestRows} from '../src/modules/portal/legacy-snapshot.js';
const layout=JSON.parse(readFileSync(new URL('../migration/legacy-layout.json',import.meta.url),'utf8'));
const make=()=>({source_project:'appgprj_6a959613d01c8191836bc73fcf2cc4c0',binding:'DB',captured_at:'2026-11-03T00:00:00Z',tables:Object.fromEntries(Object.entries(layout).map(([name,columns])=>[name,{columns,rows:[],complete:true}]))});
test('migration rejects incomplete schemas and hashes content independently of pagination order',()=>{
 const s=make();const result=validateSnapshot(s,layout);assert.equal(Object.keys(result.manifest).length,21);
 assert.equal(digestRows([{a:1,b:'test'},{a:2,b:null}]),digestRows([{b:null,a:2},{b:'test',a:1}]));
 delete s.tables.workspace_clients;assert.throws(()=>validateSnapshot(s,layout),/Missing or unexpected/);
 const bad=make();bad.tables.workspace_files.complete=false;assert.throws(()=>validateSnapshot(bad,layout));
});
test('private staging schema accepts exact JSON records without altering source keys or parameterized strings',async()=>{
 const p=new PGlite();try{
  for(const name of ['001_security_base.sql','002_client_portal.sql','003_legacy_migration_snapshot.sql'])await p.exec(readFileSync(new URL('../sql/'+name,import.meta.url),'utf8'));
  const s=make();const source={id:'legacy-text-key',name:"João'); DROP TABLE mega_api.clients; --"};
  const run=(await p.query<{id:string}>(`INSERT INTO mega_api.migration_runs(source_project,source_binding,captured_at,digest,manifest) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`,[s.source_project,s.binding,s.captured_at,'a'.repeat(64),'{}'])).rows[0]!;
  await p.query(`INSERT INTO mega_api.legacy_records(run_id,table_name,ordinal,data) SELECT $1,$2,$3+ordinality-1,value FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY`,[run.id,'workspace_clients',0,JSON.stringify([source])]);
  const returned=(await p.query<{data:unknown}>('SELECT data FROM mega_api.legacy_records WHERE run_id=$1',[run.id])).rows.map(r=>r.data);
  assert.equal(digestRows(returned),digestRows([source]));
  const flags=await p.query<{relrowsecurity:boolean}>("SELECT relrowsecurity FROM pg_class WHERE oid='mega_api.legacy_records'::regclass");assert.equal(flags.rows[0]!.relrowsecurity,true);
  await p.query('SELECT id FROM mega_api.clients');
 }finally{await p.close();}
});
