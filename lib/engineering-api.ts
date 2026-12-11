import {ENGINEERING_CATEGORIES,canAccessEngineering,canAccessAllProjects} from "./workspace-config";
import { engineeringDescription } from './security-input';
import {
  boundedBody,
  FileInputError,
} from "./workspace-file-input";
import { validatedEngineeringFile } from "./engineering-file";
import type { FileBucket } from "./workspace-api";
import type { Database } from "./reservations-api";
import { cleanText, mutationOrigin, readJson, transaction } from "./db-utils";
import {
  workflowNotifications,
  type IntegrationEnv,
  processNotificationQueue,
} from "./notification-service";
import { adminAccounts } from "./admin-auth";
import {validDueDate} from './project-deadline';
export type EngineeringActor = {
  username: string;
  sections: readonly string[];
  role?: string;
} | null;
export const isEngineeringAdmin = (actor: EngineeringActor) =>
  Boolean(actor?.sections.includes("reservas") && actor?.role !== "projetista");
export async function canReadProject(db:Database,actor:EngineeringActor,projectId:string,requiredModule?:string){
 if(!actor)return false;
 const row=await db.prepare(`SELECT p.id,p.module FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id
  WHERE p.id=? AND c.deleted_at IS NULL AND (?=1 OR (p.module='engenharia' AND ?='engenheira_demo') OR (p.module='projetos' AND (p.responsible=? OR ?=1)))`).bind(projectId,isEngineeringAdmin(actor)?1:0,actor.username,actor.username,canAccessAllProjects(actor.username)?1:0).first<{id:string;module:string}>();
 if(row?.module==='engenharia'&&!canAccessEngineering(actor.username))return false;
 return Boolean(row&&(!requiredModule||row.module===requiredModule)&&(isEngineeringAdmin(actor)||actor.sections.includes(row.module)));
}
export async function isDesigner(db: Database, actor: EngineeringActor) {
  if (!actor) return false;
  const profile = await db
    .prepare("SELECT role FROM team_profiles WHERE username=?")
    .bind(actor.username)
    .first<{ role: string }>();
  return actor.role === "projetista" || profile?.role === "projetista";
}
export async function handleEngineeringApi(
  request: Request,
  db: Database | undefined,
  actor: EngineeringActor,
  accountsValue = "",
  env: IntegrationEnv = {},
  bucket?: FileBucket,
) {
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  if (!actor) return json({ error: "Entre com sua conta da equipe." }, 401);
  if (!db) return json({ error: "Banco indisponível." }, 503);
  const measurement=new URL(request.url).pathname.startsWith('/api/measurements/');
  const module=measurement?'engenharia':'projetos';
  const area=measurement?'measurements':'engineering';
  if(measurement&&!canAccessEngineering(actor.username))return json({error:'Engenharia/Medição está restrita à engenheira_demo e à administração.'},403);
  if (!actor.sections.includes(module) && !isEngineeringAdmin(actor))
    return json({ error: "Acesso negado." }, 403);
  const url = new URL(request.url),
    path = url.pathname.replace(`/api/${area}/`, "");
  if (request.method !== "GET" && !mutationOrigin(request, area))
    return json({ error: "Origem inválida." }, 403);
  try {
    if (path === "projects" && request.method === "GET") {
      const clientFilter=url.searchParams.get('clientId')??'';
      if(clientFilter&&!/^[\w-]{1,80}$/.test(clientFilter))return json({error:'Cliente inválido.'},400);
      const projects = (
        await db
          .prepare(
            `SELECT p.*,c.name client_name FROM engineering_projects p JOIN workspace_clients c ON c.id=p.client_id
        WHERE c.deleted_at IS NULL AND p.module=? AND (?=1 OR (p.module='engenharia' AND ?='engenheira_demo') OR (p.module='projetos' AND (p.responsible=? OR ?=1))) AND (?='' OR p.client_id=?) ORDER BY p.created_at DESC LIMIT 500`,
          )
          .bind(module, isEngineeringAdmin(actor) ? 1 : 0, actor.username,actor.username,canAccessAllProjects(actor.username)?1:0,clientFilter,clientFilter)
          .all()
      ).results;
      return json({ projects:projects.map((p:any)=>measurement?{...p,responsible:'engenheira_demo'}:p), admin: isEngineeringAdmin(actor) });
    }
    if (
      path === "people" &&
      request.method === "GET" &&
      isEngineeringAdmin(actor)
    ) {
      const profiles = (
        await db.prepare("SELECT * FROM team_profiles").all<any>()
      ).results;
      return json({
        people: adminAccounts(accountsValue).map((a) => ({
          username: a.username,
          name: a.displayName,
          ...profiles.find((p) => p.username === a.username),
        })),
        clients: (
          await db
            .prepare(
              "SELECT id,name,email,phone,gateway_customer_id FROM workspace_clients WHERE deleted_at IS NULL ORDER BY name",
            )
            .all()
        ).results,
      });
    }
    if (
      path === "people" &&
      request.method === "POST" &&
      isEngineeringAdmin(actor)
    ) {
      const d = await readJson(request);
      const target = adminAccounts(accountsValue).find(
        (a) => a.username === d.username,
      );
      if (!target || !["equipe", "projetista"].includes(d.role))
        return json({ error: "Conta ou nível inválido." }, 400);
      if (
        d.role === "projetista" &&
        (d.username === actor.username || target.sections?.includes("reservas"))
      )
        return json(
          { error: "Mantenha as contas administrativas com o nível atual." },
          400,
        );
      const email = typeof d.email === "string" ? d.email.trim() : "";
      const phone =
        typeof d.phone === "string" ? d.phone.replace(/\D/g, "") : "";
      if (
        (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
        email.length > 254 ||
        (phone && !/^\d{10,15}$/.test(phone))
      )
        return json(
          { error: "Confira e-mail e telefone com código do país e DDD." },
          400,
        );
      await db
        .prepare(
          `INSERT INTO team_profiles (username,role,email,phone) VALUES (?,?,?,?) ON CONFLICT(username) DO UPDATE SET role=excluded.role,email=excluded.email,phone=excluded.phone`,
        )
        .bind(d.username, d.role, email, phone)
        .run();
      return json({ ok: true });
    }
    if (
      path === "projects" &&
      request.method === "POST" &&
      isEngineeringAdmin(actor)
    ) {
      if (!bucket) return json({ error: "Arquivos indisponíveis." }, 503);
      const bytes = await boundedBody(request, 20 * 1024 * 1024 + 262144);
      const form = await new Request(request.url, {
        method: "POST",
        headers: { "content-type": request.headers.get("content-type") || "" },
        body: bytes,
      }).formData();
      const title = cleanText(form.get("project"));
      const briefing = engineeringDescription(form.get("description"));
      const clientId = String(form.get("clientId") || "");
      const requestKind=measurement?String(form.get('requestKind')||'engineering'):'project';
      const dueDate=String(form.get('dueDate')??'');
      if(dueDate&&!validDueDate(dueDate))return json({error:'Informe uma data prevista válida.'},400);
      if(measurement&&!['engineering','measurement'].includes(requestKind))return json({error:'Tipo de solicitação inválido.'},400);
      if (!title || !briefing || briefing.length > 6000)
        return json(
          {
            error:
              "Informe o cliente, projeto e descrição (até 6.000 caracteres).",
          },
          400,
        );
      const client = await db
        .prepare(
          "SELECT designer_username FROM workspace_clients WHERE id=? AND deleted_at IS NULL",
        )
        .bind(clientId)
        .first<{ designer_username: string }>();
      if (!client) return json({ error: "Cliente não encontrado." }, 404);
      // Projects use an assigned designer; Engineering/Measurement is owned by engenheira_demo. Never notify the client.
      const designers = (
        await db
          .prepare("SELECT username FROM team_profiles WHERE role='projetista'")
          .all<{ username: string }>()
      ).results.filter((profile) =>
        adminAccounts(accountsValue).some(
          (account) => account.username === profile.username,
        ),
      );
      const defaultResponsible =
        designers.find(
          (profile) => profile.username === client.designer_username,
        )?.username || (designers.length === 1 ? designers[0].username : "");
      const responsible=measurement?'engenheira_demo':form.has('responsible')?String(form.get('responsible')):defaultResponsible;
      if(measurement&&!adminAccounts(accountsValue).some(account=>account.username==='engenheira_demo'))return json({error:'Cadastre a conta da engenheira_demo para encaminhar a solicitação.'},400);
      if(!measurement&&responsible&&!designers.some(profile=>profile.username===responsible))return json({error:'Selecione um projetista ativo ou deixe sem responsável.'},400);
      const attachments = form.getAll("attachment");
      if (!attachments.length || attachments.length > 20)
        return json({ error: "Selecione de 1 a 20 anexos." }, 400);
      if (
        attachments.reduce(
          (total, file) => total + (typeof file === "string" ? 0 : file.size),
          0,
        ) >
        20 * 1024 * 1024
      )
        return json({ error: "Os anexos devem somar no máximo 20 MB." }, 413);
      // Validate every file before uploading any object or creating the request.
      const files = [];
      for (const file of attachments) {
        const content = await validatedEngineeringFile(file);
        const fileId = crypto.randomUUID();
        files.push({ ...content, id: fileId, key: `workspace/${module}/${encodeURIComponent(clientId)}/${fileId}` });
      }
      const id = crypto.randomUUID(),
        date = new Date().toISOString();
      const uploaded: string[] = [];
      try {
        for (const file of files) {
          uploaded.push(file.key);
          await bucket.put(file.key, file.body);
        }
        await transaction(db, [
          db
            .prepare(
              `INSERT INTO engineering_projects (id,client_id,title,briefing,responsible,created_at,module,request_kind,due_date) VALUES (?,?,?,?,?,?,?,?,?)`,
            )
            .bind(id, clientId, title, briefing, responsible, date, module, requestKind,dueDate||null),
          ...files.map((file) =>
            db
              .prepare(
                `INSERT INTO workspace_files (id,section,category,stage,project_id,title,purpose,name,content_type,size,object_key,created_at,created_by) VALUES (?,?,?,'Arquivo Pronto',?,?,?,?,?,?,?,?,?)`,
              )
              .bind(
                file.id,
                module,
                measurement?ENGINEERING_CATEGORIES[0]:"Projetos arquitetônicos",
                id,
                file.name,
                "",
                file.name,
                file.type,
                file.size,
                file.key,
                date,
                actor.username,
              ),
          ),
          ...workflowNotifications(
            db,
            clientId,
            id,
            "request:" + id,
            (measurement?"Nova solicitação de engenharia/medição: ":"Nova solicitação de projeto: ") +
              title +
              ". Confira a descrição e os anexos no painel.",
            url.origin,
          ),
        ]);
      } catch (error) {
        await Promise.allSettled(uploaded.map((key) => bucket.delete(key)));
        throw error;
      }
      return json({ id, designerAssigned: Boolean(responsible) }, 201);
    }
    const match = /^projects\/([\w-]+)$/.exec(path);
    if (match && request.method === "PATCH") {
      if (!(await canReadProject(db, actor, match[1], module)))
        return json({ error: "Projeto não encontrado." }, 404);
      const d = await readJson(request);
      const changesPlanning=Object.hasOwn(d,'dueDate')||Object.hasOwn(d,'responsible');
      const changesStatus=Object.hasOwn(d,'status');
      if(changesPlanning&&!isEngineeringAdmin(actor))return json({error:'Somente a administração pode alterar prazo ou responsável.'},403);
      if (
        (changesStatus&&![
          "solicitado",
          "em_andamento",
          "aguardando_informacoes",
          "concluido",
        ].includes(d.status)) ||
        !Number.isInteger(d.version)||(!changesPlanning&&!changesStatus)||Object.keys(d).some(key=>!['version','status','dueDate','responsible'].includes(key))
      )
        return json({ error: "Situação inválida." }, 400);
      if(Object.hasOwn(d,'dueDate')&&d.dueDate!==''&&d.dueDate!==null&&!validDueDate(d.dueDate))return json({error:'Informe uma data prevista válida.'},400);
      if(Object.hasOwn(d,'responsible')){
       if(typeof d.responsible!=='string')return json({error:'Responsável inválido.'},400);
       if(measurement&&d.responsible!=='engenheira_demo')return json({error:'A responsável por Engenharia/Medição é a engenheira_demo.'},400);
       if(d.responsible&&(!adminAccounts(accountsValue).some(account=>account.username===d.responsible)||(!measurement&&!await db.prepare("SELECT username FROM team_profiles WHERE username=? AND role='projetista'").bind(d.responsible).first())))
        return json({error:'Selecione um projetista ativo ou deixe sem responsável.'},400);
      }
      const logId=crypto.randomUUID();
      const guard="id=? AND version=? AND module=? AND client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL) AND (?=1 OR (module='engenharia' AND ?='engenheira_demo') OR (module='projetos' AND (responsible=? OR ?=1)))";
      const guardArgs=[match[1],d.version,module,isEngineeringAdmin(actor)?1:0,actor.username,actor.username,canAccessAllProjects(actor.username)?1:0];
      await transaction(db,[
       db.prepare("INSERT INTO activity_logs(id,username,action,module,description,created_at) SELECT ?,?,'Edição',?,?,? WHERE EXISTS(SELECT 1 FROM engineering_projects WHERE "+guard+")").bind(logId,actor.username,measurement?'Engenharia/Medição':'Projetos',(changesPlanning?'Prazo/responsável atualizados: ':'Situação da solicitação atualizada: ')+match[1],new Date().toISOString(),...guardArgs),
       db.prepare('UPDATE engineering_projects SET status=CASE WHEN ? THEN ? ELSE status END,due_date=CASE WHEN ? THEN ? ELSE due_date END,responsible=CASE WHEN ? THEN ? ELSE responsible END,version=version+1 WHERE '+guard)
        .bind(changesStatus?1:0,d.status??null,Object.hasOwn(d,'dueDate')?1:0,d.dueDate||null,Object.hasOwn(d,'responsible')?1:0,d.responsible??null,...guardArgs)
      ]);
      return await db.prepare('SELECT id FROM activity_logs WHERE id=?').bind(logId).first()?json({ok:true}):json({error:'Solicitação atualizada por outra pessoa. Recarregue.'},409);
    }
    if (
      path === "notifications" &&
      request.method === "GET" &&
      isEngineeringAdmin(actor)
    )
      return json({
        notifications: (
          await db
            .prepare(
              "SELECT id,channel,status,attempts,last_error,created_at,sent_at FROM notification_outbox ORDER BY created_at DESC LIMIT 100",
            )
            .all()
        ).results,
      });
    if (
      path === "notifications/retry" &&
      request.method === "POST" &&
      isEngineeringAdmin(actor)
    ) {
      await db
        .prepare(
          "UPDATE notification_outbox SET status='pendente',attempts=0,next_attempt=0 WHERE status='falhou'",
        )
        .run();
      return json(await processNotificationQueue(db, env));
    }
    return json({ error: "Operação não permitida." }, 403);
  } catch (error) {
    if (error instanceof FileInputError)
      return json({ error: error.message }, 400);
    if (error instanceof Error && error.message === "large")
      return json({ error: "Os anexos devem somar no máximo 20 MB." }, 413);
    return json({ error: "Não foi possível salvar. Confira os dados." }, 400);
  }
}
