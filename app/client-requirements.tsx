'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {workspaceRequest} from './file-manager';
type Requirement={id:string;title:string;received:number};
export default function ClientRequirements({clientId}:{clientId:string}){
 const [rows,setRows]=useState<Requirement[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=()=>workspaceRequest('requirements?'+new URLSearchParams({clientId})).then(r=>setRows(r.requirements));
 useEffect(()=>{let active=true;setLoading(true);workspaceRequest('requirements?'+new URLSearchParams({clientId})).then(r=>{if(active){setRows(r.requirements);setError('');}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[clientId]);
 async function add(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget;const title=String(new FormData(form).get('title')||'').trim();if(!title)return;
  if(rows.some(r=>r.title.toLocaleLowerCase('pt-BR')===title.toLocaleLowerCase('pt-BR'))){setError('Este documento já está na lista. Use a marcação de recebido para atualizar sua situação.');return;}
  setBusy(true);setError('');setNotice('');try{await workspaceRequest('requirements',{clientId,title});form.reset();await load();setNotice('Documento incluído nas pendências deste cliente.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function received(row:Requirement,value:boolean){setBusy(true);setError('');setNotice('');try{await workspaceRequest('requirements',{id:row.id,received:value},'PATCH');await load();setNotice(value?'Documento marcado como recebido.':'Documento devolvido à lista de pendências.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="client-requirements"><div><h3>Documentos que precisamos receber</h3><p>Liste os documentos solicitados e marque como recebido depois de conferir a entrega.</p></div>
  <form onSubmit={add}><label>Documento solicitado<input name="title" required maxLength={160} placeholder="Ex.: RG, comprovante de residência" disabled={busy||loading}/></label><button className="btn workspace-primary" disabled={busy||loading}>{busy?'Salvando…':'Adicionar pendência'}</button></form>
  {error&&<p className="workspace-error" role="alert">{error}</p>}{notice&&<p className="workspace-success" role="status">{notice}</p>}
  {loading?<p role="status">Carregando documentos solicitados…</p>:!rows.length?<p className="process-help">Nenhum documento solicitado nesta lista.</p>:<ul>{rows.map(row=><li key={row.id}><label><input type="checkbox" checked={Boolean(row.received)} disabled={busy} onChange={e=>void received(row,e.target.checked)}/><span>{row.title}</span></label><span className={'deadline-badge '+(row.received?'completed':'soon')}>{row.received?'Recebido':'Pendente'}</span></li>)}</ul>}
  <p className="process-help">As marcações atualizam o painel de pendências. Os arquivos continuam organizados nas pastas abaixo.</p>
 </section>;
}
