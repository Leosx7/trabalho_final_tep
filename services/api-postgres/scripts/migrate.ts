import pg from 'pg';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {readEnv} from '../src/config/env.js';
import {makePool} from '../src/db/pool.js';
const config=readEnv({...process.env,DATABASE_URL:process.env.DATABASE_MIGRATION_URL||process.env.DATABASE_URL});
const pool=makePool(config);const tx=await pool.connect();
try{await tx.query('BEGIN');await tx.query("SELECT pg_advisory_xact_lock(74011003)");await tx.query('CREATE TABLE IF NOT EXISTS public.mega_api_migrations (name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
 await tx.query('ALTER TABLE public.mega_api_migrations ENABLE ROW LEVEL SECURITY');
 await tx.query('REVOKE ALL ON public.mega_api_migrations FROM PUBLIC');
 for(const name of readdirSync(new URL('../sql/',import.meta.url)).filter(n=>/^\d+_[a-z0-9_]+\.sql$/.test(n)).sort()){
 const text=readFileSync(new URL('../sql/'+name,import.meta.url),'utf8'),checksum=createHash('sha256').update(text).digest('hex');
 const old=await tx.query('SELECT checksum FROM public.mega_api_migrations WHERE name=$1',[name]);
 if(old.rowCount){if(old.rows[0].checksum!==checksum)throw new Error('Applied migration changed');}else{await tx.query(text);await tx.query('INSERT INTO public.mega_api_migrations (name,checksum) VALUES ($1,$2)',[name,checksum]);}
 }
 await tx.query('COMMIT');console.info('Migration verified/applied.');
}catch(error){await tx.query('ROLLBACK');throw error;}finally{tx.release();await pool.end();}
