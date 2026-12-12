import type {DB} from '../../db/pool.js';
import type {Identity} from '../../security/auth.js';
import {HttpError} from '../../http/errors.js';
export const UPDATE_CLIENT_NAME_SQL=`UPDATE mega_api.clients
SET name = $1, version = version + 1, updated_at = NOW()
WHERE id = $2 AND tenant_id = $3 AND version = $4 AND deleted_at IS NULL
RETURNING id, name, version, updated_at`;
export async function renameClient(db:DB,actor:Identity,id:string,name:string,version:number){
 const tx=await db.connect();try{
  await tx.query('BEGIN');
  // Named prepared statement: the SQL text and user-supplied values never concatenate.
  const result=await tx.query({name:'rename-client-v1',text:UPDATE_CLIENT_NAME_SQL,values:[name,id,actor.tenantId,version]});
  if(!result.rowCount)throw new HttpError(409,'client_missing_or_modified');
  await tx.query({name:'audit-client-rename-v1',text:`INSERT INTO mega_api.activity_logs (tenant_id,actor_id,action,entity_id) VALUES ($1,$2,'client.rename',$3)`,values:[actor.tenantId,actor.userId,id]});
  await tx.query('COMMIT');return result.rows[0];
 }catch(error){await tx.query('ROLLBACK');throw error;}finally{tx.release();}
}
