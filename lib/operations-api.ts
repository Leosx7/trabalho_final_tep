import type {Database} from './reservations-api';
import {canAccessClients,canManageClientRecords,canAccessEngineering,canAccessAllProjects} from './workspace-config';
import {pageParams,pagination} from './db-utils';
import {businessDay,addCalendarDays} from './project-deadline';

type Actor={username:string;sections:readonly string[]}|null;
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
export const OPERATION_FILTERS=['requests','overdue','soon','unassigned','documents','invoices','installments','access'] as const;
// One bounded view for counts and pagination. Categories overlap and must not be added together.
const pending=`WITH clock AS(SELECT ? today,? soon), pending AS(
 SELECT 'requests' kind,p.id,c.id client_id,c.name client_name,p.title,p.due_date,p.responsible,p.module,NULL amount_cents
 FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id
 WHERE c.deleted_at IS NULL AND p.status IN('solicitado','em_andamento','aguardando_informacoes')
 UNION ALL SELECT 'overdue',p.id,c.id,c.name,p.title,p.due_date,p.responsible,p.module,NULL
 FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id CROSS JOIN clock
 WHERE c.deleted_at IS NULL AND p.status IN('solicitado','em_andamento','aguardando_informacoes') AND p.due_date<clock.today
 UNION ALL SELECT 'soon',p.id,c.id,c.name,p.title,p.due_date,p.responsible,p.module,NULL
 FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id CROSS JOIN clock
 WHERE c.deleted_at IS NULL AND p.status IN('solicitado','em_andamento','aguardando_informacoes') AND p.due_date BETWEEN clock.today AND clock.soon
 UNION ALL SELECT 'unassigned',p.id,c.id,c.name,p.title,p.due_date,p.responsible,p.module,NULL
 FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id LEFT JOIN team_profiles t ON t.username=p.responsible AND t.role='projetista'
 WHERE c.deleted_at IS NULL AND p.module='projetos' AND p.status IN('solicitado','em_andamento','aguardando_informacoes') AND (p.responsible='' OR t.username IS NULL)
 UNION ALL SELECT 'documents',r.id,c.id,c.name,r.title,NULL,NULL,'clientes',NULL
 FROM workspace_requirements r JOIN workspace_clients c ON c.id=r.client_id WHERE c.deleted_at IS NULL AND r.received=0
 UNION ALL SELECT 'invoices',f.id,c.id,c.name,f.description,f.vencimento,NULL,'financeiro',f.valor
 FROM faturas f JOIN workspace_clients c ON c.id=f.client_id CROSS JOIN clock WHERE c.deleted_at IS NULL AND f.status='pendente' AND f.vencimento<clock.today
 UNION ALL SELECT 'installments',i.id,c.id,c.name,i.description,i.due_date,NULL,'parcelas',i.amount_cents
 FROM workspace_installments i JOIN workspace_clients c ON c.id=i.client_id CROSS JOIN clock WHERE c.deleted_at IS NULL AND i.paid_at IS NULL AND i.due_date<clock.today
 UNION ALL SELECT 'access',c.id,c.id,c.name,'E-mail do cliente pendente para cadastro próprio',NULL,NULL,'acesso',NULL
 FROM workspace_clients c LEFT JOIN process_accounts a ON a.client_id=c.id WHERE c.deleted_at IS NULL AND a.client_id IS NULL AND trim(COALESCE(c.email,''))=''
 ) `;

