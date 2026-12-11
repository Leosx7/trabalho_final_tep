import type {Database} from './reservations-api';
import {readJson,transaction} from './db-utils';
export type ClientProperty={id:string;name:string;terrain_description:string;construction_progress:number|null;property_version:number};
export async function readClientProperty(db:Database,id:string){
 return db.prepare('SELECT id,name,terrain_description,construction_progress,property_version FROM workspace_clients WHERE id=? AND deleted_at IS NULL').bind(id).first<ClientProperty>();
}
// Call only after area authorization and same-origin/intent checks in the owning API.
export async function saveClientProperty(request:Request,db:Database,id:string,actor:string,progressOnly=false){
 const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store'}});
 const input=await readJson(request,20000);
 const allowed=progressOnly?['constructionProgress','expectedVersion']:['terrainDescription','constructionProgress','expectedVersion'];
 if(Object.keys(input).some(k=>!allowed.includes(k)))return json({error:'Campos inválidos.'},400);
 const progress=input.constructionProgress,version=input.expectedVersion;
 if(!(progress===null||(Number.isInteger(progress)&&progress>=0&&progress<=100))||!Number.isInteger(version)||version<1||version>=2147483647)return json({error:'Informe um percentual inteiro de 0 a 100 ou deixe em branco.'},400);
 let terrain='';
 if(!progressOnly){
  if(typeof input.terrainDescription!=='string'||/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.terrainDescription))return json({error:'Informe as informações do terreno como texto simples.'},400);
  terrain=input.terrainDescription.normalize('NFC').trim();
  if(terrain.length>4000)return json({error:'Use até 4.000 caracteres para o terreno.'},400);
 }
 const auditId=crypto.randomUUID();
 const guard='id=? AND deleted_at IS NULL AND property_version=?';
 await transaction(db,[
  db.prepare("INSERT INTO activity_logs(id,username,action,module,description,created_at) SELECT ?,?,'Edição','Clientes',?,? WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE "+guard+")")
   .bind(auditId,actor,(progressOnly?'Percentual da obra atualizado: ':'Terreno e percentual da obra atualizados: ')+id,new Date().toISOString(),id,version),
  progressOnly?db.prepare('UPDATE workspace_clients SET construction_progress=?,property_version=property_version+1 WHERE '+guard).bind(progress,id,version):
   db.prepare('UPDATE workspace_clients SET terrain_description=?,construction_progress=?,property_version=property_version+1 WHERE '+guard).bind(terrain,progress,id,version)
 ]);
 if(!await db.prepare('SELECT id FROM activity_logs WHERE id=?').bind(auditId).first())return json({error:'Os dados foram alterados ou o cliente foi excluído. Recarregue antes de salvar.'},409);
 return json({client:await readClientProperty(db,id)});
}
