"use client";
import { ChevronDown, FolderOpen } from "lucide-react";
import FilePicker from "./file-picker";
import { useEffect, useState, type FormEvent } from "react";
import { integrationRequest as api } from "./integration-request";
import FileManager from "./file-manager";
import { engineeringFileAccept, engineeringFileError, isEngineeringFile } from "@/lib/engineering-file";
import { PROJECT_CATEGORIES,ENGINEERING_CATEGORIES } from "@/lib/workspace-config";
import {businessDay,deadlineState,DEADLINE_LABELS,displayDueDate} from '@/lib/project-deadline';
type Project = {
  id: string;
  client_name: string;
  client_id: string;
  title: string;
  briefing: string;
  responsible: string;
  status: string;
  version: number;
  due_date:string|null;
};
const labels: Record<string, string> = {
  solicitado: "Solicitado",
  em_andamento: "Em andamento",
  aguardando_informacoes: "Aguardando informações",
  concluido: "Concluído",
};
type Person={username:string;name:string;role?:string};
export default function ProjectRequests({mode='projetos',clientId}:{mode?:'projetos'|'engenharia';clientId?:string}) {
  const measurement=mode==='engenharia';
  const area=measurement?'measurements' as const:'engineering' as const;
  const categories=measurement?ENGINEERING_CATEGORIES:PROJECT_CATEGORIES;
  const [projects, setProjects] = useState<Project[]>([]),
    [clients, setClients] = useState<{ id: string; name: string }[]>([]),
    [people,setPeople]=useState<Person[]>([]),
    [admin, setAdmin] = useState(false),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [statusFilter,setStatusFilter]=useState('all'),[dateFilter,setDateFilter]=useState('all');
  async function load() {
    const result = await api(area, "projects"+(clientId?'?'+new URLSearchParams({clientId}):''));
    setProjects(result.projects);
    setSelected(current=>result.projects.some((p:Project)=>p.id===current)?current:result.projects[0]?.id||'');
    setAdmin(result.admin);
    if (result.admin) {const data=await api(area,'people');setClients(data.clients);setPeople(data.people.filter((p:Person)=>measurement?p.username==='engenheira_demo':p.role==='projetista'));}
  }
  useEffect(() => {
    setSelected(
      new URLSearchParams(window.location.search).get("project") || "",
    );
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [area,clientId]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = new FormData(form);
      if(data.get('responsible')==='auto')data.delete('responsible');
      const files = data
        .getAll("attachment")
        .filter((file): file is File => file instanceof File);
      if (!files.length || files.length > 20)
        throw new Error("Selecione de 1 a 20 anexos.");
      if (
        files.reduce((total, file) => total + file.size, 0) >
        20 * 1024 * 1024
      )
        throw new Error("Os anexos devem somar no máximo 20 MB.");
      if (files.some((file) => !isEngineeringFile(file)))
        throw new Error(engineeringFileError);
      const r = await api(area, "projects", data);
      form.reset();
      setSelected(r.id);
      await load();
      setNotice(
        r.designerAssigned
          ? "Solicitação e anexos salvos para o projetista."
          : "Solicitação e anexos salvos. Falta vincular um projetista para preparar o aviso interno.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function status(p: Project, value: string) {
    setBusy(true);
    setError("");
    try {
      await api(
        area,
        "projects/" + p.id,
        { status: value, version: p.version },
        "PATCH",
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const today=businessDay();
  const filtered=projects.filter(p=>(statusFilter==='all'||p.status===statusFilter)&&(dateFilter==='all'||deadlineState(p.status,p.due_date,today)===dateFilter));
  const project=filtered.find(p=>p.id===selected)||filtered[0];
  return (
    <section className="engineering-module">
      <div className="module-heading">
        <div>
          <h2>{measurement?"Solicitações de engenharia e medição":"Solicitações de projeto"}</h2>
          <p>Solicitações, descrições e anexos organizados por cliente.</p>
        </div>
      </div>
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
          <form className="module-form" onSubmit={submit}>
            <h3>Nova solicitação</h3>
            <label>
              Nome do cliente
              <select name="clientId" required defaultValue={clientId||''}>
                <option value="" disabled>
                  Selecione o cliente
                </option>
                {clients.filter(c=>!clientId||c.id===clientId).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {measurement&&<label>Tipo de solicitação<select name="requestKind"><option value="engineering">Engenharia</option><option value="measurement">Medição</option></select></label>}
            <label>Data prevista<input name="dueDate" type="date"/><small>Opcional. Sem data, a solicitação fica como “Sem prazo”.</small></label>
            {measurement?<label>Responsável<input readOnly value="engenheira_demo"/><input type="hidden" name="responsible" value="engenheira_demo"/></label>:<label>Projetista responsável<select name="responsible" defaultValue="auto"><option value="auto">Usar vinculação atual do cliente</option><option value="">Definir depois</option>{people.map(person=><option key={person.username} value={person.username}>{person.name}</option>)}</select></label>}
            <label>
              {measurement?'Solicitação':'Projeto'}
              <input
                name="project"
                required
                maxLength={160}
                placeholder={measurement?"Ex.: Medição da obra":"Ex.: Projeto arquitetônico"}
              />
            </label>
            <label className="form-wide">
              Descrição
              <textarea
                name="description"
                required
                maxLength={6000}
                rows={5}
                placeholder="Descreva o que deve ser elaborado ou alterado."
              />
            </label>
            <div className="form-wide project-attachment-field">
              <FilePicker label="Anexos" name="attachment" multiple required accept={engineeringFileAccept} />
              <small>
                PDF, JPG, PNG ou RAR, com até 10 MB por arquivo e 20 MB no total. Use Ctrl ou
                Shift para selecionar vários.
              </small>
            </div>
            <button className="btn workspace-primary" disabled={busy}>
              {busy ? "Enviando…" : "Enviar solicitação"}
            </button>
          </form>
        </>
      )}
      <div className="request-filters"><label>Situação<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">Todas as situações</option>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>Prazo<select value={dateFilter} onChange={e=>setDateFilter(e.target.value)}><option value="all">Todos os prazos</option>{Object.entries(DEADLINE_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><button type="button" className="operations-refresh" disabled={busy||loading} onClick={()=>{setError('');void load().catch(e=>setError(e.message));}}>Atualizar solicitações</button></div>
      {loading ? (
        <p role="status">Carregando solicitações…</p>
      ) : filtered.length === 0 ? (
        <p className="workspace-empty">Nenhuma solicitação corresponde aos filtros.</p>
      ) : (
        <div className="request-layout">
          <nav className="request-list" aria-label="Solicitações">
            <ul className="request-list-items">
              {filtered.map((request) => (
                <li key={request.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(request.id)}
                    aria-current={project?.id === request.id ? "true" : undefined}
                  >
                    <strong>{request.title}</strong>
                    <span className="request-card-client">{request.client_name}</span>
                    <span className="request-card-badges">
                      <span className="deadline-badge">{labels[request.status]}</span>
                      <span className={'deadline-badge ' + deadlineState(request.status, request.due_date, today)}>
                        {DEADLINE_LABELS[deadlineState(request.status, request.due_date, today)]}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {project ? (
            <article className="request-detail">
              <div className="eyebrow">{project.client_name}</div>
              <h3>{project.title}</h3>
              <p className="request-briefing">{project.briefing}</p>
              <div className="request-planning-info"><span className={'deadline-badge '+deadlineState(project.status,project.due_date,today)}>{DEADLINE_LABELS[deadlineState(project.status,project.due_date,today)]}</span><p><b>Data prevista:</b> {project.due_date?displayDueDate(project.due_date):'Não definida'} · <b>Responsável:</b> {people.find(p=>p.username===project.responsible)?.name||project.responsible||'A definir'}</p></div>
              {admin&&<RequestPlanningForm key={project.id+':'+project.version} project={project} people={people} area={area} changed={load}/>}
              <label>
                Andamento
                <select
                  value={project.status}
                  disabled={busy}
                  onChange={(e) => void status(project, e.target.value)}
                >
                  {Object.entries(labels).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <h4>{measurement?"Anexos de engenharia e medição":"Anexos e arquivos do projeto"}</h4>
              {categories.map((c, i) => (
                <details key={c} open={i === 0}>
                  <summary className="project-file-summary">
                    <span className="team-card-icon" aria-hidden="true"><FolderOpen size={20} /></span>
                    <span className="project-file-name">{c}</span>
                    <ChevronDown className="project-file-chevron" size={18} aria-hidden="true" />
                  </summary>
                  <FileManager
                    section={mode}
                    category={c}
                    projectId={project.id}
                    readOnly={!admin}
                  />
                </details>
              ))}
            </article>
          ) : (
            <p>Selecione uma solicitação para ver a descrição e os anexos.</p>
          )}
        </div>
      )}
    </section>
  );
}

function RequestPlanningForm({project,people,area,changed}:{project:Project;people:Person[];area:'engineering'|'measurements';changed:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function save(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setError('');setNotice('');const data=new FormData(event.currentTarget);
  try{await api(area,'projects/'+project.id,{version:project.version,dueDate:String(data.get('dueDate')||''),responsible:String(data.get('responsible')||'')},'PATCH');setNotice('Prazo e responsável salvos.');await changed();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <details className="request-planning-editor"><summary>Editar prazo e responsável</summary><form className="request-filters" onSubmit={save}><label>Data prevista<input type="date" name="dueDate" defaultValue={project.due_date||''}/></label>{area==='measurements'?<label>Responsável<input readOnly value="engenheira_demo"/><input type="hidden" name="responsible" value="engenheira_demo"/></label>:<label>Projetista responsável<select name="responsible" defaultValue={project.responsible||''}><option value="">Sem responsável</option>{project.responsible&&!people.some(p=>p.username===project.responsible)&&<option value={project.responsible}>{project.responsible} · indisponível</option>}{people.map(p=><option value={p.username} key={p.username}>{p.name}</option>)}</select></label>}<button className="btn workspace-primary" disabled={busy}>{busy?'Salvando…':'Salvar planejamento'}</button></form>{error&&<p role="alert" className="workspace-error">{error}</p>}{notice&&<p role="status" className="workspace-success">{notice}</p>}</details>;
}
