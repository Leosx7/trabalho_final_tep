import type { Metadata } from "next";
import { ArrowLeft, ArrowRight, Check, Eye, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LOGO, LOT_CODES, type LotCode } from "@/lib/catalog";
import { getViewer } from "../access";
import AdminLoginForm from "./admin-login-form";
import ClientAuthForm from "./client-auth-form";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Acesso de clientes e administrador | Mega Engenharia" };
type LoginPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const lotValue = Array.isArray(params.lote) ? params.lote[0] : params.lote;
  const requestedLot = typeof lotValue==='string' && /^[A-Za-z0-9._-]{1,80}$/.test(lotValue) ? lotValue : null;
  const registrationFlow = params.cadastro === "cliente" && Boolean(requestedLot);
  const returnValue = Array.isArray(params.retorno) ? params.retorno[0] : params.retorno;
  const logout = params.logout === "1";
  const viewer = await getViewer();
  const clientReturnTo = returnValue?.startsWith("/") && !returnValue.startsWith("//") ? returnValue : requestedLot ? `/inicio?reservar=${encodeURIComponent(requestedLot)}#lotes` : "/acompanhar";
  return <main className="access-page">
    <section className="access-brand"><a href="/inicio" className="logo"><img src={LOGO} alt="" width="84" height="84" /><div className="logo-text"><span className="l1">MEGA ENGENHARIA</span><span className="l2">e Locações</span></div></a>
      <div className="access-brand-copy"><div className="eyebrow">Seu espaço na Mega</div><h1>Construindo sonhos<br />Conectando você</h1><p>Consulte suas reservas e acompanhe o primeiro passo do seu próximo projeto.</p><div className="access-assurance"><ShieldCheck size={22} /><span>Dados privados. Permissões verificadas em cada acesso.</span></div></div>
      <a href="/inicio" className="back-link"><ArrowLeft size={17} /> Voltar ao site</a>
    </section>
    <section className="access-options"><div className="eyebrow">Bem-vindo</div><h2>{registrationFlow ? "Cadastre-se para reservar" : "Acesse sua área"}</h2><p className="access-lead">{registrationFlow ? `Crie ou acesse sua conta para continuar a reserva do lote ${requestedLot}.` : "Escolha como deseja continuar."}</p>
      <Button asChild variant="outline" className="visitor-option"><a href="/inicio"><Eye /> Apenas visualizar o site<ArrowRight /></a></Button>
      {viewer && <div className="signed-session"><Check size={18} /><div><b>Conta conectada</b><span>{viewer.email}</span></div></div>}
      <div className="access-card-grid">
        <article className="access-card client-access-card"><div className="access-icon"><UserRound /></div><h3>Sou cliente</h3><p>Cadastre-se com e-mail e senha ou use sua conta Google.</p><ul><li><Check />Acompanhar seu processo</li><li><Check />Consultar suas reservas</li><li><Check />Escolher plantas e lotes</li><li><Check />Cancelar uma reserva sua</li></ul><a className="btn process-login-link" href="/acompanhar">Acompanhar o processo da minha casa<ArrowRight size={17}/></a><ClientAuthForm returnTo={clientReturnTo} requestedLot={requestedLot} logout={logout} initialMode={params.cadastro === "cliente" ? "signup" : "login"} /></article>
        <article className="access-card admin-access-card"><div className="access-icon"><ShieldCheck /></div><h3>Equipe Mega</h3><p>Acesso individual com usuário e senha. No primeiro acesso, use o token fornecido. Cada integrante vê somente as áreas autorizadas.</p><ul><li><Check />Entrar com seu acesso pessoal</li><li><Check />Abrir suas áreas de trabalho</li><li><Check />Acessar somente o que foi autorizado</li></ul>{viewer && (viewer.role === "admin" || viewer.role === "staff") ? <Button asChild variant="outline" className="btn access-admin-button"><a href="/administrador">Abrir minha área<ArrowRight /></a></Button> : <AdminLoginForm />}</article>
      </div>
      <div className="auth-explanation"><LockKeyhole size={18} /><p>Crie sua conta com <b>o mesmo e-mail informado à Mega</b> e confirme seu e-mail para acessar seu processo. Você também pode entrar com Google usando esse e-mail. Cada cliente acessa somente os próprios dados.</p></div><p className="access-footnote">O acesso administrativo continua separado e é temporariamente bloqueado após tentativas incorretas repetidas.</p><a className="privacy-link" href="/inicio#privacidade">Como seus dados são tratados</a>
    </section>
  </main>;
}
