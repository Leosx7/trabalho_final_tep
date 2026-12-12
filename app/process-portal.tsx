"use client";
import ClientAuthForm from './login/client-auth-form';
import {getSupabaseClient,syncClientSession,clearClientSession} from '@/lib/supabase-client';
import FinancePanel from "./finance-panel";
import ProcessSummary from "./process-summary";
import {ConstructionProgress} from "./construction-progress";
import { useEffect, useState, type FormEvent } from "react";
import { LOGO } from "@/lib/catalog";
import {
  ProcessProgress,
  ProcessTimeline,
  ProcessPager,
  processRequest,
  type ProcessDetail,
} from "./process-shared";
export default function ProcessPortal() {
  const [tab, setTab] = useState("process");
  const [mode, setMode] = useState("loading"),
    [detail, setDetail] = useState<ProcessDetail | null>(null),
    [name, setName] = useState(""),
    [linkMessage,setLinkMessage]=useState(""),
    [accountEmail,setAccountEmail]=useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [page, setPage] = useState(1);
  const load = async (p = 1) => {
    const r = await processRequest("me?page=" + p, undefined, "POST", true);
    if(r.needsLink){setDetail(null);setAccountEmail(r.email);setLinkMessage(r.message);setMode('pending');}
    else if (r.needsPassword) {
      setName(r.name);
      setMode("password");
    } else {
      setDetail(r);
      setMode("process");
    }
    setPage(p);
  };
  useEffect(() => {
    void (async()=>{
      try{const auth=await getSupabaseClient();const {data}=await auth.auth.getSession();if(data.session)await syncClientSession(data.session.access_token);}catch{/* A valid server session or legacy account may still be used. */}
      await load().catch(()=>setMode('login'));
    })();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (mode === "password") {
        await processRequest(
          "password",
          {
            password: d.get("password"),
            confirmPassword: d.get("confirmPassword"),
          },
          "POST",
          true,
        );
      } else {
        await processRequest(
          "login",
          { username: d.get("username"), password: d.get("password") },
          "POST",
          true,
        );
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    setBusy(true);
    setError("");
    try {
      await processRequest("logout", {}, "POST", true);
      await clearClientSession();
      try{const auth=await getSupabaseClient();await auth.auth.signOut();}catch{/* Both server cookies have already been cleared. */}
      setDetail(null);
      setName("");
      setMode("login");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh(p = page) {
    setBusy(true);
    setError("");
    try {
      await load(p);
    } catch (e) {
      setError((e as Error).message);
      setDetail(null);
      setMode("login");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="process-portal">
      <header className="team-header">
        <div className="wrap team-masthead">
          <a className="logo" href="/login">
            <img src={LOGO} width="48" height="48" alt="" />
            <div className="logo-text">
              <span className="l1">MEGA ENGENHARIA</span>
              <span className="l2">Acompanhamento da sua casa</span>
            </div>
          </a>
          {["process", "password", "pending"].includes(mode) && (
            <button type="button" disabled={busy} onClick={() => void logout()}>
              Sair
            </button>
          )}
        </div>
      </header>
      <main className="wrap process-portal-content">
        {error && (
          <p role="alert" className="workspace-error">
            {error}
          </p>
        )}
        {mode === "loading" ? (
          <p role="status">Verificando seu acesso…</p>
        ) : mode === "process" && detail ? (
          <>
            <div className="team-page-heading">
              <div>
                <div className="eyebrow">Seu processo na Mega</div>
                <h1>Olá, {detail.client.name}</h1>
                <p>
                  Acompanhe as etapas e as novidades do procedimento da sua
                  casa.
                </p>
              </div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => void refresh()}
              >
                {busy ? "Atualizando…" : "Atualizar acompanhamento"}
              </button>
            </div>
            <p><a href="/cliente">Consultar minhas reservas →</a></p>
            <div className="workspace-tabs">
              <button
                onClick={() => setTab("process")}
                aria-pressed={tab === "process"}
              >
                Meu processo
              </button>
              <button
                onClick={() => setTab("finance")}
                aria-pressed={tab === "finance"}
              >
                Financeiro
              </button>
            </div>
            {tab === "finance" ? (
              <FinancePanel />
            ) : (
              <>
                <ProcessSummary detail={detail} onSubmitted={() => load(page)} />
                <ProcessProgress stages={detail.stages} clientView />
                <ConstructionProgress value={detail.client.construction_progress}/>
                <ProcessTimeline updates={detail.updates} />
                <ProcessPager
                  paging={detail.pagination}
                  change={(p) => void refresh(p)}
                  busy={busy}
                />
              </>
            )}
          </>
        ) : mode==='pending' ? (
          <section className="process-login-panel"><span className="eyebrow">Conta criada</span><h1>Vamos localizar seu processo</h1><p>Você entrou com <strong>{accountEmail}</strong>.</p><p role="status">{linkMessage}</p><p>Seu processo aparece aqui quando esse e-mail estiver nos contatos de um único cliente na Mega e o acesso estiver liberado. Você não precisa receber um usuário ou uma senha da equipe.</p><div className="dialog-actions"><button type="button" className="btn workspace-primary" disabled={busy} onClick={()=>void refresh()}>{busy?'Consultando…':'Conferir meu processo'}</button><button type="button" className="btn workspace-secondary" disabled={busy} onClick={()=>void logout()}>Entrar com outra conta</button></div><a href="/cliente">Consultar minhas reservas</a></section>
        ) : mode==='login' ? (
          <section className="process-login-panel"><span className="eyebrow">Área individual do cliente</span><h1>Acompanhe sua casa</h1><p>Crie sua conta com o mesmo e-mail informado à Mega para o seu processo. Depois de confirmar o e-mail, você já pode acompanhar as atualizações.</p><ClientAuthForm returnTo="/acompanhar" requestedLot={null} logout={false}/><a href="/login">← Voltar aos outros acessos</a></section>
        ) : (
          <section className="process-login-panel">
            <span className="eyebrow">Área individual do cliente</span>
            <h1>
              {mode === "password"
                ? "Crie sua nova senha"
                : "Acompanhe sua casa"}
            </h1>
            <p>
              {mode === "password"
                ? `Olá, ${name}. Antes de continuar, substitua a senha inicial por uma senha que só você conheça.`
                : "Entre com o usuário e a senha fornecidos pela Mega para visualizar o seu processo."}
            </p>
            <form onSubmit={submit} key={mode}>
              {mode === "login" && (
                <label>
                  Usuário
                  <input
                    name="username"
                    required
                    maxLength={80}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="Usuário fornecido pela Mega"
                  />
                </label>
              )}
              <label>
                {mode === "password" ? "Nova senha" : "Senha"}
                <input
                  type="password"
                  name="password"
                  required
                  minLength={mode === "password" ? 10 : 1}
                  maxLength={128}
                  autoComplete={
                    mode === "password" ? "new-password" : "current-password"
                  }
                />
              </label>
              {mode === "password" && (
                <>
                  <label>
                    Confirme a nova senha
                    <input
                      name="confirmPassword"
                      type="password"
                      required
                      minLength={10}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                  </label>
                  <small>
                    Use pelo menos 10 caracteres. Pode ser uma frase fácil de
                    lembrar.
                  </small>
                </>
              )}
              <button className="btn workspace-primary" disabled={busy}>
                {busy
                  ? "Verificando…"
                  : mode === "password"
                    ? "Salvar senha e acompanhar"
                    : "Entrar no meu processo"}
              </button>
            </form>
            {mode === "login" && (
              <p className="process-help">
                Esqueceu sua senha ou ainda não tem acesso? Solicite uma nova
                senha inicial à equipe Mega.
              </p>
            )}
            <a href="/login">← Voltar aos outros acessos</a>
          </section>
        )}
      </main>
      <footer className="wrap team-footer">
        <span>Mega Engenharia e Locações</span>
        <span>Informações do seu processo em um só lugar</span>
      </footer>
    </div>
  );
}
