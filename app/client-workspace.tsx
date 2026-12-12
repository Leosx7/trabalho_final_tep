"use client";
import ClientPropertyPanel from "./construction-progress";
import ClientDocumentFolders from "./client-document-folders";
import ClientOverview from './client-overview';
import ProjectRequests from './project-requests';
import FinancePanel from './finance-panel';
import {ClientProcess} from './process-manager';
import { canonicalTeamUsername } from "@/lib/workspace-config";
import { useEffect, useState, type FormEvent } from "react";
import { ClipboardList, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import FileManager, { workspaceRequest } from "./file-manager";
import type {TeamSection} from "@/lib/team-access";
import { CLIENT_AREAS } from "@/lib/workspace-config";
type Client = { id: string; name: string; email?: string; phone?: string };
type Installment = {
  id: string;
  description: string;
  amount_cents: number;
  due_date: string;
  paid_at: string | null;
  paid_by: string | null;
};
const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const CLIENT_DETAIL_AREAS=['Ficha',...CLIENT_AREAS,'Projetos','Engenharia/Medição','Processo','Financeiro','Acesso'];
const AREA_QUERY:Record<string,string>={ficha:'Ficha',documentos:CLIENT_AREAS[0],planilhas:'Planilhas',parcelas:'Parcelas',projetos:'Projetos',engenharia:'Engenharia/Medição',processo:'Processo',financeiro:'Financeiro',acesso:'Acesso'};
export default function ClientWorkspace({sections}:{sections:readonly TeamSection[]}) {
  const allowedAreas=CLIENT_DETAIL_AREAS.filter(area=>area==='Financeiro'?sections.includes('financeiro'):['Processo','Acesso'].includes(area)?sections.includes('processos')&&sections.includes('reservas'):area==='Engenharia/Medição'?sections.includes('engenharia'):area==='Projetos'?sections.includes('projetos'):true);
  const [deleting, setDeleting] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [area, setArea] = useState<string>('Ficha');
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  useEffect(()=>{const params=new URLSearchParams(window.location.search);setSelected(params.get('cliente')||'');setArea(allowedAreas.includes(AREA_QUERY[params.get('area')||''])?AREA_QUERY[params.get('area')||'']:'Ficha');},[]);
  function openArea(next:string,projectId?:string){if(!allowedAreas.includes(next))return;setArea(next);const url=new URL(window.location.href);url.searchParams.set('cliente',selected);url.searchParams.set('area',Object.keys(AREA_QUERY).find(key=>AREA_QUERY[key]===next)||'ficha');if(projectId)url.searchParams.set('project',projectId);else url.searchParams.delete('project');window.history.replaceState(null,'',url);}
  function selectClient(id:string){setSelected(id);setArea('Ficha');const url=new URL(window.location.href);url.searchParams.set('cliente',id);url.searchParams.set('area','ficha');url.searchParams.delete('project');window.history.replaceState(null,'',url);}
  useEffect(() => {
    workspaceRequest("clients")
      .then((r) => setClients(r.clients))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  async function addClient(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "");
    setBusy(true);
    setError("");
    try {
      const r = await workspaceRequest("clients", { name });
      setClients((c) =>
        [...c, { id: r.id, name }].sort((a, b) => a.name.localeCompare(b.name)),
      );
      selectClient(r.id);
      setSearch("");
      form.reset();
      setNotice("Cliente cadastrado.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function renameClient(client:Client){
    const name=window.prompt('Corrigir nome do cliente',client.name);
    if(name===null||name.trim()===client.name)return;
    setBusy(true);setError('');setNotice('');
    try{const result=await workspaceRequest('clients/'+client.id,{name,expectedName:client.name},'PATCH');setClients(rows=>rows.map(row=>row.id===client.id?{...row,name:result.name}:row).sort((a,b)=>a.name.localeCompare(b.name)));setNotice('Nome corrigido em todas as áreas do cliente.');}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function deleteClient(client: Client) {
    if (
      !window.confirm(
        `Excluir o cliente “${client.name}”? O cadastro e seus documentos, planilhas e parcelas deixarão de aparecer na área Clientes.`,
      )
    )
      return;
    setDeleting(true);
    setError("");
    setNotice("");
    try {
      await workspaceRequest("clients/" + client.id, {}, "DELETE");
      setClients((c) => c.filter((item) => item.id !== client.id));
      setSelected((current) => (current === client.id ? "" : current));
      setNotice("Cliente excluído.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }
  const client = clients.find((c) => c.id === selected);
  return (
    <>
      <div className="workspace-toolbar">
        <div>
          <h2>
            <UsersRound size={21} />
            Cadastro de clientes
          </h2>
          <p>
            Selecione um cliente para organizar documentos, planilhas e
            parcelas.
          </p>
        </div>
        <span className="workspace-count">{clients.length} clientes</span>
      </div>
      <form className="client-create-form" onSubmit={addClient}>
        <label>
          Nome do cliente
          <input
            name="name"
            required
            minLength={2}
            maxLength={160}
            placeholder="Nome completo do cliente"
          />
        </label>
        <button
          className="btn workspace-primary"
          disabled={busy || loading || deleting}
        >
          <Plus size={17} />
          {busy ? "Cadastrando…" : "Adicionar cliente"}
        </button>
      </form>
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
      <div className="client-layout">
        <aside className="client-sidebar">
          <label>
            Buscar cliente
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Digite um nome"
            />
          </label>
          {loading ? (
            <p>Carregando…</p>
          ) : (
            <>
              <div className="client-picker">
                {clients
                  .filter((c) =>
                    c.name
                      .toLocaleLowerCase()
                      .includes(search.toLocaleLowerCase()),
                  )
                  .map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      aria-pressed={selected === c.id}
                      disabled={deleting}
                      onClick={() => {
                        selectClient(c.id);
                        setNotice("");
                      }}
                    >
                      {c.name}
                    </button>
                  ))}
              </div>
              {!clients.length && <p>Nenhum cliente cadastrado.</p>}
            </>
          )}
        </aside>
        <section className="client-detail">
          {client ? (
            <>
              <div className="client-detail-heading">
                <div className="eyebrow">Pasta do cliente</div>
                <h2>{client.name}</h2>
                <div className="client-heading-actions">
                  <button type="button" disabled={busy || deleting} onClick={() => void renameClient(client)}>
                    <Pencil size={16} aria-hidden="true" />
                    Editar nome
                  </button>
                  <button
                    type="button"
                    className="client-delete-button"
                    disabled={busy || deleting}
                    onClick={() => void deleteClient(client)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {deleting ? "Excluindo…" : "Excluir cliente"}
                  </button>
                  {allowedAreas.includes("Processo") && (
                    <button type="button" className="client-process-button" onClick={() => openArea("Processo")}>
                      <ClipboardList size={16} aria-hidden="true" />
                      Acompanhar processo
                    </button>
                  )}
                </div>
              </div>
              <div
                className="workspace-tabs"
                role="tablist"
                aria-label="Áreas do cliente"
              >
                {allowedAreas.map((a) => (
                  <button
                    role="tab"
                    aria-selected={area === a}
                    key={a}
                    type="button"
                    onClick={() => openArea(a)}
                  >
                    {a === CLIENT_AREAS[0] ? "Documentos do cliente" : a}
                  </button>
                ))}
              </div>
              {area === 'Ficha' ? <><ClientOverview key={client.id+'overview'} clientId={client.id} open={openArea}/><ClientPropertyPanel key={client.id+'property'} clientId={client.id}/><ClientContactForm key={client.id} client={client} saved={updated=>setClients(rows=>rows.map(row=>row.id===updated.id?updated:row))}/></>
                : area === 'Projetos' ? <ProjectRequests key={client.id+'projects'} clientId={client.id}/>
                : area === 'Engenharia/Medição' ? <ProjectRequests key={client.id+'engineering'} clientId={client.id} mode="engenharia"/>
                : area === 'Financeiro' ? <FinancePanel key={client.id+'finance'} clientId={client.id} admin/>
                : area === 'Acesso' ? <ClientOverview key={client.id+'access'} clientId={client.id} open={openArea} accessOnly/>
                : area === 'Processo' ? <ClientProcess key={client.id+'process'} clientId={client.id} back={()=>openArea('Ficha')}/>
                : area === CLIENT_AREAS[0] ? <ClientDocumentFolders key={client.id} clientId={client.id}/> : area === "Parcelas" ? (
                <Installments key={client.id} clientId={client.id} />
              ) : (
                <FileManager
                  key={client.id + area}
                  section="clientes"
                  category={area}
                  clientId={client.id}
                />
              )}
            </>
          ) : (
            <div className="workspace-empty">
              <UsersRound size={38} />
              <h3>Organização por cliente</h3>
              <p>Cadastre ou selecione um cliente para começar.</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
function Installments({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<Installment[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const load = () =>
    workspaceRequest("installments?" + new URLSearchParams({ clientId })).then(
      (r) => setRows(r.installments),
    );
  useEffect(() => {
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [clientId]);
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const d = new FormData(form);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await workspaceRequest("installments", {
        clientId,
        description: d.get("description"),
        amountCents: Math.round(Number(d.get("amount")) * 100),
        dueDate: d.get("dueDate"),
      });
      await load();
      form.reset();
      setNotice("Parcela cadastrada.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function pay(row: Installment) {
    if (
      row.paid_at &&
      !window.confirm(
        "Desfazer a baixa desta parcela? O estorno ficará registrado.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await workspaceRequest(
        "installments",
        { id: row.id, paid: !row.paid_at },
        "PATCH",
      );
      await load();
      setNotice(
        row.paid_at
          ? "Baixa desfeita e estorno registrado."
          : "Baixa registrada.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="installments-panel">
      <h3>Anexos e comprovantes das parcelas</h3>
      <p className="receipt-hint">
        Envie o comprovante com o nome e a finalidade. Não é necessário informar
        valor ou cadastrar uma parcela.
      </p>
      <FileManager section="clientes" category="Parcelas" clientId={clientId} />
      <details className="workspace-attachment-details optional-payments">
        <summary>Controle de parcelas (opcional)</summary>
        <div className="optional-payments-content">
          <div className="payment-summary">
            <div>
              <span>Total cadastrado</span>
              <strong>
                {money(rows.reduce((s, r) => s + r.amount_cents, 0))}
              </strong>
            </div>
            <div>
              <span>Recebido</span>
              <strong>
                {money(
                  rows
                    .filter((r) => r.paid_at)
                    .reduce((s, r) => s + r.amount_cents, 0),
                )}
              </strong>
            </div>
            <div>
              <span>Em aberto</span>
              <strong>
                {money(
                  rows
                    .filter((r) => !r.paid_at)
                    .reduce((s, r) => s + r.amount_cents, 0),
                )}
              </strong>
            </div>
          </div>
          <h3>Adicionar parcela</h3>
          <form className="installment-form" onSubmit={add}>
            <label>
              Descrição
              <input
                name="description"
                placeholder="Ex.: Parcela 01 / 24"
                required
                maxLength={160}
              />
            </label>
            <label>
              Valor (R$)
              <input
                name="amount"
                type="number"
                min="0.01"
                max="10000000"
                step="0.01"
                required
              />
            </label>
            <label>
              Vencimento
              <input name="dueDate" type="date" required />
            </label>
            <button
              className="btn workspace-primary"
              disabled={busy || loading}
            >
              Adicionar parcela
            </button>
          </form>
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
          {loading ? (
            <p>Carregando parcelas…</p>
          ) : !rows.length ? (
            <div className="workspace-empty">
              Nenhuma parcela cadastrada para este cliente.
            </div>
          ) : (
            <div className="workspace-table-scroll">
              <table className="installment-table">
                <thead>
                  <tr>
                    <th>Parcela</th>
                    <th>Vencimento</th>
                    <th>Valor</th>
                    <th>Situação</th>
                    <th>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.description}</td>
                      <td>{r.due_date.split("-").reverse().join("/")}</td>
                      <td>{money(r.amount_cents)}</td>
                      <td>
                        {r.paid_at ? (
                          <>
                            <span className="payment-paid">Paga</span>
                            <small>
                              {new Date(r.paid_at).toLocaleDateString("pt-BR")}{" "}
                              · {canonicalTeamUsername(r.paid_by ?? "")}
                            </small>
                          </>
                        ) : (
                          <span>
                            {r.due_date < new Date().toLocaleDateString("sv-SE")
                              ? "Vencida"
                              : "Em aberto"}
                          </span>
                        )}
                      </td>
                      <td>
                        <button disabled={busy} onClick={() => void pay(r)}>
                          {r.paid_at ? "Desfazer baixa" : "Dar baixa"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

function ClientContactForm({
  client,
  saved,
}: {
  client: Client;
  saved: (client: Client) => void;
}) {
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const email = String(data.get("email") || "").trim(),
        phone = String(data.get("phone") || "").replace(/\D/g, "");
      await workspaceRequest("clients/" + client.id, { email, phone }, "PATCH");
      saved({ ...client, email, phone });
      setNotice("Dados do cliente salvos.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="module-settings">
      <summary>Dados de contato do cliente</summary>
      <p>O cliente pode criar a própria conta com este e-mail e acessar seu processo após confirmá-lo. Confira o endereço: ele autoriza o acesso ao processo e ao financeiro.</p>
      <form className="module-form" onSubmit={submit}>
        <label>
          E-mail
          <input
            name="email"
            type="email"
            maxLength={254}
            defaultValue={client.email || ""}
          />
        </label>
        <label>
          WhatsApp
          <input
            name="phone"
            placeholder="55 + DDD + número"
            defaultValue={client.phone || ""}
          />
        </label>
        <button className="btn" disabled={busy}>
          Salvar contatos
        </button>
      </form>
      {error && (
        <p className="workspace-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
