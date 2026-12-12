"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { integrationRequest as api } from "./integration-request";
type Invoice = {
  id: string;
  client_name?: string;
  description: string;
  valor: number;
  vencimento: string;
  status: string;
  link_boleto: string | null;
  codigo_pix: string | null;
  payment_url: string | null;
};
const labels: Record<string, string> = {
  rascunho: "Rascunho",
  pendente: "Pendente",
  pago: "Pago",
  cancelado: "Cancelado",
  estornado: "Estornado",
  emitindo: "Emitindo",
  erro: "Falha na emissão",
  revisao: "Em revisão",
};
const money = (v: number) =>
  (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export default function FinancePanel({ admin = false,clientId }: { admin?: boolean;clientId?:string }) {
  const [invoices, setInvoices] = useState<Invoice[]>([]),
    [clients, setClients] = useState<any[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [configured, setConfigured] = useState(false),
    [pix, setPix] = useState<Invoice | null>(null),
    [notifications, setNotifications] = useState<any[]>([]);
  const draftId = useRef("");
  async function load() {
    const r = await api("finance", admin ? "admin"+(clientId?'?'+new URLSearchParams({clientId}):'') : "client");
    setInvoices(r.invoices);
    if (admin) {
      setClients(r.clients);
      setConfigured(r.gatewayConfigured);
      if(!clientId)setNotifications(
        (await api("engineering", "notifications")).notifications,
      );
    }
  }
  useEffect(() => {
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [admin,clientId]);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      d = new FormData(form),
      amount = String(d.get("amount"));
    if (!/^\d+([,.]\d{1,2})?$/.test(amount)) {
      setError("Informe o valor sem separador de milhar. Ex.: 1500,50.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    draftId.current ||= crypto.randomUUID();
    try {
      await api("finance", "invoices", {
        id: draftId.current,
        clientId: d.get("clientId"),
        description: d.get("description"),
        valor: Math.round(Number(amount.replace(",", ".")) * 100),
        vencimento: d.get("date"),
      });
      draftId.current = "";
      form.reset();
      await load();
      setNotice(
        "Fatura salva como rascunho. Use Emitir cobrança para gerar o boleto no gateway.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function action(id: string, kind: string) {
    if (kind === "emit" && !confirm("Emitir esta cobrança no Asaas?")) return;
    setBusy(true);
    setError("");
    try {
      await api("finance", `invoices/${id}/${kind}`, {});
      await load();
    } catch (e) {
      setError((e as Error).message);
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  async function retry() {
    setBusy(true);
    setError("");
    try {
      const r = await api("engineering", "notifications/retry", {});
      setNotice(
        r.disabled
          ? "Avisos ainda desativados. Configure as credenciais e NOTIFICATIONS_ENABLED."
          : "Fila processada. Confira os resultados abaixo.",
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="engineering-module">
      <h2>{admin ? "Gestão financeira" : "Minhas faturas"}</h2>
      <p>
        {admin
          ? "Gere faturas e acompanhe os avisos por e-mail e WhatsApp."
          : "Consulte seus vencimentos e as opções de pagamento."}
      </p>
      {error && (
        <p className="workspace-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="workspace-success" role="status">
          {notice}
        </p>
      )}
      {admin && (
        <>
          <form className="module-form" onSubmit={create}>
            <h3>Gerar fatura</h3>
            <label>
              Cliente
              <select name="clientId" required defaultValue={clientId||''}>
                <option value="" disabled>
                  Selecione
                </option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Descrição
              <input name="description" required maxLength={160} />
            </label>
            <label>
              Valor (R$)
              <input
                name="amount"
                required
                inputMode="decimal"
                placeholder="1500,50"
              />
            </label>
            <label>
              Vencimento
              <input name="date" required type="date" />
            </label>
            <button className="btn workspace-primary" disabled={busy}>
              Salvar fatura
            </button>
          </form>
          {!configured && (
            <p className="module-hint">
              Gateway aguardando configuração. É possível preparar rascunhos;
              boletos e PIX serão disponibilizados após a emissão real.
            </p>
          )}
        </>
      )}
      {loading ? (
        <p role="status">Carregando faturas…</p>
      ) : invoices.length === 0 ? (
        <p className="workspace-empty">Nenhuma fatura disponível.</p>
      ) : (
        <div className="invoice-list">
          {invoices.map((f) => (
            <article key={f.id} className="invoice-card">
              <div>
                <small>{f.client_name || "Sua cobrança"}</small>
                <h3>{f.description}</h3>
                <p>Vencimento: {f.vencimento.split("-").reverse().join("/")}</p>
                <span className={"invoice-status status-" + f.status}>
                  {labels[f.status] || "Em análise"}
                </span>
              </div>
              <div className="invoice-actions">
                <strong>{money(f.valor)}</strong>
                {f.status === "pendente" && (
                  <>
                    <a
                      className="btn"
                      href={f.link_boleto || f.payment_url || undefined}
                      aria-disabled={!f.link_boleto && !f.payment_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Boleto
                    </a>
                    <button
                      className="btn"
                      disabled={!f.codigo_pix && !f.payment_url}
                      onClick={() =>
                        f.codigo_pix
                          ? setPix(f)
                          : window.open(
                              f.payment_url!,
                              "_blank",
                              "noopener,noreferrer",
                            )
                      }
                    >
                      PIX
                    </button>
                  </>
                )}
                {admin && (
                  <>
                    {["rascunho", "erro", "revisao", "emitindo"].includes(
                      f.status,
                    ) && (
                      <button
                        className="btn"
                        disabled={busy || !configured}
                        onClick={() => void action(f.id, "emit")}
                      >
                        {f.status === "revisao"
                          ? "Conciliar emissão"
                          : "Emitir cobrança"}
                      </button>
                    )}
                    {!["rascunho", "erro"].includes(f.status) && (
                      <button
                        disabled={busy || !configured}
                        onClick={() => void action(f.id, "sync")}
                      >
                        Atualizar pagamento
                      </button>
                    )}
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {pix && (
        <div
          className="workspace-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Código PIX"
        >
          <div className="workspace-modal-card invoice-pix-card">
            <h3>PIX · {pix.description}</h3>
            <label>
              Código copia e cola
              <textarea
                readOnly
                rows={5}
                value={pix.codigo_pix || ""}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <div className="dialog-actions">
              <button
                className="btn"
                onClick={() => {
                  navigator.clipboard
                    .writeText(pix.codigo_pix || "")
                    .then(() => setNotice("PIX copiado."))
                    .catch(() =>
                      setError("Selecione e copie o código manualmente."),
                    );
                }}
              >
                Copiar PIX
              </button>
              <button className="btn workspace-secondary" onClick={() => setPix(null)}>
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
      {admin && !clientId && (
        <details className="module-settings">
          <summary>Avisos por e-mail e WhatsApp</summary>
          <p>
            Régua de vencimento: 5, 3 e 1 dia antes, no horário de Brasília.
            Cada canal tem tentativas independentes.
          </p>
          <button className="btn" disabled={busy} onClick={() => void retry()}>
            Tentar avisos com falha
          </button>
          <ul className="notification-log">
            {notifications.map((n) => (
              <li key={n.id}>
                <span>
                  {n.channel === "email" ? "E-mail" : "WhatsApp"} · {n.status}
                </span>
                <small>
                  {n.attempts} tentativa(s)
                  {n.last_error ? " · " + n.last_error : ""}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
