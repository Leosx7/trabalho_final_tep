import {pageInput} from '../portal/validation.js';
import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import type {DB} from '../../db/pool.js';
import {authorizeClient,type Identity} from '../../security/auth.js';
import {requestInput} from '../../security/text.js';
import {newUploadDirectory,uploadParser,validateUpload,removeUploadDirectory} from '../../security/uploads.js';
import {HttpError} from '../../http/errors.js';
export function engineeringRoutes(db:DB,options:{root:string;scan:(path:string)=>Promise<void>}){
 const router=Router({mergeParams:true});let active=0;
 router.get('/:clientId/engineering-requests',async(req,res)=>{
  const actor=res.locals.identity as Identity;const clientId=await authorizeClient(db,req,actor);
  const {page,limit}=pageInput.parse(req.query);
  const rows=await db.query(`SELECT id,kind,title,description,created_at FROM mega_api.engineering_requests
   WHERE tenant_id=$1 AND client_id=$2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
   [actor.tenantId,clientId,limit+1,(page-1)*limit]);
  res.json({items:rows.rows.slice(0,limit),page,hasMore:rows.rows.length>limit});
 });
 router.post('/:clientId/engineering-requests',async(req,res)=>{
  const actor=res.locals.identity as Identity;const clientId=await authorizeClient(db,req,actor);
  if(active>=2)throw new HttpError(503,'uploads_busy');active++;
  let dir:string|undefined;const persisted:string[]=[];let committed=false;
  try{
   dir=await newUploadDirectory(options.root);
   await new Promise<void>((resolve,reject)=>uploadParser(dir!)(req,res,error=>error?reject(error):resolve()));
   const input=requestInput.parse(req.body);const files=req.files as Express.Multer.File[]|undefined;
   if(!files?.length)throw new HttpError(400,'attachments_required');
   const validated=[];for(const f of files)validated.push(await validateUpload(f,options.scan));
   const tx=await db.connect();try{
    await tx.query('BEGIN');
    // Lock the active client: deletion cannot race the creation of a new request.
    const row=await tx.query(`SELECT id FROM mega_api.clients WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL FOR SHARE`,[clientId,actor.tenantId]);if(!row.rowCount)throw new HttpError(404,'client_not_found');
    const id=randomUUID();await tx.query({name:'create-engineering-request-v1',text:`INSERT INTO mega_api.engineering_requests (id,tenant_id,client_id,kind,title,description,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,values:[id,actor.tenantId,clientId,input.kind,input.title,input.description,actor.userId]});
    for(const file of validated){const destination=join(options.root,file.storedName);await rename(file.path,destination);persisted.push(destination);await tx.query({name:'create-engineering-file-v1',text:`INSERT INTO mega_api.engineering_files (id,request_id,tenant_id,stored_name,original_name,mime,size_bytes) VALUES ($1,$2,$3,$4,$5,$6,$7)`,values:[randomUUID(),id,actor.tenantId,file.storedName,file.originalName,file.mime,file.size]});}
    await tx.query(`INSERT INTO mega_api.activity_logs (tenant_id,actor_id,action,entity_id) VALUES ($1,$2,'engineering.create',$3)`,[actor.tenantId,actor.userId,id]);
    await tx.query('COMMIT');committed=true;res.status(201).json({id,attachments:validated.length});
   }catch(error){await tx.query('ROLLBACK');throw error;}finally{tx.release();}
  }finally{
   // Uncertain COMMIT outcomes must preserve files: an orphan cleanup job can remove unused objects later.
   // Only temporary inputs are deleted automatically; final files may be referenced by a committed transaction.
   if(!committed&&persisted.length)console.warn(JSON.stringify({event:'upload_commit_uncertain',count:persisted.length}));
   if(dir)await removeUploadDirectory(dir).catch(()=>console.warn(JSON.stringify({event:'temporary_upload_cleanup_failed'})));active--;
  }
 });return router;
}
