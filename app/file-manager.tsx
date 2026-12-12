"use client";
import FilePicker from "./file-picker";
import { canonicalTeamUsername } from "@/lib/workspace-config";
import { engineeringFileAccept } from "@/lib/engineering-file";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, Eye, FileUp, FileText, Pencil, Trash2 } from "lucide-react";
import { FILE_STAGES,CLIENT_DOCUMENT_FOLDERS,CLIENT_AREAS,isClientDocumentFolder } from "@/lib/workspace-config";
type SavedFile = {
  id: string;
  category: string;
  stage: string;
  title: string;
  purpose: string;
  name: string;
  size: number;
  created_at: string;
  created_by: string;
  content_type: string;
  updated_at: string | null;
  updated_by: string | null;
};
const formats =
  ".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt,.odt,.ods,.zip,.rar";
export async function workspaceRequest(
  path: string,
  data?: unknown,
  method = "POST",
) {
  const response = await fetch("/api/workspace/" + path, {
    method: data === undefined ? "GET" : method,
    headers:
      data === undefined
        ? {}
        : {
            "X-Mega-Intent": "workspace",
            ...(data instanceof FormData
              ? {}
              : { "Content-Type": "application/json" }),
          },
    body:
      data === undefined
        ? undefined
        : data instanceof FormData
          ? data
          : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Não foi possível concluir.");
  return result;
}
export default function FileManager({
  section,
  category,
  clientId = "",
  projectId = "",
  readOnly = false,
  allowUpload = true,
  onFilesChanged,
}: {
  section: string;
  category: string;
  clientId?: string;
  projectId?: string;
  readOnly?: boolean;
  allowUpload?: boolean;
  onFilesChanged?:()=>void;
}) {
  const projectArea=section==="projetos"||section==="engenharia";
  const permittedFormats = section === "engenharia" ? engineeringFileAccept : formats;
  const limit=section==="engenharia"?10:20;
  const [notificationClients, setNotificationClients] = useState<
    { id: string; name: string }[]
  >([]);
  useEffect(() => {
    let active = true;
    if (projectArea && !projectId && !readOnly)
      workspaceRequest("clients")
        .then((r) => {
          if (active) setNotificationClients(r.clients);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [section, projectId, readOnly]);
  const [stage, setStage] = useState<string>(FILE_STAGES[0]);
  const [files, setFiles] = useState<SavedFile[]>([]);
  const [error, setError] = useState("");
  const [operation, setOperation] = useState<
    "upload" | "edit" | "delete" | null
  >(null);
  const busy = operation !== null;
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<SavedFile | null>(null);
  const [editing, setEditing] = useState<SavedFile | null>(null);
  const [editError, setEditError] = useState("");
  const editDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setFiles([]);
    workspaceRequest(
      "files?" + new URLSearchParams({ section, clientId, projectId }),
    )
      .then((r) => {
        if (active) setFiles(r.files);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [section, clientId, projectId, refresh]);
  useEffect(() => {
    if (editing && !editDialog.current?.open) editDialog.current?.showModal();
  }, [editing]);
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const file = data.get("file") as File;
    if (file.size > limit * 1024 * 1024) {
      setError(`Selecione um arquivo de até ${limit} MB.`);
      return;
    }
    setOperation("upload");
    setError("");
    setNotice("");
    data.set("section", section);
    data.set("category", category);
    data.set("stage", stage);
    data.set(
      "clientId",
      clientId || String(data.get("notificationClientId") || ""),
    );
    data.set("projectId", projectId);
    try {
      await workspaceRequest("files", data);
      form.reset();
      setRefresh((r) => r + 1);
      setNotice("Arquivo enviado e salvo.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOperation(null);
    }
  }
  async function remove(file: SavedFile) {
    if (
      !window.confirm(
        `Excluir o documento “${file.title}”? Ele deixará de aparecer nesta área e não poderá mais ser visualizado ou baixado pelo link atual.`,
      )
    )
      return;
    setOperation("delete");
    setError("");
    setNotice("");
    try {
      await workspaceRequest("files/" + file.id, {}, "DELETE");
      setFiles((rows) => rows.filter((f) => f.id !== file.id));
      if (preview?.id === file.id) setPreview(null);
      setNotice("Documento excluído.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOperation(null);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const data = new FormData(e.currentTarget);
    const replacement = data.get("file") as File;
    if (replacement?.name && !replacement.size) {
      setEditError("O arquivo selecionado está vazio. Escolha outro arquivo.");
      return;
    }
    if (replacement?.size > limit * 1024 * 1024) {
      setEditError(`Selecione um arquivo de até ${limit} MB.`);
      return;
    }
    data.set("revision", editing.updated_at ?? editing.created_at);
    if (!replacement?.size) data.delete("file");
    setOperation("edit");
    setEditError("");
    setNotice("");
    setError("");
    try {
      await workspaceRequest("files/" + editing.id, data, "PATCH");
      setEditing(null);
      setPreview(null);
      setRefresh((r) => r + 1);
      setNotice("Documento corrigido.");
    } catch (e) {
      setEditError((e as Error).message);
    } finally {
      setOperation(null);
    }
  }
  async function move(file:SavedFile,category:string){
    if(!category||category===file.category)return;
    setOperation('edit');setError('');setNotice('');
    try{await workspaceRequest('files/'+file.id+'/category',{category,revision:file.updated_at??file.created_at},'PATCH');setPreview(null);setRefresh(v=>v+1);setNotice('Documento movido para a pasta escolhida.');onFilesChanged?.();}
    catch(e){setError((e as Error).message);}finally{setOperation(null);}
  }
  const nameExample =
    section !== "clientes"
      ? "Ex.: Contrato assinado — cliente"
      : category === "Planilhas"
        ? "Ex.: Planilha da semana"
        : category === "Parcelas"
          ? "Ex.: Parcela do mês de outubro"
          : "Ex.: RG do cliente";
  const purposeExample =
    category === "Planilhas"
      ? "Ex.: Melhor controle semanal"
      : category === "Parcelas"
        ? "Ex.: Comprovante de pagamento da parcela de outubro"
        : "Ex.: Mostrar o RG do cliente";
  const grouped = section === "documentos";
  const visible = files.filter(
    (f) => f.category === category && (!grouped || f.stage === stage),
  );
  return (
    <div className="file-manager">
      {grouped && (
        <div
          className="workspace-tabs"
          role="tablist"
          aria-label="Situação dos arquivos"
        >
          {FILE_STAGES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              disabled={busy}
              aria-selected={s === stage}
              onClick={() => {
                setStage(s);
                setNotice("");
              }}
            >
              {s}
              <span>
                {
                  files.filter((f) => f.category === category && f.stage === s)
                    .length
                }
              </span>
            </button>
          ))}
        </div>
      )}
      {!readOnly && allowUpload && (
        <form className="file-upload-form" onSubmit={upload}>
          <label>
            {section === "clientes"
              ? "Nome do arquivo"
              : "Nome ou descrição do documento"}
            <input name="title" maxLength={160} placeholder={nameExample} />
          </label>
          {section === "clientes" && (
            <label>
              Para quê é este arquivo?
              <input
                name="purpose"
                maxLength={500}
                placeholder={purposeExample}
              />
            </label>
          )}
          {projectArea &&
            !projectId &&
            notificationClients.length > 0 && (
              <label>
                Cliente do projeto
                <select name="notificationClientId" required defaultValue="">
                  <option value="" disabled>
                    Selecione o cliente do projeto
                  </option>
                  {notificationClients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          <FilePicker label="Adicionar arquivo" name="file" required accept={permittedFormats} />
          <div className="file-upload-bottom">
            <small>
              {section==="engenharia"?"Até 10 MB por arquivo · PDF, JPG, PNG ou RAR":"Até 20 MB por arquivo · PDF, imagens, Word, planilhas, texto, ZIP e RAR"}
            </small>
            <button
              className="btn workspace-primary"
              disabled={busy || loading}
            >
              <FileUp size={17} />
              {operation === "upload" ? "Enviando…" : "Enviar arquivo"}
            </button>
          </div>
        </form>
      )}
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
        <p role="status">Carregando arquivos…</p>
      ) : visible.length === 0 ? (
        <div className="workspace-empty">
          <FileText size={27} />
          <p>
            {grouped
              ? `Nenhum arquivo em “${stage}”`
              : "Nenhum arquivo enviado"}
          </p>
          <small>Envie o primeiro arquivo usando o formulário acima.</small>
        </div>
      ) : (
        <ul className="workspace-file-list">
          {visible.map((f) => (
            <li key={f.id}>
              <div>
                <strong>{f.title}</strong>
                {f.purpose && <p className="file-purpose">{f.purpose}</p>}
                <small>
                  {f.name} ·{" "}
                  {(f.size / 1024).toLocaleString("pt-BR", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  KB · {new Date(f.created_at).toLocaleDateString("pt-BR")} ·{" "}
                  {canonicalTeamUsername(f.created_by)}
                </small>
                {f.updated_at && (
                  <small>
                    Corrigido em{" "}
                    {new Date(f.updated_at).toLocaleDateString("pt-BR")} ·{" "}
                    {canonicalTeamUsername(f.updated_by ?? "")}
                  </small>
                )}
              </div>
              <div className="workspace-file-actions">
                {!readOnly&&section==='clientes'&&(isClientDocumentFolder(f.category)||f.category===CLIENT_AREAS[0])&&<label className="document-move-label">Mover para<select value="" disabled={busy} onChange={e=>void move(f,e.target.value)}><option value="">Selecione a pasta</option>{CLIENT_DOCUMENT_FOLDERS.filter(folder=>folder.id!==f.category).map(folder=><option key={folder.id} value={folder.id}>{folder.label}</option>)}</select></label>}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPreview(f)}
                >
                  <Eye size={16} />
                  Visualizar
                </button>
                <a href={"/api/workspace/files/" + f.id + "?download=1"}>
                  <Download size={16} />
                  Baixar
                </a>
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditError("");
                        setEditing(f);
                      }}
                    >
                      <Pencil size={16} />
                      Corrigir
                    </button>
                    <button
                      type="button"
                      className="file-delete-button"
                      disabled={busy}
                      onClick={() => void remove(f)}
                    >
                      <Trash2 size={16} />
                      Excluir
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <dialog
          className="file-edit-dialog"
          ref={editDialog}
          aria-labelledby="file-edit-title"
          onCancel={(e) => {
            if (busy) e.preventDefault();
            else setEditing(null);
          }}
        >
          <div className="workspace-modal-heading">
            <h3 id="file-edit-title">Corrigir documento</h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancelar
            </button>
          </div>
          <form className="file-edit-form" key={editing.id} onSubmit={save}>
            <label>
              Nome do arquivo
              <input
                autoFocus
                name="title"
                required
                maxLength={160}
                defaultValue={editing.title}
                placeholder={nameExample}
              />
            </label>
            {section === "clientes" && (
              <label>
                Para quê é este arquivo?
                <input
                  name="purpose"
                  maxLength={500}
                  defaultValue={editing.purpose}
                  placeholder={purposeExample}
                />
              </label>
            )}
            <FilePicker label="Substituir arquivo (opcional)" name="file" accept={permittedFormats} />
            <small>
              Arquivo atual: {editing.name}. Selecione outro arquivo somente se
              quiser substituí-lo. Até {limit} MB.
            </small>
            {editError && (
              <p className="workspace-error" role="alert">
                {editError}
              </p>
            )}
            <div className="file-edit-buttons">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                Cancelar
              </button>
              <button className="btn workspace-primary" disabled={busy}>
                {operation === "edit" ? "Salvando…" : "Salvar correção"}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {preview && (
        <div
          className="workspace-modal"
          role="dialog"
          aria-modal="true"
          aria-label={"Visualizar " + preview.title}
          onKeyDown={(e) => {
            if (e.key === "Escape") setPreview(null);
          }}
        >
          <div className="workspace-modal-card">
            <div className="workspace-modal-heading">
              <h3>{preview.title}</h3>
              <button type="button" autoFocus onClick={() => setPreview(null)}>
                Fechar
              </button>
            </div>
            {/^(application\/pdf|image\/|text\/plain)/.test(
              preview.content_type,
            ) ? (
              <iframe
                title={preview.title}
                src={"/api/workspace/files/" + preview.id}
              />
            ) : (
              <div className="workspace-empty">
                <FileText size={40} />
                <p>{preview.name}</p>
                <p>
                  Baixe este arquivo para abrir no Word, Excel ou no aplicativo
                  correspondente.
                </p>
              </div>
            )}
            <a
              className="btn workspace-primary"
              href={"/api/workspace/files/" + preview.id + "?download=1"}
            >
              <Download size={17} />
              Baixar arquivo
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
