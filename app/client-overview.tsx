'use client';
import ClientUsernameEditor from './client-username-editor';
import {useEffect,useState} from 'react';
import {FileText,FolderKanban,Wallet,KeyRound,RefreshCw} from 'lucide-react';
import {operationsRequest} from './operations-overview';
import {processRequest} from './process-shared';
import {deadlineState,DEADLINE_LABELS,displayDueDate} from '@/lib/project-deadline';

type Account={username:string;initial_completed:number;disabled:number}|null;
type Project={id:string;title:string;status:string;responsible:string;due_date:string|null;module:string};
type Detail={today:string;permissions:{finance:boolean;process:boolean;access:boolean;projects:boolean;engineering:boolean};client:{id:string;name:string};projectCounts:{module:string;total:number;pending:number;overdue:number}[];projects:Project[];requirements:{id:string;title:string;received:number}[];requirementCounts:{total:number;pending:number};documents:{section:string;category:string;total:number}[];finance:{total:number;pending_cents:number;overdue_cents:number}|null;installments:{total:number;pending_cents:number;overdue_cents:number};account:Account};
const money=(cents:number)=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export default function ClientOverview({clientId,open,accessOnly=false}:{clientId:string;open:(area:string,projectId?:string)=>void;accessOnly?:boolean}){
 const [data,setData]=useState<Detail|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let active=true;setLoading(true);const controller=new AbortController();
  operationsRequest('clients/'+encodeURIComponent(clientId),controller.signal).then(r=>{if(active){setData(r);setError('');}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;controller.abort();};
 },[clientId,refresh]);
 return <section className="client-overview"><div className="workspace-toolbar"><div><h3>{accessOnly?'Acesso individual do cliente':'Visão geral do cliente'}</h3><p>{accessOnly?'Crie e consulte o login vinculado a este cadastro.':'Todos os módulos desta ficha usam o mesmo cadastro e preservam o histórico existente.'}</p></div><button className="operations-refresh" type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={15}/>Atualizar ficha</button></div>
 {error&&<p role="alert" className="workspace-error">{error}</p>}
 {loading?<p role="status">Carregando ficha…</p>:!data?<p>Não foi possível carregar a ficha. Tente atualizar.</p>:accessOnly&&!data.permissions.access?<p>A gestão de logins continua restrita à administração.</p>:accessOnly?<ClientAccess clientId={clientId} name={data.client.name} account={data.account} changed={()=>setRefresh(n=>n+1)}/>:<>
  <div className="client-overview-grid"><button onClick={()=>open('Documentos / Processos')}><FileText size={21}/><span>Documentos e anexos</span><strong>{data.documents.filter(row=>row.section==='clientes').reduce((sum,row)=>sum+row.total,0)}</strong><small>{data.requirementCounts.pending} {data.requirementCounts.pending===1?'documento solicitado pendente':'documentos solicitados pendentes'}</small></button>
   {['projetos','engenharia'].filter(module=>module==='engenharia'?data.permissions.engineering:data.permissions.projects).map(module=>{const count=data.projectCounts.find(c=>c.module===module);return <button key={module} onClick={()=>open(module==='projetos'?'Projetos':'Engenharia/Medição')}><FolderKanban size={21}/><span>{module==='projetos'?'Projetos':'Engenharia/Medição'}</span><strong>{count?.pending??0}</strong><small>{count?.overdue??0} em atraso · {count?.total??0} no total</small></button>;})}
   {data.finance&&<button onClick={()=>open('Financeiro')}><Wallet size={21}/><span>Faturas pendentes</span><strong className="money">{money(data.finance.pending_cents)}</strong><small>{money(data.finance.overdue_cents)} em atraso</small></button>}
   <button onClick={()=>open('Parcelas')}><Wallet size={21}/><span>Parcelas em aberto</span><strong className="money">{money(data.installments.pending_cents)}</strong><small>{money(data.installments.overdue_cents)} em atraso</small></button>
   {data.permissions.access&&<button onClick={()=>open('Acesso')}><KeyRound size={21}/><span>Login do cliente</span><strong className="account">{!data.account?'Cadastro próprio':data.account.disabled?'Bloqueado':data.account.initial_completed?'Ativo':'Primeiro acesso'}</strong><small>{data.account?.username||'Pelo e-mail confirmado do cliente'}</small></button>}
  </div>
  <div className="client-overview-columns"><section><h4>Solicitações e prazos</h4>{!data.projects.length?<p>Nenhuma solicitação cadastrada.</p>:<ul className="client-overview-list">{data.projects.map(p=><li key={p.id}><div><b>{p.title}</b><span>{p.module==='engenharia'?'Engenharia/Medição':'Projetos'} · {p.responsible||'Sem responsável'}{p.due_date?' · '+displayDueDate(p.due_date):''}</span><span className={'deadline-badge '+deadlineState(p.status,p.due_date,data.today)}>{DEADLINE_LABELS[deadlineState(p.status,p.due_date,data.today)]}</span></div><button type="button" onClick={()=>open(p.module==='engenharia'?'Engenharia/Medição':'Projetos',p.id)}>Abrir</button></li>)}</ul>}<small>Até 20 solicitações nesta visão. Use as abas para consultar todas.</small></section>
   <section><h4>Documentos solicitados</h4>{!data.requirements.length?<p>Nenhum documento foi marcado como obrigatório para este cliente.</p>:<ul className="client-overview-list">{data.requirements.map(r=><li key={r.id}><b>{r.title}</b><span className={'deadline-badge '+(r.received?'completed':'soon')}>{r.received?'Recebido':'Pendente'}</span></li>)}</ul>}<p className="process-help">{data.requirements.length} de {data.requirementCounts.total} documentos solicitados nesta visão.</p><button className="operations-refresh" type="button" onClick={()=>open('Documentos / Processos')}>Gerenciar documentos</button></section>
  </div><p className="process-help">Faturas e parcelas mantêm controles separados. O percentual físico da obra continua independente das etapas do processo.</p>
 </>}
 </section>;
}
function ClientAccess({clientId,name,account,changed}:{clientId:string;name:string;account:Account;changed:()=>void}){
 const [issued,setIssued]=useState<{username:string;password:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[copied,setCopied]=useState(false);
 async function create(){if(busy||account)return;setBusy(true);setError('');try{const result=await processRequest('client-access',{clientId});setIssued(result);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function copy(){if(!issued)return;try{await navigator.clipboard.writeText(`Mega Engenharia — ${name}\nEndereço: ${window.location.origin}/login\nUsuário: ${issued.username}\nSenha inicial: ${issued.password}\nCrie sua própria senha no primeiro acesso.`);setCopied(true);}catch{setError('Não foi possível copiar. Selecione os dados e copie manualmente.');}}
 return <div className="client-access-card"><p>O cliente pode criar sua própria conta com o e-mail dos contatos deste processo e confirmar o e-mail recebido. O acesso abre somente seu processo e financeiro. Não é necessário gerar um login.</p><a className="btn" href="/login?cadastro=cliente&amp;retorno=/acompanhar">Abrir cadastro do cliente</a><p><b>Situação:</b> {issued?'Aguardando primeiro acesso':!account?'Cliente cria a própria conta':account.disabled?'Bloqueado':account.initial_completed?'Ativo':'Aguardando primeiro acesso'}</p>{account&&<p><b>Usuário:</b> {account.username}</p>}
  {!account&&!issued&&<button className="btn workspace-primary" disabled={busy} onClick={()=>void create()}>{busy?'Criando…':'Criar acesso manual (opcional)'}</button>}
  {(issued||account)&&<ClientUsernameEditor clientId={clientId} username={issued?.username||account?.username||''} disabled={busy} onSaved={username=>{setIssued(old=>old?{...old,username}:null);changed();}}/>}
  {issued&&<section className="process-credentials" role="status"><h4>Login criado para {name}</h4><p><b>Usuário:</b> <code>{issued.username}</code></p><p><b>Senha inicial:</b> <code>{issued.password}</code></p><p>A senha aparece somente agora. O cliente deve trocá-la no primeiro acesso.</p><div className="process-inline-actions"><button onClick={()=>void copy()}>{copied?'Dados copiados':'Copiar dados de acesso'}</button><button onClick={()=>{setIssued(null);changed();}}>Ocultar senha e atualizar</button></div></section>}
  {error&&<p role="alert" className="workspace-error">{error}</p>}
  {account&&<a className="client-login-manage" href={'/administrador/processos?cliente='+encodeURIComponent(clientId)}>Redefinir senha ou bloquear no acompanhamento</a>}
 </div>;
}
