'use client';
import {useEffect,useId,useState} from 'react';
import type {FormEvent} from 'react';
import type {Api} from './api';
export type ClientPortal={id:string;name:string;terrain_description:string;construction_progress:number|null;version:number;updated_at:string};
type State<T>={data?:T;error?:string};
function useJson<T>(api:Api,path:string,revision=0){
 const key=path+':'+revision;
 const [state,setState]=useState<State<T>&{key?:string}>({});
 useEffect(()=>{
  const controller=new AbortController();setState({});
  api<T>(path,{signal:controller.signal}).then(data=>{
   if(!controller.signal.aborted)setState({data,key});
  }).catch(e=>{if(!controller.signal.aborted)setState({error:e instanceof Error?e.message:'Falha ao carregar.',key});});
  return ()=>controller.abort();
 },[api,path,revision,key]);
 return state.key===key?state:{};
}
export function ProgressRing({value}:{value:number|null}){
 if(value===null)return <p>Percentual da obra ainda não informado</p>;
 if(!Number.isInteger(value)||value<0||value>100)return <p role="alert">Percentual inválido</p>;
 return <figure style={{margin:0}}>
  <svg viewBox="0 0 120 120" width="180" height="180" role="img" aria-label={`Obra ${value}% concluída`}>
   <circle cx="60" cy="60" r="48" fill="none" stroke="#e2e8f0" strokeWidth="10"/>
   <circle cx="60" cy="60" r="48" fill="none" stroke="#047857" strokeWidth="10"
    pathLength="100" strokeDasharray={`${value} ${100-value}`} transform="rotate(-90 60 60)"/>
   <text x="60" y="67" textAnchor="middle" fill="currentColor" fontSize="23">{value}%</text>
  </svg><figcaption>Progresso da obra</figcaption>
 </figure>;
}
export function ProcessProgress({api,clientId}:{api:Api;clientId:string}){
 const state=useJson<ClientPortal>(api,`/${encodeURIComponent(clientId)}/portal`);
 if(state.error)return <p role="alert">{state.error}</p>;
 if(!state.data)return <p role="status">Carregando progresso…</p>;
 return <ProgressRing value={state.data.construction_progress}/>;
}
function TerrainForm({api,client,onSaved}:{api:Api;client:ClientPortal;onSaved:()=>void}){
 const label=useId();const [terrain,setTerrain]=useState(client.terrain_description);
 const [progress,setProgress]=useState(client.construction_progress===null?'':String(client.construction_progress));
 const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');
 async function save(event:FormEvent){
  event.preventDefault();setBusy(true);setMessage('');
  try{
   await api(`/${client.id}/portal`,{method:'PATCH',body:JSON.stringify({terrain_description:terrain,
    construction_progress:progress===''?null:Number(progress),version:client.version})});
   onSaved();
  }catch(e){setMessage(e instanceof Error?e.message:'Falha ao salvar.');}finally{setBusy(false);}
 }
 return <form onSubmit={save}>
  <label htmlFor={label}>Informações do terreno</label>
  <textarea id={label} value={terrain} maxLength={4000} rows={4}
   placeholder="Localização, dimensões e observações do terreno"
   onChange={e=>setTerrain(e.target.value)} disabled={busy}/>
  <label htmlFor={label+'-progress'}>Conclusão da obra (%)</label>
  <input id={label+'-progress'} type="number" min="0" max="100" step="1" value={progress}
   onChange={e=>setProgress(e.target.value)} disabled={busy}/>
  <small>Deixe vazio se ainda não houve medição.</small>
  <button disabled={busy}>{busy?'Salvando…':'Salvar'}</button>
  {message&&<p role="alert">{message}</p>}
 </form>;
}
export const categories=[['personal','Doc Pessoal'],['contract','Contrato'],['issued','Docs Emitidos']] as const;
type Category=typeof categories[number][0];
type Document={id:string;original_name:string;mime:string;size_bytes:number};
type Page={items:Document[];page:number;hasMore:boolean};
function DocumentFolder({api,clientId,category}:{api:Api;clientId:string;category:Category}){
 const label=useId();const [page,setPage]=useState(1);const [revision,setRevision]=useState(0);
 const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');
 const path=`/${encodeURIComponent(clientId)}/documents/${category}`;
 const state=useJson<Page>(api,`${path}?page=${page}&limit=15`,revision);
 async function upload(event:FormEvent<HTMLFormElement>){
  event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
  const file=data.get('attachments');
  if(!(file instanceof File)||file.size<1||file.size>10*1024*1024){setMessage('Selecione um arquivo de até 10 MB.');return;}
  setBusy(true);setMessage('');
  try{await api(path,{method:'POST',body:data});form.reset();setPage(1);setRevision(v=>v+1);setMessage('Arquivo enviado.');}
  catch(e){setMessage(e instanceof Error?e.message:'Falha no envio.');}finally{setBusy(false);}
 }
 return <section aria-label="Arquivos da categoria">
  <form onSubmit={upload}>
   <label htmlFor={label}>PDF, JPG ou PNG — até 10 MB</label>
   <input id={label} name="attachments" type="file" required accept=".pdf,.jpg,.png" disabled={busy}/>
   <button disabled={busy}>{busy?'Enviando…':'Enviar arquivo'}</button>
  </form>
  <p role="status">{message}</p>
  {state.error?<p role="alert">{state.error}</p>:!state.data?<p>Carregando arquivos…</p>:<>
   <ul>{state.data.items.map(doc=><li key={doc.id}>{doc.original_name} · {(doc.size_bytes/1024).toFixed(0)} KB</li>)}</ul>
   {state.data.items.length===0&&<p>Nenhum arquivo nesta categoria.</p>}
   <button disabled={page===1||busy} onClick={()=>setPage(p=>p-1)}>Anterior</button>
   <span> Página {page} </span>
   <button disabled={!state.data.hasMore||busy} onClick={()=>setPage(p=>p+1)}>Próxima</button>
  </>}
 </section>;
}
export function DocumentsPanel({api,clientId}:{api:Api;clientId:string}){
 const [category,setCategory]=useState<Category>('personal');
 return <section><h2>Documentos do cliente</h2>
  <nav aria-label="Categorias de documentos">{categories.map(([id,label])=>
   <button key={id} aria-pressed={category===id} onClick={()=>setCategory(id)}>{label}</button>)}</nav>
  <DocumentFolder key={`${clientId}:${category}`} api={api} clientId={clientId} category={category}/>
 </section>;
}
export function ClientPortalAdmin({api,clientId}:{api:Api;clientId:string}){
 const [revision,setRevision]=useState(0);
 const state=useJson<ClientPortal>(api,`/${encodeURIComponent(clientId)}/portal`,revision);
 return <main>
  {state.error?<p role="alert">{state.error}</p>:!state.data?<p>Carregando cliente…</p>:<>
   <h1>{state.data.name}</h1><ProgressRing value={state.data.construction_progress}/>
   <TerrainForm key={`${state.data.id}:${state.data.version}`} api={api} client={state.data} onSaved={()=>setRevision(v=>v+1)}/>
  </>}
  <DocumentsPanel api={api} clientId={clientId}/>
 </main>;
}
