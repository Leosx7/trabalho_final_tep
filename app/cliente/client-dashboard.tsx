"use client";

import { useEffect, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import Dashboard from "../dashboard";
import { getSupabaseClient, syncClientSession } from "@/lib/supabase-client";

type State = { status: "loading" | "ready" | "anonymous" | "error"; displayName?: string; error?: string };

export default function ClientDashboard() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const supabase = await getSupabaseClient();
        const { data } = await supabase.auth.getSession();
        if (!data.session) { if (active) setState({ status: "anonymous" }); return; }
        const user = await syncClientSession(data.session.access_token);
        if (active) setState({ status: "ready", displayName: user.displayName });
      } catch (failure) {
        if (active) setState({ status: "error", error: failure instanceof Error ? failure.message : "Não foi possível validar sua sessão." });
      }
    })();
    return () => { active = false; };
  }, []);
  if (state.status === "ready") return <><p className="wrap process-account-link"><a className="btn" href="/acompanhar">Acompanhar meu processo</a></p><Dashboard mode="client" displayName={state.displayName || "Cliente"} isAdmin={false} signOutHref="/login?logout=1" /></>;
  return <main className="restricted-page"><div><LockKeyhole size={42} /><div className="eyebrow">Área do cliente</div><h1>{state.status === "loading" ? "Verificando sua sessão…" : state.status === "anonymous" ? "Entre para continuar" : "Não foi possível entrar"}</h1><p>{state.status === "loading" ? "Aguarde um instante." : state.status === "anonymous" ? "Use seu cadastro ou sua conta Google para consultar suas reservas." : state.error}</p>{state.status !== "loading" && <Button asChild className="btn"><a href="/login?retorno=/cliente">Ir para o acesso</a></Button>}</div></main>;
}
