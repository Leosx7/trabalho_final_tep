'use client';
import { useState, type FormEvent } from 'react';
export default function PasswordForm({mode}:{mode:'first'|'forgot'|'reset'}){
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');setNotice('');const f=new FormData(e.currentTarget);const data=Object.fromEntries(f);try{
 const response=await fetch('/api/admin/'+(mode==='first'?'create-password':mode==='forgot'?'forgot-password':'reset-password'),{method:'POST',headers:{'Content-Type':'application/json','X-Mega-Intent':'admin-login'},body:JSON.stringify(data),signal:AbortSignal.timeout(20000)});const r=await response.json();if(!response.ok)throw new Error(r.error??'Não foi possível continuar.');
 if(mode==='first')window.location.assign('/administrador');else setNotice(r.message);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <form className="password-form" onSubmit={submit}>
 {mode!=='first'&&<label>E-mail ou usuário<input name="login" required maxLength={320} autoComplete="username"/></label>}
 {mode==='reset'&&<label>Código temporário<input name="token" required maxLength={100} autoComplete="one-time-code" spellCheck={false}/></label>}
 {mode!=='forgot'&&<><label>Nova senha<input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password"/></label><label>Confirmar nova senha<input name="confirmPassword" type="password" required minLength={10} maxLength={128} autoComplete="new-password"/></label><small>Use pelo menos 10 caracteres. A nova senha substitui o token ou a senha anterior.</small></>}
 {error&&<p className="workspace-error" role="alert">{error}</p>}{notice&&<p className="workspace-success" role="status">{notice}</p>}
 <button className="btn workspace-primary" disabled={busy}>{busy?'Aguarde…':mode==='forgot'?'Solicitar recuperação':'Salvar nova senha'}</button>
 {mode==='forgot'&&<a href="/redefinir-senha">Já tenho um código temporário</a>}{mode==='reset'&&<a href="/recuperar-senha">Solicitar código ao administrador</a>}<a href="/login">Voltar ao login</a>
 </form>;
}
