"use client";
import {useEffect,useState,type FormEvent} from 'react';
import {workspaceRequest} from './file-manager';
import {processRequest} from './process-shared';
export type PropertyData={id:string;name:string;terrain_description?:string;construction_progress:number|null;property_version:number};
export function ConstructionProgress({value}:{value:number|null}){
 if(value===null||value===undefined)return <section className="construction-progress"><div><h3>Percentual da obra</h3><p>O percentual ainda não foi informado pela equipe.</p></div></section>;
 if(!Number.isInteger(value)||value<0||value>100)return <p role="alert">Percentual indisponível. Atualize o acompanhamento.</p>;
 return <section className="construction-progress"><svg viewBox="0 0 120 120" role="img" aria-label={`Obra ${value}% concluída`}>
  <circle cx="60" cy="60" r="48" fill="none" stroke="#e5e7eb" strokeWidth="10"/>
  <circle cx="60" cy="60" r="48" fill="none" stroke="#b58432" strokeWidth="10" pathLength="100" strokeDasharray={`${value} ${100-value}`} transform="rotate(-90 60 60)"/>
  <text x="60" y="67" textAnchor="middle" fill="currentColor" fontSize="24">{value}%</text>
 </svg><div><h3>Percentual da obra</h3><p>Avanço físico informado pela equipe, separado das etapas do processo.</p></div></section>;
}
export function ConstructionProgressEditor({client,onSaved}:{client:PropertyData;onSaved:()=>Promise<unknown>}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const value=String(new FormData(e.currentTarget).get('progress')??'');
  setBusy(true);setMessage('');
  try{await processRequest('clients/'+client.id+'/progress',{constructionProgress:value===''?null:Number(value),expectedVersion:client.property_version},'PATCH');await onSaved();setMessage('Percentual atualizado para o cliente.');}
  catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="client-property-panel"><ConstructionProgress value={client.construction_progress}/>
  <form key={client.property_version} onSubmit={save} className="construction-edit-form"><label>Atualizar percentual da obra<input name="progress" type="number" min={0} max={100} step={1} defaultValue={client.construction_progress??''} disabled={busy}/></label><small>Deixe vazio se ainda não houve medição.</small><button className="btn workspace-primary" disabled={busy}>{busy?'Salvando…':'Salvar percentual'}</button></form>
  {message&&<p role="status">{message}</p>}
 </section>;
}
export default function ClientPropertyPanel({clientId}:{clientId:string}){
 const [client,setClient]=useState<PropertyData|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;setClient(null);setError('');workspaceRequest('clients/'+clientId+'/details').then(r=>{if(active)setClient(r.client);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[clientId,revision]);
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!client)return;const data=new FormData(e.currentTarget);const percent=String(data.get('progress')??'');setBusy(true);setError('');setNotice('');
  try{const result=await workspaceRequest('clients/'+clientId+'/details',{terrainDescription:data.get('terrain'),constructionProgress:percent===''?null:Number(percent),expectedVersion:client.property_version},'PATCH');setClient(result.client);setNotice('Informações do terreno e da obra salvas.');}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="client-property-panel"><h3>Terreno e obra</h3>
  {error&&<div><p role="alert" className="workspace-error">{error}</p><button type="button" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Recarregar dados</button></div>}
  {notice&&<p role="status" className="workspace-success">{notice}</p>}
  {!client?!error&&<p role="status">Carregando informações…</p>:<form key={client.property_version} onSubmit={save}>
   <label>Loteamento, quadra e lote<textarea name="terrain" maxLength={4000} rows={4} defaultValue={client.terrain_description??''} placeholder="Ex.: Loteamento Conviver — Quadra T — Lote 23" aria-describedby="terrain-location-help" disabled={busy}/></label>
   <small id="terrain-location-help">Informe o nome do loteamento, a quadra e o lote juntos neste campo. Você também pode incluir dimensões e observações do terreno.</small>
   <label>Conclusão da obra (%)<input name="progress" type="number" min={0} max={100} step={1} defaultValue={client.construction_progress??''} disabled={busy}/></label>
   <small>Informe de 0 a 100. Deixe vazio se ainda não houve medição.</small>
   <button className="btn workspace-primary" disabled={busy}>{busy?'Salvando…':'Salvar informações'}</button>
  </form>}
 </section>;
}
