import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {z} from 'zod';
import type {DB} from '../../db/pool.js';
import type {PrivateStorage} from '../../storage/private-storage.js';
import {authorizeClient,requireAdmin,type Identity} from '../../security/auth.js';
import {newUploadDirectory,uploadParser,validateUpload,removeUploadDirectory} from '../../security/uploads.js';
import {HttpError} from '../../http/errors.js';
import {categorySchema,portalInput,pageInput} from './validation.js';
export function portalRoutes(db:DB,storage:PrivateStorage,options:{root:string;scan:(path:string)=>Promise<void>}){
 const router=Router({mergeParams:true});let active=0;
 router.get('/:clientId/portal',async(req,res)=>{
  const actor=res.locals.identity as Identity;
  const id=await authorizeClient(db,req,actor);
  const result=await db.query(`SELECT id,name,terrain_description,construction_progress,version,updated_at
   FROM mega_api.clients WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL`,[id,actor.tenantId]);
  if(!result.rowCount)throw new HttpError(404,'client_not_found');res.json(result.rows[0]);
 });
 router.patch('/:clientId/portal',requireAdmin,async(req,res)=>{
  const actor=res.locals.identity as Identity;const id=await authorizeClient(db,req,actor);
  const input=portalInput.parse(req.body);const tx=await db.connect();
  try{await tx.query('BEGIN');
   const row=await tx.query(`UPDATE mega_api.clients SET terrain_description=$1,construction_progress=$2,
    version=version+1,updated_at=now() WHERE id=$3 AND tenant_id=$4 AND version=$5 AND deleted_at IS NULL
    RETURNING id,name,terrain_description,construction_progress,version,updated_at`,
    [input.terrain_description,input.construction_progress,id,actor.tenantId,input.version]);
   if(!row.rowCount)throw new HttpError(409,'client_missing_or_modified');
   await tx.query(`INSERT INTO mega_api.activity_logs(tenant_id,actor_id,action,entity_id)
    VALUES($1,$2,'client.portal.update',$3)`,[actor.tenantId,actor.userId,id]);
   await tx.query('COMMIT');res.json(row.rows[0]);
  }catch(e){await tx.query('ROLLBACK');throw e;}finally{tx.release();}
 });
 router.get('/:clientId/documents/:category',requireAdmin,async(req,res)=>{
  const actor=res.locals.identity as Identity;const id=await authorizeClient(db,req,actor);
  const category=categorySchema.parse(req.params.category);const {page,limit}=pageInput.parse(req.query);
  const rows=await db.query(`SELECT id,category,original_name,mime,size_bytes,created_at
   FROM mega_api.client_documents WHERE tenant_id=$1 AND client_id=$2 AND category=$3 AND state='ready'
   ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5`,[actor.tenantId,id,category,limit+1,(page-1)*limit]);
  res.json({items:rows.rows.slice(0,limit),page,hasMore:rows.rows.length>limit});
 });
 router.post('/:clientId/documents/:category',requireAdmin,async(req,res)=>{
  const actor=res.locals.identity as Identity;const clientId=await authorizeClient(db,req,actor);
  // Validate before consuming multipart data. The client never chooses the object key.
  const category=categorySchema.parse(req.params.category);
  if(active>=2)throw new HttpError(503,'uploads_busy');active++;
  let dir:string|undefined;
  try{
   dir=await newUploadDirectory(options.root);
   await new Promise<void>((resolve,reject)=>uploadParser(dir!)(req,res,e=>e?reject(e):resolve()));
   const files=req.files as Express.Multer.File[]|undefined;
   if(files?.length!==1||Object.keys(req.body??{}).length)throw new HttpError(400,'one_attachment_required');
   const file=await validateUpload(files[0]!,options.scan);const id=randomUUID();
   const key=`tenants/${actor.tenantId}/clients/${clientId}/${category}/${file.storedName}`;
   // Reserve metadata before uploading. Pending objects are never listed/downloadable.
   const pending=await db.query(`INSERT INTO mega_api.client_documents
    (id,tenant_id,client_id,category,object_key,original_name,mime,size_bytes,created_by)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9 FROM mega_api.clients
    WHERE id=$3 AND tenant_id=$2 AND deleted_at IS NULL RETURNING id`,
    [id,actor.tenantId,clientId,category,key,file.originalName,file.mime,file.size,actor.userId]);
   if(!pending.rowCount)throw new HttpError(404,'client_not_found');
   await storage.put(key,file.path,file.mime,file.size);
   const tx=await db.connect();try{
    await tx.query('BEGIN');
    const client=await tx.query(`SELECT id FROM mega_api.clients WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL FOR SHARE`,[clientId,actor.tenantId]);
    if(!client.rowCount)throw new HttpError(404,'client_not_found');
    await tx.query(`UPDATE mega_api.client_documents SET state='ready' WHERE id=$1 AND tenant_id=$2`,[id,actor.tenantId]);
    await tx.query(`INSERT INTO mega_api.activity_logs(tenant_id,actor_id,action,entity_id) VALUES($1,$2,'document.create',$3)`,[actor.tenantId,actor.userId,id]);
    await tx.query('COMMIT');
   }catch(e){await tx.query('ROLLBACK');throw e;}finally{tx.release();}
   res.status(201).json({id,category,original_name:file.originalName});
  }finally{
   if(dir)await removeUploadDirectory(dir).catch(()=>console.warn('temporary_upload_cleanup_failed'));
   active--;
  }
 });
 router.get('/:clientId/documents/:category/:documentId/content',requireAdmin,async(req,res)=>{
  const actor=res.locals.identity as Identity;const clientId=await authorizeClient(db,req,actor);
  const category=categorySchema.parse(req.params.category);const id=z.uuid().parse(req.params.documentId);
  const result=await db.query(`SELECT object_key,original_name,mime,size_bytes FROM mega_api.client_documents
   WHERE id=$1 AND tenant_id=$2 AND client_id=$3 AND category=$4 AND state='ready'`,[id,actor.tenantId,clientId,category]);
  const doc=result.rows[0];if(!doc)throw new HttpError(404,'document_not_found');
  const body=await storage.open(doc.object_key);
  res.set({'Content-Type':doc.mime,'Content-Length':String(doc.size_bytes),'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'});
  res.attachment(doc.original_name);await pipeline(body,res);
 });
 return router;
}
