"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CheckCircle2, LockKeyhole, Menu, RefreshCw, ShieldCheck, X, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogClose } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption } from "@/components/ui/table";
import { LOT_CODES, HOUSES, LOGO, money, type LotCode, type LotState, type Reservation } from "@/lib/catalog";
import About from "./about";
import { getSupabaseClient, syncClientSession } from "@/lib/supabase-client";

type Props = { isAdmin: boolean; initialLoggedIn: boolean; signInHref: string; signOutHref: string };
class RequestError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json", "X-Mega-Intent": "reservation", ...options.headers } });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(data?.error || "Não foi possível concluir a operação. Tente novamente.", response.status);
  if (!data) throw new RequestError("A resposta não pôde ser verificada. Atualize a consulta.", 503);
  return data as T;
}
export default function Home({ initialLoggedIn, isAdmin, signInHref, signOutHref }: Props) {
  const [loggedIn, setLoggedIn] = useState(initialLoggedIn);
  const [menuOpen, setMenuOpen] = useState(false);
  const [lots, setLots] = useState<LotState[] | null>(null);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [lotsError, setLotsError] = useState("");
  const [privateError, setPrivateError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedLot, setSelectedLot] = useState<LotCode | null>(null);
  const [houseId, setHouseId] = useState("");
  const [plansOpen, setPlansOpen] = useState(false);
  const [zoomHouse, setZoomHouse] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [desiredChanges, setDesiredChanges] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [cancelReservation, setCancelReservation] = useState<Reservation | null>(null);
  const refreshing = useRef(false);
  const panelRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const canReserve = loggedIn && !sessionExpired;
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    void getSupabaseClient().then(async supabase => {
      const apply = async (accessToken?: string) => {
        if (!active) return;
        if (!accessToken) { setLoggedIn(false); return; }
        try { await syncClientSession(accessToken); if (active) { setLoggedIn(true); setSessionExpired(false); } }
        catch { if (active) { setLoggedIn(false); setSessionExpired(true); } }
      };
      const { data } = await supabase.auth.getSession();
      await apply(data.session?.access_token);
      const listener = supabase.auth.onAuthStateChange((_event, session) => { void apply(session?.access_token); });
      unsubscribe = () => listener.data.subscription.unsubscribe();
    }).catch(() => { if (active && !initialLoggedIn) setLoggedIn(false); });
    return () => { active = false; unsubscribe(); };
  }, [initialLoggedIn]);
  const reload = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true; setLoading(true);
    try {
      const [publicResult, ownResult] = await Promise.allSettled([
        api<{ lots: LotState[] }>("/api/lots"),
        loggedIn ? api<{ reservations: Reservation[] }>("/api/reservations") : Promise.resolve({ reservations: [] }),
      ]);
      if (publicResult.status === "fulfilled") { setLots(publicResult.value.lots); setLotsError(""); }
      else { setLots(null); setLotsError("Não foi possível verificar a disponibilidade. Atualize a consulta antes de reservar."); }
      if (ownResult.status === "fulfilled") { setReservations(ownResult.value.reservations); setPrivateError(""); setSessionExpired(false); }
      else {
        setReservations([]); setPrivateError("Não foi possível carregar suas reservas.");
        if (ownResult.reason instanceof RequestError && ownResult.reason.status === 401) {
          setSessionExpired(true); setPrivateError("Sua sessão expirou. Entre novamente para consultar suas reservas.");
        }
      }
    } finally { refreshing.current = false; setLoading(false); }
  }, [loggedIn]);
  useEffect(() => { void reload(); const focus = () => { void reload(); }; window.addEventListener("focus", focus); return () => window.removeEventListener("focus", focus); }, [reload]);
  useEffect(() => {
    if (!canReserve || !lots) return;
    const url = new URL(window.location.href);
    const requested = url.searchParams.get("reservar") as LotCode | null;
    if (!requested || !lots.some(l=>l.code===requested)) return;
    const state = lots.find(lot => lot.code === requested)?.status;
    queueMicrotask(() => {
      if (state === "disponivel") {
        setSelectedLot(requested);
        setMessage({ text: `Cadastro confirmado. Complete os dados para reservar o lote ${requested}.`, ok: true });
      } else {
        setMessage({ text: `O lote ${requested} já foi reservado. Escolha outro lote disponível.`, ok: false });
      }
    });
    url.searchParams.delete("reservar");
    window.history.replaceState(null, "", `${url.pathname}${url.search}#lotes`);
  }, [canReserve, lots]);
  useEffect(() => { if (selectedLot) { panelRef.current?.scrollIntoView({ block: "nearest" }); nameRef.current?.focus({ preventScroll: true }); } }, [selectedLot]);
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, []);
  const available = lots?.filter(l => l.status === "disponivel").length;
  const selectedState = lots?.find(l => l.code === selectedLot)?.status;
  const zoomModel = HOUSES.find(h => h.id === zoomHouse);
  async function reserve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !selectedLot) return;
    setBusy(true); setMessage(null);
    try {
      const data = await api<{ reservation: Reservation }>("/api/reservations", { method: "POST", body: JSON.stringify({
        lotCode: selectedLot, clientName: name, phone, houseId: houseId ? Number(houseId) : null, desiredChanges, consent,
      }) });
      setReservations(current => [...current.filter(r => r.id !== data.reservation.id), data.reservation]);
      setMessage({ text: `Reserva do lote ${data.reservation.lotName ?? selectedLot} registrada. Os dados estão em “Minhas reservas”. Fale com a empresa para confirmar as condições comerciais.`, ok: true });
      setName(""); setPhone(""); setDesiredChanges(""); setConsent(false); setSelectedLot(null);
    } catch (error) {
      setMessage({ text: error instanceof RequestError ? error.message : "Não foi possível confirmar o resultado. Confira Minhas reservas antes de tentar novamente.", ok: false });
      if (error instanceof RequestError && error.status === 401) setSessionExpired(true);
    } finally { await reload(); setBusy(false); }
  }
  async function cancel() {
    if (!cancelReservation || busy) return;
    setBusy(true); setMessage(null);
    try {
      await api(`/api/reservations/${cancelReservation.id}`, { method: "DELETE" });
      setMessage({ text: `Reserva do lote ${cancelReservation.lotName ?? cancelReservation.lotCode} cancelada. O lote foi liberado.`, ok: true });
      setCancelReservation(null);
    } catch (error) { setMessage({ text: error instanceof RequestError ? error.message : "Não foi possível confirmar o cancelamento. Atualize a consulta.", ok: false }); }
    finally { await reload(); setBusy(false); }
  }
  return <>
    <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
    <header className="site"><div className="wrap">
      <a className="logo" href="#conteudo" aria-label="Mega Engenharia — início"><img src={LOGO} alt="" width="36" height="36" /><div className="logo-text"><span className="l1">MEGA ENGENHARIA</span><span className="l2">e Locações</span></div></a>
      <nav aria-label="Menu principal" className={`links ${menuOpen ? "open" : ""}`} id="navLinks">
        {[["sobre", "Sobre"], ["modelos", "Modelos"], ["lotes", "Lotes"], ["consulta", "Consulta"], ["contato", "Contato"]].map(([id, label]) => <a key={id} href={`#${id}`} onClick={() => setMenuOpen(false)}>{label}</a>)}
      <a href={isAdmin ? "/administrador" : loggedIn ? "/cliente" : "/login"} className="account-nav">{isAdmin ? "Painel admin" : loggedIn ? "Minha área" : "Entrar"}</a>
      </nav>
      <Button type="button" variant="ghost" className="nav-toggle" aria-controls="navLinks" aria-expanded={menuOpen} aria-label={menuOpen ? "Fechar menu" : "Abrir menu"} onClick={() => setMenuOpen(v => !v)}>{menuOpen ? <X /> : <Menu />}</Button>
    </div></header>
    <main id="conteudo">
      <section className="hero"><div className="blueprint-grid" aria-hidden="true" /><div className="wrap">
        <div className="eyebrow">Construção de médio e alto padrão</div>
        <h1>Realizamos<br />mais que obras,<br />construímos sonhos.</h1>
        <div className="slogan">Construindo sonhos. Entregando qualidade.</div>
        <p className="lead">Do projeto à entrega, o melhor para sua obra. Conheça nossos modelos de casas e consulte os lotes disponíveis.</p>
        <div className="cta-row"><Button asChild className="btn"><a href="#modelos">Ver modelos de casas <ArrowUpRight /></a></Button><Button asChild variant="outline" className="btn ghost"><a href="#lotes">Ver lotes disponíveis</a></Button></div>
        <div className="hero-stats"><div><div className="num">7</div><div className="lab">modelos de casa</div></div><div><div className="num">R$ 115 mil</div><div className="lab">a partir de</div></div><div><div className="num">{available ?? "—"}</div><div className="lab">lotes disponíveis</div></div><div><div className="num">5</div><div className="lab">etapas do processo</div></div></div>
      </div></section>
      <About />
      <section className="modelos" id="modelos"><div className="wrap">
        <div className="section-head"><div className="eyebrow">Portfólio</div><h2>Modelos de casas</h2><p>Sete plantas, de 55 m² a 109 m², para diferentes fases da vida. Na reserva, você pode descrever as alterações desejadas para análise da equipe.</p></div>
        <div className="plantas-grid">{HOUSES.map(h => <article className="planta-card" key={h.id}>
          {h.id >= 6 && <span className="badge-novo">Novo projeto</span>}
          <button className="image-zoom" aria-label={`Ampliar planta ${h.id}, ${h.area} metros quadrados`} onClick={() => setZoomHouse(h.id)}><img className="planta-img" src={h.image} alt={`Planta ${h.id} — ${h.area} m²`} loading="lazy" /><span><ZoomIn size={14} /> Ampliar planta</span></button>
          <div className="planta-body"><div className="planta-n">Planta {h.id}</div><h3 className="planta-m2">{h.area} m²</h3><ul className="planta-feats">{h.features.map(f => <li key={f}>{f}</li>)}</ul><div className="planta-price"><span>A partir de</span><b>{money(h.price)}</b></div>
            <Button asChild variant="outline" className="btn ghost model-select"><a href="#lotes" onClick={() => { setHouseId(String(h.id)); setMessage(null); }}>Escolher esta planta</a></Button>
          </div>
        </article>)}</div>
      </div></section>
      <section id="lotes"><div className="wrap">
        <div className="section-head"><div className="eyebrow">Lotes</div><h2>Lotes disponíveis para reserva</h2><p>Escolha um lote e registre sua reserva com uma conta autenticada. Dados de clientes não aparecem na consulta pública.</p></div>
        <div className="security-note"><ShieldCheck size={22} /><div><b>Seus dados ficam privados.</b><p>Os dados ficam acessíveis à conta responsável e ao administrador autorizado.</p></div></div>
        {!canReserve && <div className="sign-in-note"><p>{sessionExpired ? "Entre novamente para continuar." : "A consulta é livre. Para reservar, entre na sua conta."}</p><Button asChild className="btn"><a href={signInHref} target="_top"><LockKeyhole /> Acessar minha conta</a></Button></div>}
        {houseId && <p className="chosen-house">Planta {houseId} selecionada. Agora escolha um lote disponível.</p>}
        <div className="refresh-row"><div className="legend"><span><i className="disp" /> Disponível</span><span><i className="res" /> Reservado</span></div><Button variant="outline" disabled={loading || busy} onClick={() => void reload()}><RefreshCw size={15} className={loading ? "spin" : ""} />{loading ? "Consultando…" : "Atualizar"}</Button></div>
        {lotsError && <p role="alert" className="feedback error">{lotsError}</p>}
        <div className="lot-grid" aria-busy={loading}>{(lots ?? []).map(lot => {
          const code=lot.code; const label=lot.name ?? code; const state=lot.status;
          return <Button key={code} variant="outline" className={`lot ${state === "reservado" ? "reservado" : ""} ${selectedLot === code ? "selected" : ""}`}
            disabled={!state || state === "reservado" || busy || loading} aria-pressed={selectedLot === code}
            aria-label={`Lote ${label}, ${state === "disponivel" ? "disponível" : state === "reservado" ? "reservado" : "disponibilidade não verificada"}`}
            onClick={() => {
              if (!canReserve) {
                window.location.assign(`/login?cadastro=cliente&lote=${encodeURIComponent(code)}`);
                return;
              }
              setSelectedLot(code); setMessage(null);
            }}><span className="code">{label}</span><span className="quadra">{lot.sizeM2 ? `${lot.sizeM2.toLocaleString("pt-BR")} m²` : "Tamanho a informar"}</span><span className="lot-status">{state === "disponivel" ? "Disponível" : state === "reservado" ? "Reservado" : loading ? "Verificando…" : "Indisponível para consulta"}</span></Button>;
        })}</div>
        {selectedLot && <section className="lot-panel open" ref={panelRef} aria-labelledby="reserve-title">
          <Button variant="ghost" size="icon" className="close-x" aria-label="Fechar formulário" disabled={busy} onClick={() => setSelectedLot(null)}><X /></Button>
          <h3 id="reserve-title">Reservar lote {lots?.find(l=>l.code===selectedLot)?.name ?? selectedLot}</h3><p className="sub">Preencha os dados somente se tiver autorização do cliente.</p>
          {!canReserve ? <Button asChild className="btn"><a href={signInHref} target="_top">Entrar para reservar</a></Button> :
          <form onSubmit={reserve} aria-busy={busy}>
            <div className="form-grid"><div><Label htmlFor="client-name">Nome do cliente</Label><Input ref={nameRef} id="client-name" autoComplete="name" required minLength={2} maxLength={80} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></div>
              <div><Label htmlFor="client-phone">Telefone com DDD (opcional)</Label><Input id="client-phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={30} placeholder="(86) 99999-9999" value={phone} disabled={busy} onChange={e => setPhone(e.target.value)} /></div></div>
            <Label htmlFor="client-house">Planta desejada</Label><NativeSelect id="client-house" value={houseId} disabled={busy} onChange={e => setHouseId(e.target.value)}><NativeSelectOption value="">A definir depois</NativeSelectOption>{HOUSES.map(h => <NativeSelectOption key={h.id} value={String(h.id)}>Planta {h.id} — {h.area} m² ({money(h.price)})</NativeSelectOption>)}</NativeSelect>
            <Button type="button" variant="outline" className="view-plans-button" disabled={busy} onClick={() => setPlansOpen(true)}><ZoomIn size={17} /> Ver plantas das casas</Button>
            <div><Label htmlFor="desired-changes">Alterações desejadas (opcional)</Label><Textarea id="desired-changes" value={desiredChanges} disabled={busy} maxLength={1000} rows={5} aria-describedby="desired-changes-help desired-changes-count" placeholder="Ex.: trocar o banheiro de local, ampliar a cozinha ou adicionar uma porta lateral." onChange={e => setDesiredChanges(e.target.value)} /><div className="field-help"><span id="desired-changes-help">Descreva livremente o que gostaria de mudar. A equipe analisará a viabilidade e o orçamento.</span><span id="desired-changes-count" aria-live="polite">{desiredChanges.length}/1.000</span></div></div>
            <div className="consent"><Checkbox id="privacy-consent" checked={consent} disabled={busy} onCheckedChange={v => setConsent(v === true)} /><Label htmlFor="privacy-consent">Tenho autorização para informar estes dados e estou ciente de que serão usados para registrar e gerenciar esta reserva. <a href="#privacidade">Entenda a privacidade.</a></Label></div>
            <Button type="submit" className="btn" disabled={busy || !consent || loading || selectedState !== "disponivel"}>{busy ? "Registrando…" : `Confirmar reserva do lote ${selectedLot}`}</Button>
            {selectedState !== "disponivel" && <p className="feedback error">A disponibilidade deste lote precisa ser confirmada. Atualize a consulta.</p>}
          </form>}
        </section>}
        {message && <p className={`feedback ${message.ok ? "success" : "error"}`} role={message.ok ? "status" : "alert"}>{message.ok && <CheckCircle2 size={20} />}{message.text}</p>}
      </div></section>
      <section className="consulta-section" id="consulta"><div className="wrap">
        <div className="section-head"><div className="eyebrow">Consulta protegida</div><h2>Disponibilidade e minhas reservas</h2><p>O status dos lotes pode ser consultado por todos. Nome, contato, planta e alterações desejadas aparecem apenas para a conta responsável e para o administrador autorizado.</p></div>
        <div className="availability-summary" aria-live="polite">{lots ? `${lots.length - (available ?? 0)} de ${lots.length} lotes reservados · ${available} disponíveis` : "Disponibilidade ainda não verificada."}</div>
        {canReserve ? <><div className="private-heading"><h3>Minhas reservas</h3><a className="small-link" href="/cliente">Abrir área do cliente</a><a href={signOutHref} target="_top" className="small-link">Sair da conta</a></div>
          {privateError ? <p role="alert" className="feedback error">{privateError}</p> : <Table><TableCaption>Dados privados da sua conta. Cancelar remove os dados da reserva ativa.</TableCaption><TableHeader><TableRow><TableHead>Lote</TableHead><TableHead>Cliente</TableHead><TableHead>Planta</TableHead><TableHead>Alterações</TableHead><TableHead>Contato</TableHead><TableHead>Registro</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader><TableBody>
            {reservations.map(r => <TableRow key={r.id}><TableCell><b>{r.lotName ?? r.lotCode}</b></TableCell><TableCell>{r.clientName}</TableCell><TableCell>{r.houseId ? `Planta ${r.houseId}` : "A definir"}</TableCell><TableCell className="changes-cell">{r.desiredChanges || "Nenhuma solicitada"}</TableCell><TableCell>{r.phone || "Não informado"}</TableCell><TableCell>{new Date(r.createdAt).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" })}</TableCell><TableCell><Button variant="outline" disabled={busy} onClick={() => { setCancelReservation(r); setMessage(null); }}>Cancelar reserva</Button></TableCell></TableRow>)}
            {!reservations.length && <TableRow><TableCell colSpan={7} className="empty">{loading ? "Carregando suas reservas…" : "Você ainda não tem reservas registradas nesta conta."}</TableCell></TableRow>}
          </TableBody></Table>}
        </> : <div className="sign-in-note"><p>{privateError || "Entre na conta utilizada no cadastro para consultar ou cancelar suas reservas."}</p><Button asChild className="btn"><a href={signInHref} target="_top">Consultar minhas reservas</a></Button></div>}
      </div></section>
      <section className="contato" id="contato"><div className="wrap"><div className="contato-grid"><div>
        <img className="logo-mark" src={LOGO} alt="Mega Engenharia e Locações" width="64" height="64" />
        <div className="section-head"><div className="eyebrow">Contato</div><h2>Vamos construir juntos o seu sonho!</h2></div>
        <div className="contact-list"><div><b>WhatsApp</b><a href="https://wa.me/5586994843534" target="_blank" rel="noopener noreferrer">(86) 99484-3534 ↗</a></div><div><b>E-mail</b><a href="mailto:dp.megaengenharia@outlook.com.br">dp.megaengenharia@outlook.com.br</a></div><div><b>Instagram</b><a href="https://www.instagram.com/megaengenharia_/" target="_blank" rel="noopener noreferrer">@megaengenharia_ ↗</a></div></div>
      </div><div><p>Tem dúvidas sobre uma planta, lote ou valor? Converse com a equipe. As condições comerciais e a confirmação do atendimento são combinadas diretamente com a empresa.</p><Button asChild className="btn contact-cta"><a href="https://wa.me/5586994843534" target="_blank" rel="noopener noreferrer">Conversar no WhatsApp <ArrowUpRight /></a></Button><p className="contact-note">O link abre uma conversa. Nenhuma mensagem é enviada automaticamente.</p></div></div></div></section>
      <section id="privacidade" className="privacy-section"><div className="wrap"><div className="eyebrow">Privacidade</div><h2>Dados apenas onde são necessários.</h2><p>O site registra nome, telefone opcional, lote, planta escolhida, alterações desejadas e data. As alterações são usadas para a análise do projeto e do orçamento. A reserva fica vinculada à identificação da conta autenticada. A consulta geral mostra somente se o lote está disponível ou reservado.</p><p>A conta que cadastrou a reserva pode consultar e cancelar seus próprios registros. O administrador autorizado pode consultar todas as reservas e cancelar registros para gerenciar os lotes. O cancelamento remove esses dados da lista ativa. Contadores temporários de uso ajudam a limitar tentativas excessivas. Não informe documentos, dados bancários ou informações sensíveis nos campos.</p><p>Os links de WhatsApp e Instagram abrem serviços externos, sujeitos às políticas deles. Para questões sobre o atendimento, fale com a empresa pelos contatos acima.</p></div></section>
    </main>
    <footer><div className="wrap"><a className="logo" href="#conteudo"><img src={LOGO} alt="" width="28" height="28" /><span className="f-mono">Mega Engenharia e Locações</span></a><div className="f-mono">© 2026 Mega Engenharia e Locações · <a href="#privacidade">Privacidade</a></div></div></footer>
    <Dialog open={plansOpen} onOpenChange={setPlansOpen}><DialogContent className="reservation-plans-dialog" showCloseButton={false}><DialogTitle>Escolha a planta da sua casa</DialogTitle><DialogDescription>Veja os sete modelos disponíveis. Os valores são referentes ao modelo base e as alterações solicitadas serão analisadas pela equipe.</DialogDescription><div className="reservation-plans-grid">{HOUSES.map(h => <article className={houseId === String(h.id) ? "selected" : ""} key={h.id}><img src={h.image} alt={`Planta ${h.id} — ${h.area} m²`} loading="lazy" /><div><span>Planta {h.id}</span><strong>{h.area} m²</strong><small>A partir de {money(h.price)}</small><Button type="button" variant={houseId === String(h.id) ? "default" : "outline"} onClick={() => { setHouseId(String(h.id)); setPlansOpen(false); }}>{houseId === String(h.id) ? "Planta selecionada" : `Escolher planta ${h.id}`}</Button></div></article>)}</div><DialogClose asChild><Button variant="outline">Fechar</Button></DialogClose></DialogContent></Dialog>
    <Dialog open={Boolean(zoomModel)} onOpenChange={open => { if (!open) setZoomHouse(null); }}><DialogContent className="plan-dialog" showCloseButton={false}><DialogTitle>Planta {zoomModel?.id} — {zoomModel?.area} m²</DialogTitle><DialogDescription>Imagem original do projeto. Consulte a equipe para detalhes e personalização.</DialogDescription>{zoomModel && <img src={zoomModel.image} alt={`Planta ${zoomModel.id} ampliada`} />}<DialogClose asChild><Button variant="outline">Fechar planta</Button></DialogClose></DialogContent></Dialog>
    <AlertDialog open={Boolean(cancelReservation)} onOpenChange={open => { if (!open && !busy) setCancelReservation(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Cancelar reserva do lote {cancelReservation?.lotName ?? cancelReservation?.lotCode}?</AlertDialogTitle><AlertDialogDescription>O lote ficará disponível novamente e os dados desta reserva serão removidos. Esta ação não pode ser desfeita.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter className="reservation-confirm-actions"><AlertDialogCancel disabled={busy}>Manter reserva</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={e => { e.preventDefault(); void cancel(); }}>{busy ? "Cancelando…" : "Sim, cancelar reserva"}</AlertDialogAction></AlertDialogFooter>{message && !message.ok && <p role="alert" className="feedback error">{message.text}</p>}</AlertDialogContent></AlertDialog>
  </>;
}
