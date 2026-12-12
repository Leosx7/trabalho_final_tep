'use client';
import type { ActionResponse } from '@/lib/process-action-response';
export type Stage={id:string;title:string;description:string;position:number;version:number;status:string;state_version:number;archived?:number};
export type Update={id:string;stage_title:string|null;status:string|null;message:string;created_at:string};
export type Paging={page:number;totalPages:number;total:number;pageSize:number};
export type ProcessDetail={client:{id:string;name:string;construction_progress:number|null;property_version:number};stages:Stage[];updates:Update[];pagination:Paging;latestUpdate:Update|null;clientAction:string;clientActionAttachment:boolean;actionResponse:ActionResponse|null;clientActionVersion?:number;account?:{username:string;initial_completed:number;disabled:number}|null};
export const ACTION_RESPONSE_STATUS: Record<ActionResponse['status'],string> = {
 em_analise:'Em análise', aceito:'Aceito', corrigir:'Precisa corrigir',
};
export const STATUS:Record<string,string>={pendente:'Pendente',em_andamento:'Em andamento',concluido:'Concluído'};
export async function processRequest(path:string,data?:unknown,method='POST',client=false){
 const multipart=data instanceof FormData;
 const headers={'X-Mega-Intent':client?'process-client':'process-admin',...(!multipart?{'Content-Type':'application/json'}:{})};
 const response=await fetch('/api/process-'+(client?'client/':'admin/')+path,{
  method:data===undefined&&method==='POST'?'GET':method,credentials:'same-origin',cache:'no-store',headers,
  body:multipart?data:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(multipart?120000:15000)
 });
 const body=await response.json();if(!response.ok)throw new Error(body?.error??'Não foi possível concluir.');return body;
}
export function ProcessPager({paging,change,busy=false}:{paging:Paging;change:(page:number)=>void;busy?:boolean}){return <div className="process-pager"><span>{paging.total} registros · Página {paging.page} de {paging.totalPages}</span><div><button type="button" disabled={busy||paging.page<=1} onClick={()=>change(paging.page-1)}>Anterior</button><button type="button" disabled={busy||paging.page>=paging.totalPages} onClick={()=>change(paging.page+1)}>Próxima</button></div></div>;}
export function ProcessProgress({stages,clientView=false}:{stages:Stage[];clientView?:boolean}){
 const completed=stages.filter(s=>s.status==='concluido').length;const percent=stages.length?Math.round(completed/stages.length*100):0;
 return <section id={clientView?'etapas-do-processo':undefined} className="process-progress"><div className="process-progress-heading"><h3>Etapas do processo</h3><strong>{completed} de {stages.length} concluídas</strong></div><progress value={percent} max={100} aria-label="Etapas concluídas"/><p className="process-help">O progresso considera as etapas concluídas e não representa um prazo de entrega.</p>{!stages.length?<div className="workspace-empty">As etapas estão sendo organizadas pela Mega. As atualizações já podem ser acompanhadas abaixo.</div>:<ol className="process-stage-list">{stages.map((s,i)=><li key={s.id} className={'process-stage '+s.status}><span className="process-step-number">{s.status==='concluido'?'✓':i+1}</span><div><h4>{s.title}</h4>{
 clientView&&s.status==='concluido'&&s.description?
 <details className="process-stage-details"><summary>Ver detalhes</summary><p>{s.description}</p></details>:
 s.description&&<p>{s.description}</p>
}</div><span className={'process-status '+s.status}>{STATUS[s.status]}</span></li>)}</ol>}</section>;
}
export function ProcessTimeline({updates,edit,remove}:{updates:Update[];edit?:(u:Update)=>void;remove?:(u:Update)=>void}){
 return <section className="process-timeline"><h3>Atualizações</h3>{!updates.length?<p className="workspace-empty">Nenhuma atualização publicada.</p>:<ol>{updates.map(u=><li key={u.id}><time dateTime={u.created_at}>{new Date(u.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})}</time>{u.stage_title&&<strong>{u.stage_title} <span className={'process-status '+u.status}>{STATUS[u.status??'']}</span></strong>}<p>{u.message}</p>{edit&&remove&&<div className="process-inline-actions"><button onClick={()=>edit(u)} type="button">Corrigir texto</button><button className="process-delete-update" onClick={()=>remove(u)} type="button">Excluir atualização</button></div>}</li>)}</ol>}</section>;
}
