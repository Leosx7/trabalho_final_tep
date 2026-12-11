import type { Database } from './reservations-api';
import { LOT_CODES } from './catalog';
import { cleanText, mutationOrigin, pageParams, pagination, readJson, transaction } from './db-utils';
const initializations=new WeakMap<Database,Promise<void>>();
export async function ensureLots(db:Database){
 const pending=initializations.get(db);if(pending)return pending;const work=initializeLots(db);initializations.set(db,work);try{await work;}finally{initializations.delete(db);}
}
async function initializeLots(db:Database){
 if(await db.prepare("SELECT value FROM app_settings WHERE key='lots_initialized'").first())return;
 const stmts=LOT_CODES.map(code=>db.prepare("INSERT INTO lots (code,name,updated_at,updated_by) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM app_settings WHERE key='lots_initialized') ON CONFLICT(code) DO NOTHING").bind(code,code,new Date().toISOString(),'sistema'));
 stmts.push(db.prepare("INSERT INTO app_settings (key,value) VALUES ('lots_initialized','1') ON CONFLICT(key) DO NOTHING"));
 await transaction(db,stmts);
}
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store'}});
export async function handleManagementApi(request:Request,db:Database|undefined,actor:{username:string;sections:readonly string[]}|null){
 if(!actor?.sections.includes('reservas'))return json({error:'Acesso restrito aos administradores.'},403);
 if(!db)return json({error:'Banco indisponível.'},503);
 if(request.method!=='GET'&&!mutationOrigin(request,'management'))return json({error:'Origem inválida.'},403);
 const url=new URL(request.url),path=url.pathname;
 try{
 if(path==='/api/admin/activity'&&request.method==='GET'){
  const {page,pageSize}=pageParams(url);const total=(await db.prepare('SELECT count(*) n FROM activity_logs').first<{n:number}>())!.n;const meta=pagination(total,page,pageSize);
  const rows=await db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?').bind(pageSize,(meta.page-1)*pageSize).all();return json({logs:rows.results,pagination:meta});
 }
 if(!path.startsWith('/api/admin/lots'))return json({error:'Não encontrado.'},404);
 await ensureLots(db);
 if(path==='/api/admin/lots'&&request.method==='GET'){
  const {page,pageSize}=pageParams(url);const q=(url.searchParams.get('q')??'').trim();if(q.length>100)return json({error:'Pesquisa muito longa.'},400);
  const sort=url.searchParams.get('sort')??'name';if(!['name','size_asc','size_desc'].includes(sort))return json({error:'Ordenação inválida.'},400);
  const search='%'+q.replace(/[\\%_]/g,'\\$&')+'%';const where="name LIKE ? ESCAPE '\\'";
  const total=(await db.prepare('SELECT count(*) n FROM lots WHERE '+where).bind(search).first<{n:number}>())!.n;const meta=pagination(total,page,pageSize);
  const order=sort==='name'?'lower(name),code':`size_m2_cents IS NULL,size_m2_cents ${sort==='size_asc'?'ASC':'DESC'},lower(name),code`;
  const rows=await db.prepare(`SELECT code id,code,name,size_m2_cents/100.0 sizeM2,version,EXISTS(SELECT 1 FROM reservations r WHERE r.lot_code=lots.code) reserved FROM lots WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(search,pageSize,(meta.page-1)*pageSize).all();return json({lots:rows.results,pagination:meta});
 }
 const match=/^\/api\/admin\/lots\/([\w.-]+)$/.exec(path);const id=match?.[1];
 if(id&&request.method==='DELETE'){
  const row=await db.prepare('SELECT name FROM lots WHERE code=?').bind(id).first<{name:string}>();if(!row)return json({error:'Lote não encontrado.'},404);
  if(await db.prepare('SELECT id FROM reservations WHERE lot_code=?').bind(id).first())return json({error:'Cancele a reserva deste lote antes de excluí-lo.'},409);
  await transaction(db,[db.prepare("INSERT INTO activity_logs (id,username,action,module,description,created_at) SELECT ?,?,'Exclusão','Lotes','Lote excluído: '||name,? FROM lots WHERE code=? AND NOT EXISTS(SELECT 1 FROM reservations WHERE lot_code=?)").bind(crypto.randomUUID(),actor.username,new Date().toISOString(),id,id),db.prepare('DELETE FROM lots WHERE code=? AND NOT EXISTS(SELECT 1 FROM reservations WHERE lot_code=?)').bind(id,id)]);
  if(await db.prepare('SELECT code FROM lots WHERE code=?').bind(id).first())return json({error:'O lote foi reservado durante a operação. Atualize a lista.'},409);
  return json({ok:true});
 }
 if((path==='/api/admin/lots'&&request.method==='POST')||(id&&request.method==='PATCH')){
  const data=await readJson(request);const name=cleanText(data.name,80),size=Number(data.sizeM2);const cents=Math.round(size*100);
  if(!name||typeof data.sizeM2!=='number'||!Number.isFinite(size)||size<=0||size>100000000||Math.abs(size*100-cents)>0.000001)return json({error:'Informe nome e tamanho positivo em m², com até duas casas decimais.'},400);
  if(await db.prepare('SELECT code FROM lots WHERE lower(name)=lower(?) AND code<>?').bind(name,id??'').first())return json({error:'Já existe um lote com esse nome.'},409);
  if(id){if(!Number.isSafeInteger(data.version)||data.version<1)return json({error:'Atualize os dados do lote.'},400);const changed=await db.prepare('UPDATE lots SET name=?,size_m2_cents=?,updated_at=?,updated_by=?,version=version+1 WHERE code=? AND version=? RETURNING code').bind(name,cents,new Date().toISOString(),actor.username,id,data.version).first();if(!changed)return json({error:'Lote alterado ou excluído por outra pessoa. Atualize a lista.'},409);return json({ok:true});}
  const code=crypto.randomUUID();await db.prepare('INSERT INTO lots (code,name,size_m2_cents,updated_at,updated_by) VALUES (?,?,?,?,?)').bind(code,name,cents,new Date().toISOString(),actor.username).run();return json({id:code},201);
 }
 return json({error:'Método não permitido.'},405);
 }catch(e){if(e instanceof Error&&/Paginação|JSON|limite|Ordenação/.test(e.message))return json({error:e.message},400);if(e instanceof Error&&/UNIQUE constraint/.test(e.message))return json({error:'Já existe um lote com esse nome.'},409);return json({error:'Não foi possível concluir a operação.'},503);}
}
