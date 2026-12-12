"use client";
import { useState } from "react";
import { History, KeyRound, Map, UsersRound, FileText, FolderKanban, LayoutGrid, LogOut, ShieldCheck } from "lucide-react";
import { LOGO } from "@/lib/catalog";
import { TEAM_LINKS, type TeamSection } from "@/lib/team-access";

export function TeamHeader({ displayName, passwordAdmin = true, signOutHref = "/login" }: { displayName: string; passwordAdmin?: boolean; signOutHref?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin", headers: { "X-Mega-Intent": "admin-login" }, signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error();
      window.location.assign("/login");
    } catch { setError("Não foi possível sair. Tente novamente."); setBusy(false); }
  }
  return <header className="team-header"><div className="wrap team-masthead"><a className="logo" href="/administrador"><img src={LOGO} width="42" height="42" alt="" /><div className="logo-text"><span className="l1">MEGA ENGENHARIA</span><span className="l2">Gestão de obras e documentos</span></div></a><div className="team-account"><span><ShieldCheck size={15} />{displayName}</span>{passwordAdmin ? <button type="button" disabled={busy} onClick={() => void logout()}><LogOut size={16} />{busy ? "Saindo…" : "Sair"}</button> : <a href={signOutHref} target="_top"><LogOut size={16} />Sair</a>}</div></div>{error && <p className="wrap team-logout-error" role="alert">{error}</p>}</header>;
}
export function TeamNavigation({ sections, active, whatsappTests=false, clientLogins = false }: { sections: readonly TeamSection[]; active: TeamSection | "whatsapp-tests"; clientLogins?: boolean; whatsappTests?:boolean }) {
  const icons = { engenharia: FolderKanban, financeiro: FileText, processos: FolderKanban, historico: History, acessos: KeyRound, lotes: Map, clientes: UsersRound, reservas: LayoutGrid, documentos: FileText, projetos: FolderKanban };
  return <div className="team-nav-band"><nav className="wrap team-navigation" aria-label="Áreas da equipe">{TEAM_LINKS.filter(link => sections.includes(link.id)).map(link => { const Icon = icons[link.id]; return <a key={link.id} href={link.href} aria-current={!clientLogins && link.id === active ? "page" : undefined}><Icon size={18} />{link.label}</a>; })}{sections.includes('processos')&&sections.includes('clientes')&&<a href="/administrador/logins-clientes" aria-current={clientLogins?'page':undefined}><KeyRound size={18}/>Logins dos clientes</a>}{whatsappTests&&<a href="/administrador/whatsapp-testes" aria-current={active === "whatsapp-tests" ? "page" : undefined}><ShieldCheck size={18}/>Testes do WhatsApp</a>}<a href="/inicio" className="team-public-link">Ver site</a></nav></div>;
}
