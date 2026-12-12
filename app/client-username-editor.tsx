'use client';
import {useState,type FormEvent} from 'react';
import {processRequest} from './process-shared';

export default function ClientUsernameEditor({clientId,username,onSaved,disabled=false}:{clientId:string;username:string;onSaved:(username:string)=>void|Promise<void>;disabled?:boolean}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy||disabled)return;
  const value=String(new FormData(event.currentTarget).get('username')||'').trim().toLowerCase();
  setBusy(true);setError('');setNotice('');
  try{const result=await processRequest('clients/'+clientId+'/access',{username:value,expectedUsername:username},'PATCH');setNotice('Usuário salvo. A senha continua a mesma. Avise o cliente para entrar com o novo usuário.');await onSaved(result.username);}
  catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar o usuário.');}
  finally{setBusy(false);}
 }
 return <form className="client-username-form" onSubmit={save} aria-busy={busy}>
  <label>Usuário do cliente<input key={username} name="username" defaultValue={username} required minLength={3} maxLength={80} pattern="[a-zA-Z0-9][a-zA-Z0-9-]{2,79}" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy||disabled}/></label>
  <p className="process-help">Use letras sem acentos, números e hífen. Ao alterar, o cliente deverá entrar novamente. A senha será mantida.</p>
  <button type="submit" className="btn workspace-primary" disabled={busy||disabled}>{busy?'Salvando…':'Salvar usuário'}</button>
  {error&&<p className="workspace-error" role="alert">{error}</p>}{notice&&<p className="workspace-success" role="status">{notice}</p>}
 </form>;
}
