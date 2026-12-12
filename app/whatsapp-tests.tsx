'use client';
import WhatsAppWebhookSetup from './whatsapp-webhook-setup';
import {useEffect,useRef,useState} from 'react';
import {MessageCircle,ShieldCheck,AlertCircle} from 'lucide-react';
type Event={id:string;label:string;message:string;ready:boolean;templateConfigured:boolean};
type Config={recipient:string|null;enabled:boolean;missing:string[];events:Event[]};
export default function WhatsAppTests(){
 const [config,setConfig]=useState<Config|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(''),[results,setResults]=useState<Record<string,{text:string;error:boolean}>>({});
 const lock=useRef(false);
 useEffect(()=>{const controller=new AbortController();fetch('/api/admin/whatsapp-tests',{credentials:'same-origin',signal:controller.signal}).then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.error);setConfig(data);}).catch(e=>{if(e.name!=='AbortError')setError('Não foi possível abrir os testes. Atualize a página.');});return()=>controller.abort();},[]);
 async function run(event:Event,mode:'simulate'|'send'){
  if(lock.current)return;lock.current=true;setBusy(event.id);setResults(old=>({...old,[event.id]:{text:'',error:false}}));
  try{
   const response=await fetch('/api/admin/whatsapp-tests',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Mega-Intent':'whatsapp-tests'},body:JSON.stringify({event:event.id,mode,requestId:crypto.randomUUID()}),signal:AbortSignal.timeout(25000)});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível concluir o teste.');
   setResults(old=>({...old,[event.id]:{text:data.status,error:false}}));
  }catch(e){setResults(old=>({...old,[event.id]:{text:e instanceof Error&&e.name!=='TimeoutError'&&e.message!=='Failed to fetch'?e.message:'Não foi possível confirmar o resultado. Confira o WhatsApp antes de tentar novamente.',error:true}}));}
  finally{lock.current=false;setBusy('');}
 }
 if(error)return <div className="workspace-error" role="alert">{error}</div>;
 if(!config)return <p role="status">Carregando ambiente de testes…</p>;
 return <div className="wa-tests"><section className="wa-test-status"><ShieldCheck size={24}/><div><h2>Destino fixo dos testes</h2><p>{config.recipient?`+${config.recipient}`:'Número ainda não configurado'}</p><p>{config.enabled?'Teste de conexão habilitado. Os avisos da Mega precisam dos próprios modelos aprovados.':'Modo de simulação ativo. Os envios reais estão desativados.'}</p></div></section>
 {(config.missing.length>0||config.events.some(e=>!e.templateConfigured))&&<div className="wa-test-setup"><h2>O que falta para enviar</h2><ul>{config.missing.map(item=><li key={item}>{item}</li>)}{config.events.filter(e=>!e.templateConfigured).map(event=><li key={event.id}>Modelo aprovado: {event.label}</li>)}</ul><p>Confirme também este destinatário no painel da Meta. As credenciais são configuradas de forma privada no servidor.</p></div>}
 <WhatsAppWebhookSetup/><div className="wa-test-grid">{config.events.map(event=><section className="wa-test-card" key={event.id}><MessageCircle size={26}/><h2>{event.label}</h2><p className="wa-test-message">{event.message}</p>{event.id==='weekly_project'&&<p className="wa-test-note">A cobrança semanal pertence somente a Projetos. Engenharia/Medição não recebe cobrança.</p>}<div className="wa-test-actions"><button className="btn workspace-secondary" disabled={Boolean(busy)} onClick={()=>void run(event,'simulate')}>{busy===event.id?'Processando…':'Simular aviso'}</button><button className="btn workspace-primary" disabled={Boolean(busy)||!event.ready} onClick={()=>void run(event,'send')}>Enviar teste no WhatsApp</button></div>{!event.ready&&<p className="wa-test-note">Envio indisponível até concluir a configuração deste aviso.</p>}{results[event.id]?.text&&<div className={results[event.id].error?'workspace-error':'workspace-success'} role={results[event.id].error?'alert':'status'}>{results[event.id].error&&<AlertCircle size={18}/>} {results[event.id].text}</div>}</section>)}</div></div>;
}
