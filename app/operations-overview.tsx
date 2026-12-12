'use client';
import {useEffect,useState} from 'react';
import {Clock3,ClipboardList,FileWarning,RefreshCw} from 'lucide-react';
import {ProcessPager,type Paging} from './process-shared';
import {displayDueDate} from '@/lib/project-deadline';

export const OPERATION_LABELS:Record<string,string>={requests:'Solicitações abertas',overdue:'Solicitações atrasadas',soon:'Vencem em até 7 dias',unassigned:'Sem responsável',documents:'Documentos faltando',invoices:'Faturas em atraso',installments:'Parcelas em atraso',access:'Clientes sem e-mail de acesso'};
type Item={kind:string;id:string;client_id:string;client_name:string;title:string;due_date:string|null;responsible:string|null;module:string;amount_cents:number|null};
type Summary={today:string;totals:Record<string,number>;filter:string;items:Item[];pagination:Paging};
export async function operationsRequest(path:string,signal?:AbortSignal){
 const response=await fetch('/api/admin/operations/'+path,{credentials:'same-origin',cache:'no-store',signal});
 const body=await response.json();if(!response.ok)throw new Error(body.error||'Não foi possível consultar as pendências.');return body;
}
export function clientWorkspaceLink(id:string,area='ficha',project?:string){
 const query=new URLSearchParams({cliente:id,area});if(project)query.set('project',project);
 return '/administrador/clientes?'+query;
}
function itemLink(item:Item){
 const area=['requests','overdue','soon','unassigned'].includes(item.kind)?(item.module==='engenharia'?'engenharia':'projetos')
  :item.kind==='documents'?'documentos':item.kind==='invoices'?'financeiro':item.kind==='installments'?'parcelas':'acesso';
 return clientWorkspaceLink(item.client_id,area,['projetos','engenharia'].includes(area)?item.id:undefined);
}
export default function OperationsOverview(){
 const [data,setData]=useState<Summary|null>(null),[filter,setFilter]=useState('overdue'),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
 const [loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{let active=true;const controller=new AbortController();setLoading(true);
  operationsRequest('summary?'+new URLSearchParams({filter,page:String(page)}),controller.signal)
   .then(result=>{if(active){setData(result);setError('');}}).catch(e=>{if(active)setError(e instanceof Error&&e.name==='AbortError'?'Consulta interrompida. Tente atualizar.':e.message);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;controller.abort();};
 },[filter,page,refresh]);
 return <section className="dashboard-section operations-overview" aria-labelledby="operations-heading">
  <div className="dashboard-section-heading"><div><div className="eyebrow"><ClipboardList size={16}/>Rotina da Mega</div><h2 id="operations-heading">O que precisa de atenção</h2><p>Abra uma categoria para resolver as pendências na ficha do cliente.</p></div>
   <button type="button" className="operations-refresh" disabled={loading} onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={16}/>{loading?'Atualizando…':'Atualizar painel'}</button></div>
  <div className="operations-cards">{Object.entries(OPERATION_LABELS).map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} className={'operation-card '+(key==='overdue'?'urgent':'')} onClick={()=>{setFilter(key);setPage(1);}}><span>{label}</span><strong>{data?.totals[key]??'—'}</strong><small>Ver pendências →</small></button>)}</div>
  <div className="operations-list-heading"><h3>{OPERATION_LABELS[filter]}</h3>{data&&<span><Clock3 size={14}/>Referência: {displayDueDate(data.today)}</span>}</div>
  {error&&<p role="alert" className="workspace-error">{error} Os números exibidos podem estar desatualizados.</p>}
  {loading?<p role="status">Consultando pendências…</p>:!data||data.filter!==filter?<p>Não foi possível carregar esta categoria. Use Atualizar painel.</p>:!data.items.length?<div className="operations-empty"><FileWarning size={24}/><p>Nenhuma pendência nesta categoria.</p></div>:<ul className="operations-items">{data.items.map(item=><li key={item.kind+item.id}><div><span className="eyebrow">{item.client_name}</span><h4>{item.title}</h4><p>{item.module==='engenharia'?'Engenharia/Medição':item.module==='projetos'?'Projetos':OPERATION_LABELS[item.kind]}{item.due_date?' · '+displayDueDate(item.due_date):''}{item.responsible?' · '+item.responsible:''}{item.amount_cents!==null?' · '+(item.amount_cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):''}</p></div><a href={itemLink(item)}>Abrir na ficha <span aria-hidden="true">↗</span></a></li>)}</ul>}
  {data?.filter===filter&&<ProcessPager paging={data.pagination} change={setPage} busy={loading}/>}
  <p className="process-help">As categorias podem incluir a mesma solicitação. Faturas e parcelas são exibidas separadamente; os valores não são somados entre esses cadastros.</p>
 </section>;
}
