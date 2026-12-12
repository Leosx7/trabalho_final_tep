'use client';
import {useState} from 'react';
import type {FormEvent} from 'react';
import type {Api} from './api';
// Share this form and the existing attachment/list components with Projects.
// Each area keeps its own API routes and server permissions.
export function EngineeringWorkspace({api,clientId}:{api:Api;clientId:string}){
 const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();const form=event.currentTarget;setBusy(true);setMessage('');
  try{
   await api(`/${encodeURIComponent(clientId)}/engineering-requests`,{method:'POST',body:new FormData(form)});
   form.reset();setMessage('Solicitação registrada.');
  }catch(e){setMessage(e instanceof Error?e.message:'Falha ao registrar.');}finally{setBusy(false);}
 }
 return <section><h2>Engenharia/Medição</h2><form onSubmit={submit}>
  <fieldset disabled={busy}>
   <label>Tipo <select name="kind"><option value="engineering">Engenharia</option><option value="remeasurement">Medição</option></select></label>
   <label>Título <input name="title" required minLength={2} maxLength={160}/></label>
   <label>Descrição <textarea name="description" required maxLength={6000}/></label>
   <label>Anexos <input type="file" name="attachments" accept=".pdf,.jpg,.png" multiple required/></label>
   <small>Até 5 arquivos de 10 MB cada. A validação completa ocorre no servidor.</small>
   <button>{busy?'Enviando…':'Enviar solicitação'}</button>
  </fieldset>
 </form><p role="status">{message}</p></section>;
}
