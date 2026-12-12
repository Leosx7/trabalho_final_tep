import {readFileSync,statSync} from 'node:fs';
import {readEnv} from '../src/config/env.js';
import {makePool} from '../src/db/pool.js';
import {validateSnapshot,digestRows} from '../src/modules/portal/legacy-snapshot.js';
// Accept only a complete private export, never a redacted viewer capture or production SQL dump.
const path=process.argv[2];if(!path)throw new Error('Pass a private snapshot JSON path');
if(statSync(path).size>25*1024*1024)throw new Error('Snapshot exceeds the reviewed 25 MiB limit');
const layout=JSON.parse(readFileSync(new URL('../migration/legacy-layout.json',import.meta.url),'utf8'));
const {snapshot,manifest,digest}=validateSnapshot(JSON.parse(readFileSync(path,'utf8')),layout);
const config=readEnv({...process.env,DATABASE_URL:process.env.DATABASE_MIGRATION_URL||process.env.DATABASE_URL});
const pool=makePool(config),tx=await pool.connect();
try{
 await tx.query('BEGIN');await tx.query('SELECT pg_advisory_xact_lock(74011004)');
 const existing=await tx.query('SELECT id,state FROM mega_api.migration_runs WHERE digest=$1',[digest]);
 if(existing.rowCount){
  if(existing.rows[0].state!=='verified')throw new Error('Previous snapshot requires review');
  console.info(JSON.stringify({status:'already_verified',runId:existing.rows[0].id}));
 }else{
  const run=await tx.query(`INSERT INTO mega_api.migration_runs(source_project,source_binding,captured_at,digest,manifest)
   VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`,[snapshot.source_project,snapshot.binding,snapshot.captured_at,digest,JSON.stringify(manifest)]);
  const runId=run.rows[0].id;
  for(const [name,data] of Object.entries(snapshot.tables)){
   for(let i=0;i<data.rows.length;i+=25){
    await tx.query(`INSERT INTO mega_api.legacy_records(run_id,table_name,ordinal,data)
     SELECT $1,$2,$3+ordinality-1,value FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY`,
     [runId,name,i,JSON.stringify(data.rows.slice(i,i+25))]);
   }
   const rows=await tx.query('SELECT data FROM mega_api.legacy_records WHERE run_id=$1 AND table_name=$2 ORDER BY ordinal',[runId,name]);
   if(rows.rows.length!==manifest[name]!.count||digestRows(rows.rows.map(r=>r.data))!==manifest[name]!.digest)throw new Error('Round-trip verification failed: '+name);
  }
  await tx.query("UPDATE mega_api.migration_runs SET state='verified' WHERE id=$1",[runId]);
  console.info(JSON.stringify({status:'snapshot_verified',runId,tables:Object.keys(manifest).length,records:Object.values(manifest).reduce((n,t)=>n+t.count,0)}));
 }
 await tx.query('COMMIT');
}catch(error){await tx.query('ROLLBACK');throw error;}finally{tx.release();await pool.end();}
// A verified snapshot is a staging copy, not a database cutover. No jobs/outbox events are replayed.
