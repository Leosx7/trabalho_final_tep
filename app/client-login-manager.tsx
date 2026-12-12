'use client';
import {useEffect,useState} from 'react';
import {ProcessPager,processRequest,type Paging} from './process-shared';
type Client={id:string;name:string;username:string|null;initial_completed:number|null;disabled:number|null};
type Issued={clientName:string;username:string;password:string;loginPath:string};
export default function ClientLoginManager(){
 const [clients,setClients]=useState<Client[]>([]),[paging,setPaging]=useState<Paging|null>(null);
 const [search,setSearch]=useState(''),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [issued,setIssued]=useState<Issued|null>(null),[copied,setCopied]=useState(false);
 useEffect(()=>{
  let active=true;setLoading(true);
  const timer=setTimeout(()=>{
   processRequest('client-access?'+new URLSearchParams({q:search,page:String(page)}))
    .then(r=>{if(active){setClients(r.clients);setPaging(r.pagination);setError('');}})
    .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
  },250);
  return()=>{active=false;clearTimeout(timer);};
 },[search,page,refresh]);
 async function create(client:Client){
  if(busy||client.username)return;
  setBusy(true);setError('');setIssued(null);setCopied(false);
  try{
   const result=await processRequest('client-access',{clientId:client.id});
   setIssued({clientName:client.name,...result});setRefresh(r=>r+1);
  }catch(e){setError((e as Error).message+' Atualize a lista antes de tentar novamente.');}
  finally{setBusy(false);}
 }
 async function copy(){
  if(!issued)return;
  try{await navigator.clipboard.writeText(`Mega Engenharia — acesso de ${issued.clientName}\nEndereço: ${window.location.origin}${issued.loginPath}\nUsuário: ${issued.username}\nSenha inicial: ${issued.password}\nNo primeiro acesso, crie sua própria senha.`);setCopied(true);}
  catch{setError('Não foi possível copiar. Selecione os dados abaixo e copie manualmente.');}
 }
 return <section aria-label="Gerenciar logins dos clientes">
  <div className="workspace-toolbar"><p>Selecione um cliente já cadastrado. O usuário e a senha inicial serão gerados para você repassar a ele.</p><a className="btn" href="/administrador/clientes">Cadastrar cliente</a></div>
  {issued&&<section className="process-access client-login-issued" role="status" aria-label="Login criado"><h2>Login criado para {issued.clientName}</h2><p>Guarde os dados agora. Esta senha não poderá ser consultada novamente.</p>
   <dl><dt>Endereço</dt><dd>{typeof window!=='undefined'?window.location.origin:''}{issued.loginPath}</dd><dt>Usuário</dt><dd><code>{issued.username}</code></dd><dt>Senha inicial</dt><dd><code>{issued.password}</code></dd></dl>
   <p>O cliente pode entrar na tela principal usando o usuário fornecido pela Mega. Ele deverá trocar a senha no primeiro acesso.</p>
   <div className="process-inline-actions"><button type="button" onClick={()=>void copy()}>{copied?'Dados copiados':'Copiar dados de acesso'}</button><button type="button" onClick={()=>setIssued(null)}>Ocultar senha</button></div>
  </section>}
  <div className="process-search-row"><label>Buscar cliente<input value={search} maxLength={160} placeholder="Nome do cliente" disabled={busy} onChange={e=>{setSearch(e.target.value);setPage(1);setIssued(null);}}/></label><button type="button" disabled={loading||busy} onClick={()=>setRefresh(r=>r+1)}>Atualizar lista</button></div>
  {error&&<p role="alert" className="workspace-error">{error}</p>}
  {loading?<p role="status">Carregando acessos…</p>:!clients.length?<p className="workspace-empty">Nenhum cliente encontrado.</p>:<div className="client-login-table-wrap"><table className="client-login-table"><caption>Acessos dos clientes</caption><thead><tr><th scope="col">Cliente</th><th scope="col">Usuário</th><th scope="col">Situação</th><th scope="col">Acesso</th></tr></thead><tbody>{clients.map(c=><tr key={c.id}><th scope="row">{c.name}</th><td>{c.username||'E-mail confirmado'}</td><td>{!c.username?'Cadastro pelo cliente':c.disabled?'Bloqueado':c.initial_completed?'Ativo':'Aguardando primeiro acesso'}</td><td>{c.username?<a className="client-login-manage" href={'/administrador/processos?cliente='+encodeURIComponent(c.id)}>Gerenciar acesso</a>:<button type="button" className="btn workspace-primary" disabled={busy} onClick={()=>void create(c)} aria-label={'Criar login de '+c.name}>{busy?'Aguarde…':'Criar login opcional'}</button>}</td></tr>)}</tbody></table></div>}
  {paging&&<ProcessPager paging={paging} busy={loading||busy} change={n=>{setPage(n);setIssued(null);}}/>}
  <p className="process-help">O cliente pode criar sua conta com o mesmo e-mail salvo nos contatos do processo e confirmá-lo. Não é necessário criar login manual. Cada login permite consultar somente o processo e o financeiro do próprio cliente. Para redefinir uma senha ou bloquear um acesso existente, use “Gerenciar acesso”.</p>
 </section>;
}
