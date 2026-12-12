import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Config } from '../config/env.js';
export function makePool(c:Config){
 const pool=new pg.Pool({connectionString:c.DATABASE_URL,max:10,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000,idle_in_transaction_session_timeout:10000,ssl:c.DATABASE_SSL?{rejectUnauthorized:true,...(c.DATABASE_CA_FILE?{ca:readFileSync(c.DATABASE_CA_FILE,'utf8')}: {})}:false});
 pool.on('error',()=>console.error(JSON.stringify({event:'database_connection_error'})));return pool;
}
export type DB=Pick<pg.Pool,'query'|'connect'>;
