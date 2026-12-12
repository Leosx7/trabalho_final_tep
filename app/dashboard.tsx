"use client";
import { TeamHeader, TeamNavigation } from "./team-navigation";
import OperationsOverview from './operations-overview';
import { TEAM_SECTIONS, type TeamSection } from "@/lib/team-access";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, CheckCircle2, LayoutGrid, LockKeyhole, LogOut, RefreshCw, Search, ShieldCheck, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption } from "@/components/ui/table";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { HOUSES, LOGO, type LotState, type Reservation } from "@/lib/catalog";
type Props = { whatsappTests?:boolean; mode: "client" | "admin"; displayName: string; isAdmin: boolean; signOutHref: string; passwordAdmin?: boolean; sections?: TeamSection[] };
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function api<T>(path: string, method = "GET"): Promise<T> {
  const response = await fetch(path, { method, cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(12000), headers: { "X-Mega-Intent": "reservation" } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error || "Não foi possível concluir a operação.", response.status);
  if (!body) throw new ApiError("Resposta inválida. Atualize a consulta.", 503);
  return body as T;
}
export default function Dashboard({ whatsappTests=false, mode, displayName, isAdmin, signOutHref, passwordAdmin = false, sections = [...TEAM_SECTIONS] }: Props) {
  const admin = mode === "admin";
  const endpoint = admin ? "/api/admin/reservations" : "/api/reservations";
  const [rows, setRows] = useState<Reservation[] | null>(null);
  const [lots, setLots] = useState<LotState[] | null>(null);
  const [error, setError] = useState("");
  const [availabilityError, setAvailabilityError] = useState("");
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Reservation | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef(false);
  const reload = useCallback(async () => {
    if (active.current) return;
    active.current = true; setLoading(true);
    try {
      const [reservations, availability] = await Promise.allSettled([api<{ reservations: Reservation[] }>(endpoint), api<{ lots: LotState[] }>("/api/lots")]);
      if (reservations.status === "fulfilled") { setRows(reservations.value.reservations); setError(""); setLocked(false); }
      else { setRows(null); setError(reservations.reason instanceof ApiError ? reservations.reason.message : "Não foi possível consultar as reservas. Tente atualizar."); setLocked(reservations.reason instanceof ApiError && [401, 403].includes(reservations.reason.status)); }
      if (availability.status === "fulfilled") { setLots(availability.value.lots); setAvailabilityError(""); }
      else { setLots(null); setAvailabilityError("Não foi possível verificar a disponibilidade dos lotes."); }
    } finally { active.current = false; setLoading(false); }
  }, [endpoint]);
  useEffect(() => { void reload(); const onFocus = () => { void reload(); }; window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [reload]);
  async function cancel() {
    if (!selected || busy || locked) return;
    setBusy(true); setActionError(""); setNotice("");
    try {
      await api(`${endpoint}/${selected.id}`, "DELETE");
      setNotice(`Reserva do lote ${selected.lotName ?? selected.lotCode} cancelada. O lote foi liberado.`); setSelected(null);
    } catch (failure) {
      setActionError(failure instanceof ApiError ? failure.message : "Não foi possível confirmar o cancelamento. Atualize a lista antes de tentar novamente.");
    } finally { await reload(); setBusy(false); }
  }
  async function adminLogout() {
    setBusy(true);
    try {
      await api("/api/admin/logout", "POST");
      window.location.assign("/login");
    } catch {
      setActionError("Não foi possível encerrar a sessão. Tente novamente.");
      setBusy(false);
    }
  }
  const term = query.trim().toLocaleLowerCase("pt-BR");
  const filtered = rows?.filter(r => [r.lotCode, r.clientName, r.phone, r.desiredChanges].some(value => value.toLocaleLowerCase("pt-BR").includes(term))) ?? [];
  const available = lots?.filter(l => l.status === "disponivel").length;
  return <>
    <a className="skip-link" href="#painel">Pular para o painel</a>
    {admin ? <><TeamHeader displayName={displayName} passwordAdmin={passwordAdmin} signOutHref={signOutHref} /><TeamNavigation sections={sections} active="reservas" whatsappTests={whatsappTests} /></> : <header className="dashboard-header"><div className="wrap"><a className="logo" href="/inicio"><img src={LOGO} alt="" width="36" height="36" /><div className="logo-text"><span className="l1">MEGA ENGENHARIA</span><span className="l2">e Locações</span></div></a><nav aria-label="Menu da conta"><a href="/inicio">Ver site</a>{admin && !passwordAdmin ? <a href="/cliente">Área do cliente</a> : !admin && isAdmin ? <a href="/administrador">Painel administrativo</a> : null}{passwordAdmin ? <button type="button" className="dashboard-logout" disabled={busy} onClick={() => void adminLogout()}><LogOut size={15} /> Sair</button> : <a href={signOutHref} target="_top"><LogOut size={15} /> Sair</a>}</nav></div></header>}
    <main className="dashboard-main wrap" id="painel"><div className="dashboard-title-row"><div><div className="eyebrow">{admin ? <ShieldCheck size={17} /> : <UserRound size={17} />}{admin ? "Administração" : "Área do cliente"}</div><h1>{admin ? "Painel administrativo" : "Minhas reservas"}</h1><p>Olá, {displayName}. {admin ? "Acompanhe pendências, prazos e clientes, além das reservas e lotes." : "Acompanhe as reservas registradas na sua conta."}</p></div><Button asChild className="btn"><a href="/inicio#lotes">{admin ? "Cadastrar reserva" : "Escolher um lote"}<ArrowUpRight /></a></Button></div>
      {admin&&sections.includes("clientes")&&sections.includes("processos")&&<OperationsOverview/>}
      <div className="dashboard-stats"><article><span>{admin ? "Reservas ativas" : "Suas reservas"}</span><strong>{rows?.length ?? "—"}</strong><small>{admin ? "Todas as contas" : "Vinculadas à sua conta"}</small></article><article><span>Lotes disponíveis</span><strong>{available ?? "—"}</strong><small>{lots ? "Disponibilidade consultada" : "Aguardando verificação"}</small></article><article><span>Seu acesso</span><strong className="role-stat">{admin ? "Administrador" : "Cliente"}</strong><small><LockKeyhole size={13} />{admin ? "Conta autorizada" : "Dados privados"}</small></article></div>
      <section className="dashboard-section"><div className="dashboard-section-heading"><div><h2>{admin ? "Reservas dos clientes" : "Reservas da minha conta"}</h2><p>{admin ? "Os dados abaixo são restritos à administração autorizada." : "Apenas suas reservas aparecem aqui. O administrador autorizado também pode gerenciá-las."}</p></div><Button variant="outline" disabled={loading || busy} onClick={() => void reload()}><RefreshCw size={16} className={loading ? "spin" : ""} />{loading ? "Atualizando…" : "Atualizar"}</Button></div>
        {notice && <p role="status" className="feedback success"><CheckCircle2 size={19} />{notice}</p>}
        {error && <div role="alert" className="feedback error"><p>{error}</p>{locked && <a href="/login">Voltar ao acesso</a>}</div>}
        <div className="dashboard-search"><Label htmlFor="reservation-search"><Search size={16} />Buscar por lote, cliente, telefone ou alteração</Label><Input id="reservation-search" value={query} maxLength={80} onChange={e => setQuery(e.target.value)} placeholder="Digite para filtrar as reservas" disabled={!rows} /></div>
        {!error && <Table><TableCaption>{admin ? "Visão administrativa de todas as reservas ativas." : "Sua conta acessa somente os próprios registros."}</TableCaption><TableHeader><TableRow><TableHead>Lote</TableHead><TableHead>Cliente</TableHead><TableHead>Planta</TableHead><TableHead>Alterações desejadas</TableHead><TableHead>Contato</TableHead><TableHead>Data</TableHead><TableHead>Ação</TableHead></TableRow></TableHeader><TableBody>
          {filtered.map(r => <TableRow key={r.id}><TableCell><b>{r.lotName ?? r.lotCode}</b></TableCell><TableCell>{r.clientName}</TableCell><TableCell>{r.houseId ? `Planta ${r.houseId} · ${HOUSES.find(h => h.id === r.houseId)?.area ?? "—"} m²` : "A definir"}</TableCell><TableCell className="changes-cell">{r.desiredChanges || "Nenhuma solicitada"}</TableCell><TableCell>{r.phone || "Não informado"}</TableCell><TableCell>{new Date(r.createdAt).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" })}</TableCell><TableCell><Button variant="outline" disabled={busy || loading || locked} onClick={() => { setSelected(r); setActionError(""); }}>Cancelar reserva</Button></TableCell></TableRow>)}
          {!filtered.length && <TableRow><TableCell colSpan={7} className="dashboard-empty">{loading && !rows ? "Carregando reservas…" : term ? "Nenhuma reserva corresponde à busca." : admin ? "Nenhuma reserva registrada ainda." : "Você ainda não registrou uma reserva. Escolha um lote para começar."}</TableCell></TableRow>}
        </TableBody></Table>}
      </section>
      {admin && <section className="dashboard-section"><div className="dashboard-section-heading"><div><h2><LayoutGrid size={22} /> Situação dos lotes</h2><p>Disponibilidade geral, sem expor os dados dos clientes nesta visão.</p></div></div>{availabilityError ? <p role="alert" className="feedback error">{availabilityError}</p> : <div className="admin-lots">{lots?.map(l => <div className={l.status === "reservado" ? "taken" : ""} key={l.code}><b>{l.name ?? l.code}</b><span>{l.status === "reservado" ? "Reservado" : "Disponível"}</span></div>) ?? <p>Verificando lotes…</p>}</div>}</section>}
      {!admin && availabilityError && <p role="alert" className="feedback error">{availabilityError}</p>}
      <div className="dashboard-footer"><a href="/inicio" className="back-link"><ArrowLeft size={16} />Voltar ao site</a><a href="/inicio#privacidade">Privacidade</a><a href="/login">Tela de acesso</a></div>
    </main>
    <AlertDialog open={Boolean(selected)} onOpenChange={open => { if (!open && !busy) setSelected(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Cancelar reserva do lote {selected?.lotName ?? selected?.lotCode}?</AlertDialogTitle><AlertDialogDescription>{admin ? `Cliente: ${selected?.clientName}. ` : ""}O lote ficará disponível novamente e os dados desta reserva serão removidos. Esta ação não pode ser desfeita.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter className="reservation-confirm-actions"><AlertDialogCancel disabled={busy}>Manter reserva</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy || locked} onClick={e => { e.preventDefault(); void cancel(); }}>{busy ? "Cancelando…" : "Confirmar cancelamento"}</AlertDialogAction></AlertDialogFooter>{actionError && <p className="feedback error" role="alert">{actionError}</p>}</AlertDialogContent></AlertDialog>
  </>;
}