export async function handleOperationsApi(request:Request,db:Database|undefined,actor:Actor,now=Date.now()) {
 if(!actor||!canManageClientRecords(actor.username)||!actor.sections.includes('clientes'))
  return json({error:'Acesso restrito à administração principal.'},403);
 const primary=canAccessClients(actor.username)&&actor.sections.includes('reservas');
 if(!db)return json({error:'Banco indisponível.'},503);
 if(request.method!=='GET')return json({error:'Método não permitido.'},405);
 const url=new URL(request.url),today=businessDay(now);
 try{
  if(url.pathname==='/api/admin/operations/summary'){
   if(!primary)return json({error:'Painel geral restrito à administração principal.'},403);
   const filter=url.searchParams.get('filter')??'overdue';
   if(!OPERATION_FILTERS.includes(filter as typeof OPERATION_FILTERS[number]))return json({error:'Filtro inválido.'},400);
   const {page,pageSize}=pageParams(url),soon=addCalendarDays(today,7);
   const counts=(await db.prepare(pending+'SELECT kind,COUNT(*) total FROM pending GROUP BY kind').bind(today,soon).all<{kind:string;total:number}>()).results;
   const totals=Object.fromEntries(OPERATION_FILTERS.map(key=>[key,counts.find(c=>c.kind===key)?.total??0]));
   const paging=pagination(totals[filter],page,pageSize);
   const items=(await db.prepare(pending+'SELECT * FROM pending WHERE kind=? ORDER BY due_date IS NULL,due_date,client_name COLLATE NOCASE,id LIMIT ? OFFSET ?')
    .bind(today,soon,filter,pageSize,(paging.page-1)*pageSize).all()).results;
   return json({today,totals,filter,items:items.map((item:any)=>item.module==='engenharia'?{...item,responsible:'engenheira_demo'}:item),pagination:paging});
  }
  const match=/^\/api\/admin\/operations\/clients\/([\w-]{1,80})$/.exec(url.pathname);
  if(!match)return json({error:'Operação não encontrada.'},404);
  const id=match[1];
  const client=await db.prepare('SELECT id,name,email,phone,terrain_description,construction_progress FROM workspace_clients WHERE id=? AND deleted_at IS NULL').bind(id).first();
  if(!client)return json({error:'Cliente não encontrado.'},404);
  const permissions={finance:primary,process:primary,access:primary,projects:primary||actor.sections.includes('projetos'),engineering:canAccessEngineering(actor.username)&&(primary||actor.sections.includes('engenharia'))};
  const scope="(?=1 OR (module='engenharia' AND ?=1) OR (module='projetos' AND ?=1 AND (responsible=? OR ?=1)))";
  const scopeArgs=[primary?1:0,permissions.engineering?1:0,permissions.projects?1:0,actor.username,canAccessAllProjects(actor.username)?1:0];
  const [projectCounts,projects,requirements,requirementCounts,documents,finance,installments,account]=await Promise.all([
   db.prepare(`SELECT module,COUNT(*) total,SUM(CASE WHEN status<>'concluido' THEN 1 ELSE 0 END) pending,SUM(CASE WHEN status<>'concluido' AND due_date<? THEN 1 ELSE 0 END) overdue FROM engineering_projects WHERE client_id=? AND ${scope} GROUP BY module`).bind(today,id,...scopeArgs).all(),
   db.prepare('SELECT id,title,status,responsible,due_date,module FROM engineering_projects WHERE client_id=? AND '+scope+' ORDER BY status=\'concluido\',due_date IS NULL,due_date,created_at DESC LIMIT 20').bind(id,...scopeArgs).all(),
   db.prepare('SELECT id,title,received FROM workspace_requirements WHERE client_id=? ORDER BY received,title LIMIT 100').bind(id).all(),
   db.prepare('SELECT COUNT(*) total,COALESCE(SUM(CASE WHEN received=0 THEN 1 ELSE 0 END),0) pending FROM workspace_requirements WHERE client_id=?').bind(id).first(),
   db.prepare(`SELECT section,category,COUNT(*) total FROM workspace_files WHERE deleted_at IS NULL AND ((section='clientes' AND client_id=?) OR project_id IN(SELECT id FROM engineering_projects WHERE client_id=? AND ${scope})) GROUP BY section,category`).bind(id,id,...scopeArgs).all(),
   primary?db.prepare(`SELECT COUNT(*) total,COALESCE(SUM(CASE WHEN status='pendente' THEN valor ELSE 0 END),0) pending_cents,COALESCE(SUM(CASE WHEN status='pendente' AND vencimento<? THEN valor ELSE 0 END),0) overdue_cents FROM faturas WHERE client_id=?`).bind(today,id).first():Promise.resolve(null),
   db.prepare(`SELECT COUNT(*) total,COALESCE(SUM(CASE WHEN paid_at IS NULL THEN amount_cents ELSE 0 END),0) pending_cents,COALESCE(SUM(CASE WHEN paid_at IS NULL AND due_date<? THEN amount_cents ELSE 0 END),0) overdue_cents FROM workspace_installments WHERE client_id=?`).bind(today,id).first(),
   primary?db.prepare('SELECT username,initial_completed,disabled FROM process_accounts WHERE client_id=?').bind(id).first():Promise.resolve(null),
  ]);
  return json({today,client,permissions,projectCounts:projectCounts.results,projects:projects.results.map((p:any)=>p.module==='engenharia'?{...p,responsible:'engenheira_demo'}:p),requirements:requirements.results,requirementCounts,documents:documents.results,finance,installments,account});
 }catch(error){return json({error:error instanceof Error&&/Paginação/.test(error.message)?error.message:'Não foi possível consultar o painel. Tente atualizar.'},error instanceof Error&&/Paginação/.test(error.message)?400:503);}
}
