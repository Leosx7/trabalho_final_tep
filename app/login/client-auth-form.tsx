"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, LogIn, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { clearClientSession, getAuthConfig, getSupabaseClient, syncClientSession } from "@/lib/supabase-client";
import { clientAuthError, clientFormError } from '@/lib/client-auth-transport';
import AuthErrorNotice from './auth-error-notice';
import {processRequest} from '../process-shared';

type Props = { returnTo: string; requestedLot: string | null; logout: boolean; initialMode?:'login'|'signup' };

function safeReturnTo(value: string) {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/cliente";
}

export default function ClientAuthForm({ returnTo, requestedLot, logout, initialMode='login' }: Props) {
  const [mode, setMode] = useState<"login" | "signup" | "forgot" | "recovery">(requestedLot ? "signup" : initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword,setConfirmPassword]=useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const target = useMemo(() => safeReturnTo(returnTo), [returnTo]);
  useEffect(()=>{if(error)document.getElementById('client-auth-error')?.focus();},[error]);

  useEffect(() => {
    let active = true;
    const recovering=new URLSearchParams(window.location.hash.slice(1)).get("type")==="recovery" || new URLSearchParams(window.location.search).get("recuperacao")==="cliente";
    void (async () => {
      try {
        const supabase = await getSupabaseClient();
        const config = await getAuthConfig();
        if (active) setGoogleEnabled(config.googleEnabled);
        if (logout) {
          await supabase.auth.signOut();
          await clearClientSession();
          await processRequest('logout',{},'POST',true);
          window.history.replaceState(null, "", "/login");
          if (active) setNotice("Você saiu da sua conta com segurança.");
        }
        const { data } = await supabase.auth.getSession();
        if(recovering){if(active)setMode(data.session?"recovery":"forgot");if(!data.session&&active)setError("O link de recuperação expirou. Solicite outro.");return;}
        if (data.session && !logout) {
          await syncClientSession(data.session.access_token);
          window.location.assign(target);
          return;
        }
      } catch (failure) {
        if (active) setError(clientAuthError(failure));
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => { active = false; };
  }, [logout, target]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const validation = clientFormError({mode,name,email,password,confirmPassword});
    if(validation){setError(validation);setNotice('');return;}
    setBusy(true); setError(""); setNotice("");
    try {
      if(mode==='login'&&!email.includes('@')){
        await processRequest('login',{username:email.trim().toLowerCase(),password},'POST',true);
        await clearClientSession();
        try{const oldClient=await getSupabaseClient();await oldClient.auth.signOut();}catch{/* Legacy access remains available if the account provider is offline. */}
        window.location.assign('/acompanhar');return;
      }
      const supabase = await getSupabaseClient();
      if(mode==="forgot") {
        const {error:resetError}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:`${window.location.origin}/login?recuperacao=cliente&retorno=${encodeURIComponent(target)}`});
        if(resetError)throw resetError;setNotice("Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.");return;
      }
      if(mode==="recovery") {
        if(password!==confirmPassword)throw new Error("Confirme a mesma senha nos dois campos.");
        const {error:updateError}=await supabase.auth.updateUser({password});if(updateError)throw updateError;
        await supabase.auth.signOut();await clearClientSession();setPassword("");setConfirmPassword("");setMode("login");setNotice("Senha atualizada. Entre com sua nova senha.");window.history.replaceState(null,"","/login");return;
      }
      if (mode === "signup") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/login?confirmado=1&retorno=${encodeURIComponent(target)}`,
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setNotice("Cadastro criado. Abra o e-mail de confirmação enviado para continuar.");
          setPassword("");
          return;
        }
        await syncClientSession(data.session.access_token);
      } else {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (signInError || !data.session) throw signInError || new Error("Não foi possível iniciar a sessão.");
        await syncClientSession(data.session.access_token);
      }
      window.location.assign(target);
    } catch (failure) {
      setError(clientAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const supabase = await getSupabaseClient();
      localStorage.setItem("mega-auth-return", target);
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/login?oauth=google` },
      });
      if (oauthError) throw oauthError;
    } catch (failure) {
      setError(clientAuthError(failure));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("oauth") !== "google") return;
    const saved = localStorage.getItem("mega-auth-return");
    if (saved) localStorage.removeItem("mega-auth-return");
  }, []);

  return <div className="client-auth-box">
    <div className="client-auth-tabs" role="tablist" aria-label="Acesso do cliente">
      <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => { setMode("login"); setError(""); }}>Entrar</button>
      <button type="button" role="tab" aria-selected={mode === "signup"} onClick={() => { setMode("signup"); setError(""); }}>Criar cadastro</button>
    </div>
    {(mode==="login"||mode==="signup")&&<Button type="button" variant="outline" className="google-auth-button" disabled={busy || !googleEnabled} onClick={() => void google()} title={googleEnabled ? undefined : "Aguardando ativação segura no Google Cloud"}>
      <span className="google-mark" aria-hidden="true">G</span> {googleEnabled ? "Continuar com Google" : "Google — aguardando ativação"}
    </Button>}
    <div className="auth-divider"><span>{mode==="forgot"?"Recuperar senha por e-mail":mode==="recovery"?"Crie sua nova senha":"ou use e-mail e senha"}</span></div>
    <form onSubmit={submit} aria-busy={busy} noValidate>
      {mode === "signup" && <div><Label htmlFor="client-full-name">Nome completo</Label><Input id="client-full-name" autoComplete="name" minLength={2} maxLength={80} required value={name} disabled={busy} onChange={event => setName(event.target.value)} /></div>}
      {mode!=="recovery"&&<div><Label htmlFor="client-email">{mode==='login'?'E-mail ou usuário':'E-mail'}</Label><Input id="client-email" type={mode==='login'?'text':'email'} autoComplete={mode==='login'?'username':'email'} maxLength={320} required value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></div>}
      {mode!=="forgot"&&<div><Label htmlFor="client-password">Senha</Label><Input id="client-password" type="password" autoComplete={mode === "signup" || mode==="recovery" ? "new-password" : "current-password"} minLength={10} maxLength={128} required value={password} disabled={busy} onChange={event => {setPassword(event.target.value);setError('');}} /></div>}
      {mode==="recovery"&&<div><Label htmlFor="client-password-confirm">Confirmar nova senha</Label><Input id="client-password-confirm" type="password" autoComplete="new-password" minLength={10} maxLength={128} required disabled={busy} value={confirmPassword} onChange={e=>{setConfirmPassword(e.target.value);setError('');}}/></div>}
      <small>{mode==="forgot"?"Informe o e-mail utilizado no seu cadastro. Se você usa um usuário fornecido pela Mega, peça à administração uma nova senha inicial.":mode==="recovery"?"Use pelo menos 10 caracteres.":mode === "signup" ? "Use o mesmo e-mail informado à Mega para o seu processo e confirme a conta pelo e-mail recebido. Crie uma senha com pelo menos 10 caracteres, maiúscula, minúscula, número e símbolo." : "Use seu e-mail e senha ou Google. O acesso com usuário fornecido pela Mega continua disponível."}</small>
      {mode==="login"&&<button type="button" className="forgot-password-link" disabled={busy} onClick={()=>{setMode("forgot");setError("");setNotice("");}}>Esqueci minha senha</button>}
      {notice && <p className="feedback success" role="status"><CheckCircle2 size={18} />{notice}</p>}
      <AuthErrorNotice message={error}/>
      <Button type="submit" className="btn" disabled={busy}>{mode === "signup" ? <UserPlus /> : <LogIn />}{busy ? "Aguarde…" : mode === "signup" ? "Criar minha conta" : mode==="forgot"?"Enviar link de recuperação":mode==="recovery"?"Salvar nova senha":"Entrar na minha conta"}<ArrowRight /></Button>
    </form>
  </div>;
}
