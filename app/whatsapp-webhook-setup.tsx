'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
type Status={messageId:string;status:string;errorCode:number|null;explanation:string|null;receivedAt:string};
type Setup={callbackUrl:string;verifyToken:string|null;secretConfigured:boolean;statuses:Status[]};
export default function WhatsAppWebhookSetup(){
 const [data,setData]=useState<Setup|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [refreshing,setRefreshing]=useState(false),[checkedAt,setCheckedAt]=useState(''),[refreshNotice,setRefreshNotice]=useState('');
 const refreshLock=useRef(false);
 async function refresh(){
  if(refreshLock.current)return;
  refreshLock.current=true;setRefreshing(true);setError('');setRefreshNotice('');
  try{
   const r=await fetch('/api/admin/whatsapp-tests/webhook',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(r.status===401||r.status===403)throw new Error('Sua sessão não permite consultar os retornos. Entre novamente como admin_demo.');
   if(!r.ok)throw new Error('Não foi possível consultar os retornos da Meta. Tente novamente.');
   const body=await r.json();if(!Array.isArray(body.statuses))throw new Error('A consulta retornou dados incompletos. Tente novamente.');
   setData(body);setCheckedAt(new Date().toLocaleString('pt-BR'));
   setRefreshNotice(body.statuses.length?'Consulta concluída. Os últimos retornos recebidos estão abaixo.':'Consulta concluída. O site ainda não recebeu nenhum retorno de entrega da Meta. Isso não confirma entrega nem falha.');
  }catch(e){setError(e instanceof Error&&['TimeoutError','AbortError'].includes(e.name)?'A consulta demorou demais. Clique em Atualizar retornos para tentar novamente.':e instanceof Error&&e.message!=='Failed to fetch'&&e.name!=='SyntaxError'?e.message:'Não foi possível consultar os retornos da Meta. Confira sua conexão e tente novamente.');}
  finally{refreshLock.current=false;setRefreshing(false);}
 }
 useEffect(()=>{void refresh();},[]);
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const input=form.elements.namedItem('appSecret') as HTMLInputElement;setBusy(true);setError('');setNotice('');try{const r=await fetch('/api/admin/whatsapp-tests/webhook',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Mega-Intent':'whatsapp-tests'},body:JSON.stringify({appSecret:input.value.trim()}),signal:AbortSignal.timeout(15000)});const body=await r.json();if(!r.ok)throw new Error(body.error);form.reset();setNotice(body.status);await refresh();}catch(e){setError(e instanceof Error&&e.message!=='Failed to fetch'?e.message:'Não foi possível salvar. Tente novamente.');}finally{input.value='';setBusy(false);}}
 const labels:Record<string,string>={sent:'Enviada pela Meta',delivered:'Entregue',read:'Lida',failed:'Falha na entrega'};
 return <section className="wa-test-setup"><h2>Retorno de entrega da Meta</h2><p>Configure estes dados no campo Webhooks do painel da Meta e assine o evento <strong>messages</strong>. A aprovação da URL confirma a conexão; os status reais dependem da configuração e das regras do aplicativo na Meta.</p>
 <div className="workspace-toolbar wa-return-toolbar"><h3>Últimos retornos de entrega</h3><button type="button" className="btn workspace-primary" disabled={refreshing||busy} aria-busy={refreshing} onClick={()=>void refresh()}>{refreshing?'Consultando…':'Atualizar retornos'}</button></div>
 <div aria-live="polite" aria-atomic="true">{refreshing?<p role="status">Consultando os retornos recebidos da Meta…</p>:refreshNotice&&<p className="workspace-success" role="status">{refreshNotice}</p>}</div>
 {checkedAt&&<p className="wa-test-note">Última consulta concluída: {checkedAt}</p>}
 {data&&<><label>URL de callback<input readOnly value={data.callbackUrl}/></label><label>Token de verificação<input readOnly value={data.verifyToken||'Aguardando configuração'}/></label><p>{data.secretConfigured?'Chave do aplicativo configurada para validar os retornos.':'Falta a chave secreta do aplicativo para validar os retornos da Meta.'}</p><details><summary>{data.secretConfigured?'Substituir chave secreta do aplicativo':'Cadastrar chave secreta do aplicativo'}</summary><p>No painel da Meta: Configurações do app → Básico → Chave secreta do aplicativo. Cole apenas neste campo protegido; ela será criptografada e não ficará visível após salvar. Esta chave é diferente do token de acesso.</p><form onSubmit={save}><label>Chave secreta do aplicativo<input name="appSecret" type="password" autoComplete="off" required minLength={32} maxLength={32} pattern="[a-fA-F0-9]{32}"/></label><button className="btn workspace-primary" disabled={busy}>{busy?'Salvando…':'Salvar chave protegida'}</button></form></details>{!!data.statuses.length&&<ul>{data.statuses.map((status,i)=><li key={status.messageId+status.status+i}><strong>{labels[status.status]||status.status}</strong> · {new Date(status.receivedAt).toLocaleString('pt-BR')}{status.errorCode!==null&&<p>Código {status.errorCode}: {status.explanation}</p>}</li>)}</ul>}</>}
 {error&&<p className="workspace-error" role="alert">{error}</p>}{notice&&<p className="workspace-success" role="status">{notice}</p>}</section>;
}
