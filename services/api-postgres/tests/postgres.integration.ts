import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {renameClient} from '../src/modules/clients/repository.js';
const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL migration, prepared UPDATE, optimistic locking and audit transaction', {skip:!url},async()=>{
 if(process.env.NODE_ENV!=='test'||!new URL(url!).pathname.endsWith('_test'))throw new Error('Use a disposable *_test database and NODE_ENV=test');
 const pool=new pg.Pool({connectionString:url,max:2});try{
 await pool.query(readFileSync(new URL('../sql/001_security_base.sql',import.meta.url),'utf8'));
 const t=(await pool.query("INSERT INTO mega_api.tenants(name) VALUES ('Test') RETURNING id")).rows[0].id;
 const u=(await pool.query("INSERT INTO mega_api.app_users(auth_subject) VALUES ('test-only') RETURNING id")).rows[0].id;
 const c=(await pool.query('INSERT INTO mega_api.clients(tenant_id,name) VALUES ($1,$2) RETURNING id',[t,'Original'])).rows[0].id;
 const actor={tenantId:t,userId:u,role:'admin' as const};assert.equal((await renameClient(pool,actor,c,"João D'Ávila",1)).version,2);
 await assert.rejects(renameClient(pool,actor,c,'Old write',1));assert.equal((await pool.query('SELECT count(*)::int n FROM mega_api.activity_logs')).rows[0].n,1);
 }finally{await pool.end();}
});
