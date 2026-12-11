import {validatedEngineeringFile} from "./engineering-file";
import {readClientProperty,saveClientProperty} from './client-property';
import {readJson} from './db-utils';
import {CLIENT_DOCUMENT_FOLDERS,ENGINEERING_CATEGORIES,isClientDocumentFolder,clientDocumentKey} from './workspace-config';
import { clientNameInput } from './security-input';
import {
  boundedBody,
  validatedFile,
  FileInputError,
} from "./workspace-file-input";
import { canReadProject, isDesigner } from "./engineering-api";
import { workflowNotifications } from "./notification-service";
import { transaction } from "./db-utils";
import type { Database, Statement } from "./reservations-api";
import type { TeamSection } from "./team-access";
import {
  CLIENT_AREAS,
  DOCUMENT_CATEGORIES,
  FILE_STAGES,
  PROJECT_CATEGORIES,
  canManageClientRecords,
  canAccessEngineering,
} from "./workspace-config";
export interface FileBucket {
  put(key: string, value: ArrayBuffer, options?: unknown): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
  delete(key: string): Promise<unknown>;
}
type WorkspaceDB = Database & {
  batch(statements: Statement[]): Promise<unknown>;
};
type Actor = { username: string; sections: TeamSection[] };
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const maxSize = 20 * 1024 * 1024;
const clean = (v: unknown, max = 160) =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.trim().length <= max &&
  !/[\u0000-\u001f<>]/.test(v)
    ? v.trim()
    : null;
function scope(actor: Actor, section: string) {
  return (
    actor.sections.includes(section as TeamSection) &&
    (section !== 'engenharia' || canAccessEngineering(actor.username)) &&
    (section !== "clientes" || canManageClientRecords(actor.username))
  );
}
function validCategory(section: string, category: string) {
  return (
    section === "documentos"
      ? DOCUMENT_CATEGORIES
      : section === "projetos"
        ? PROJECT_CATEGORIES
        : section === "engenharia"
          ? ENGINEERING_CATEGORIES
          : section === "clientes"
          ? [...CLIENT_AREAS,...CLIENT_DOCUMENT_FOLDERS.map(f=>f.id)]
          : []
  ).includes(category);
}
function projectOrWorkflowNotifications(
  db: Database,
  section: string,
  clientId: string,
  projectId: string | null,
  eventKey: string,
  notice: string,
  origin: string,
  guard = "1=1",
  args: (string | number | null)[] = [],
) {
  return workflowNotifications(
    db,
    clientId,
    projectId,
    eventKey,
    notice,
    origin,
    guard,
    args,
  );
}
export async function handleWorkspaceApi(
  request: Request,
  db: WorkspaceDB | undefined,
  bucket: FileBucket | undefined,
  actor: Actor | null,
) {
  if (!actor) return json({ error: "Entre com uma conta da equipe." }, 401);
  if (!db) return json({ error: "Armazenamento indisponível." }, 503);
  const url = new URL(request.url);
  const path = url.pathname.replace("/api/workspace/", "");
  const mutation = request.method !== "GET";
  if (
    mutation &&
    (request.headers.get("origin") !== url.origin ||
      request.headers.get("x-mega-intent") !== "workspace" ||
      (request.headers.get("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin"))
  )
    return json({ error: "Origem inválida." }, 403);
  try {
    const moveMatch=/^files\/([\w-]+)\/category$/.exec(path);
    if(moveMatch){
      if(request.method!=='PATCH')return json({error:'Método não permitido.'},405);
      if(!scope(actor,'clientes'))return json({error:'Acesso não autorizado.'},403);
      if(!bucket)return json({error:'Arquivos indisponíveis.'},503);
      const input=await readJson(request);
      if(!isClientDocumentFolder(input.category)||typeof input.revision!=='string')return json({error:'Categoria inválida.'},400);
      const file=await db.prepare("SELECT id,client_id,category,object_key,size,created_at,updated_at FROM workspace_files WHERE id=? AND section='clientes' AND deleted_at IS NULL AND client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL)").bind(moveMatch[1]).first<{id:string;client_id:string;category:string;object_key:string;size:number;created_at:string;updated_at:string|null}>();
      if(!file||(!isClientDocumentFolder(file.category)&&file.category!==CLIENT_AREAS[0]))return json({error:'Documento não encontrado.'},404);
      if(input.revision!==(file.updated_at??file.created_at))return json({error:'O documento foi alterado. Atualize a lista.'},409);
      if(file.category===input.category)return json({ok:true});
      const object=await bucket.get(file.object_key);if(!object)return json({error:'Arquivo não encontrado.'},404);
      const body=await new Response(object.body).arrayBuffer();
      if(body.byteLength!==file.size||body.byteLength>maxSize)return json({error:'O arquivo não pôde ser conferido.'},409);
      const key=clientDocumentKey(file.client_id,input.category,crypto.randomUUID());
      await bucket.put(key,body);
      const now=new Date(Math.max(Date.now(),Date.parse(input.revision)+1)).toISOString();
      const guard="id=? AND deleted_at IS NULL AND COALESCE(updated_at,created_at)=? AND client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL)";
      await transaction(db,[
       db.prepare("INSERT INTO activity_logs(id,username,action,module,description,created_at) SELECT ?,?,'Edição','Documentos',?,? WHERE EXISTS(SELECT 1 FROM workspace_files WHERE "+guard+")").bind(crypto.randomUUID(),actor.username,'Categoria do documento alterada: '+file.id,now,file.id,input.revision),
       db.prepare('UPDATE workspace_files SET category=?,object_key=?,updated_at=?,updated_by=? WHERE '+guard).bind(input.category,key,now,actor.username,file.id,input.revision)
      ]);
      if(!await db.prepare('SELECT id FROM workspace_files WHERE id=? AND object_key=?').bind(file.id,key).first()){
       await bucket.delete(key).catch(()=>{});return json({error:'O documento foi alterado. Atualize a lista.'},409);
      }
      await bucket.delete(file.object_key).catch(()=>{});
      return json({ok:true});
    }
    const fileMatch = /^files\/([\w-]+)$/.exec(path);
    if (fileMatch) {
      const row = await db
        .prepare(
          "SELECT * FROM workspace_files WHERE id = ? AND deleted_at IS NULL AND (client_id IS NULL OR client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL))",
        )
        .bind(fileMatch[1])
        .first<{
          section: string;
          category: string;
          name: string;
          object_key: string;
          content_type: string;
          title: string;
          purpose: string;
          created_at: string;
          updated_at: string | null;
          project_id: string | null;
          client_id: string | null;
        }>();
      if (!row) return json({ error: "Arquivo não encontrado." }, 404);
      if (row.project_id && !(await canReadProject(db, actor, row.project_id, row.section)))
        return json({ error: "Acesso não autorizado." }, 403);
      if (
        (await isDesigner(db, actor)) &&
        row.section !== 'documentos' &&
        !(row.section==='clientes'&&scope(actor,'clientes')) &&
        (!row.project_id || request.method !== "GET")
      )
        return json(
          { error: "Acesso apenas à leitura dos projetos atribuídos." },
          403,
        );
      if (!scope(actor, row.section))
        return json({ error: "Acesso não autorizado." }, 403);
      const activeFile =
        "id = ? AND deleted_at IS NULL AND (client_id IS NULL OR client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL))";
      if (request.method === "DELETE") {
        const deleted = await db
          .prepare(
            "UPDATE workspace_files SET deleted_at = ?, deleted_by = ? WHERE " +
              activeFile +
              " RETURNING id",
          )
          .bind(new Date().toISOString(), actor.username, fileMatch[1])
          .first();
        return deleted
          ? json({ ok: true })
          : json({ error: "Arquivo não encontrado." }, 404);
      }
      if (request.method === "PATCH") {
        const multipart = /^multipart\/form-data(?:\s*;|$)/i.test(
          request.headers.get("content-type") ?? "",
        );
        let titleRaw: unknown,
          purposeRaw: unknown,
          revision: unknown,
          replacement: FormDataEntryValue | null = null;
        if (multipart) {
          const bytes = await boundedBody(request, maxSize + 65536);
          const form = await new Request(request.url, {
            method: "POST",
            headers: {
              "content-type": request.headers.get("content-type") ?? "",
            },
            body: bytes,
          }).formData();
          titleRaw = form.get("title");
          purposeRaw = form.has("purpose") ? form.get("purpose") : undefined;
          revision = form.get("revision");
          replacement = form.get("file");
        } else {
          const data = JSON.parse(
            new TextDecoder().decode(await boundedBody(request, 8192)),
          );
          titleRaw = data.title;
          purposeRaw = data.purpose;
          revision = data.revision;
        }
        const title = clean(titleRaw);
        const purpose =
          purposeRaw === undefined
            ? row.purpose
            : purposeRaw === ""
              ? ""
              : clean(purposeRaw, 500);
        if (!title || purpose === null || typeof revision !== "string")
          return json(
            {
              error:
                "Informe um nome válido e uma finalidade de até 500 caracteres.",
            },
            400,
          );
        if (revision !== (row.updated_at ?? row.created_at))
          return json(
            {
              error:
                "Este documento foi alterado por outra pessoa. Atualize a lista e tente novamente.",
            },
            409,
          );
        const now = new Date(
          Math.max(
            Date.now(),
            Date.parse(row.updated_at ?? row.created_at) + 1,
          ),
        ).toISOString();
        if (
          replacement &&
          typeof replacement !== "string" &&
          replacement.name
        ) {
          if (!bucket) return json({ error: "Arquivos indisponíveis." }, 503);
          const content = await (row.section==="engenharia"?validatedEngineeringFile(replacement):validatedFile(replacement));
          const key = row.section==="clientes"&&row.client_id&&isClientDocumentFolder(row.category)?clientDocumentKey(row.client_id,row.category,crypto.randomUUID()):"workspace/"+crypto.randomUUID();
          await bucket.put(key, content.body);
          let updated: unknown;
          try {
            const project = row.project_id
              ? await db
                  .prepare(
                    "SELECT client_id FROM engineering_projects WHERE id=?",
                  )
                  .bind(row.project_id)
                  .first<{ client_id: string }>()
              : null;
            const client = project?.client_id || row.client_id;
            await transaction(db, [
              db
                .prepare(
                  "UPDATE workspace_files SET title=?, purpose=?, name=?, content_type=?, size=?, object_key=?, updated_at=?, updated_by=? WHERE " +
                    activeFile +
                    " AND COALESCE(updated_at,created_at)=?",
                )
                .bind(
                  title,
                  purpose,
                  content.name,
                  content.type,
                  content.size,
                  key,
                  now,
                  actor.username,
                  fileMatch[1],
                  revision,
                ),
              ...(actor.sections.includes("reservas") && client
                ? projectOrWorkflowNotifications(
                    db,
                    row.section,
                    client,
                    row.project_id,
                    "replacement:" + crypto.randomUUID(),
                    "Documento substituído: " + title,
                    url.origin,
                    "EXISTS(SELECT 1 FROM workspace_files WHERE id=? AND object_key=?)",
                    [fileMatch[1], key],
                  )
                : []),
            ]);
            updated = await db
              .prepare(
                "SELECT id FROM workspace_files WHERE id=? AND object_key=?",
              )
              .bind(fileMatch[1], key)
              .first();
          } catch (e) {
            await bucket.delete(key);
            throw e;
          }
          if (!updated) {
            await bucket.delete(key);
            return json(
              {
                error:
                  "O documento foi alterado ou excluído. Atualize a lista.",
              },
              409,
            );
          }
          await bucket.delete(row.object_key).catch(() => {});
        } else {
          const updated = await db
            .prepare(
              "UPDATE workspace_files SET title=?,purpose=?,updated_at=?,updated_by=? WHERE " +
                activeFile +
                " AND COALESCE(updated_at,created_at)=? RETURNING id",
            )
            .bind(title, purpose, now, actor.username, fileMatch[1], revision)
            .first();
          if (!updated)
            return json(
              {
                error:
                  "O documento foi alterado ou excluído. Atualize a lista.",
              },
              409,
            );
        }
        return json({ ok: true });
      }
      if (request.method !== "GET")
        return json({ error: "Método não permitido." }, 405);
      if (!bucket) return json({ error: "Arquivos indisponíveis." }, 503);
      const obj = await bucket.get(row.object_key);
      if (!obj) return json({ error: "Arquivo não encontrado." }, 404);
      const inline =
        url.searchParams.get("download") !== "1" &&
        /^(application\/pdf|image\/(png|jpeg|webp)|text\/plain)$/.test(
          row.content_type,
        );
      return new Response(obj.body, {
        headers: {
          "Content-Type": row.content_type,
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="arquivo"; filename*=UTF-8''${encodeURIComponent(row.name)}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    if (
      (await isDesigner(db, actor)) &&
      !scope(actor,'clientes') &&
      (path !== "files" || (request.method !== "GET" && !(request.method === 'POST' && scope(actor,'documentos'))))
    )
      return json({ error: "Acesso somente aos projetos atribuídos." }, 403);
    if (path === "files") {
      if (request.method === "GET") {
        const section = url.searchParams.get("section") ?? "";
        if (!scope(actor, section))
          return json({ error: "Acesso não autorizado." }, 403);
        const projectId = url.searchParams.get("projectId") ?? "";
        if (projectId && !(await canReadProject(db, actor, projectId, section)))
          return json({ error: "Projeto não encontrado." }, 404);
        if ((await isDesigner(db, actor)) && section !== 'documentos' && !(section==='clientes'&&scope(actor,'clientes')) && !projectId)
          return json({ files: [] });
        const rows = await db
          .prepare(
            `SELECT id, section, category, stage, client_id, title, purpose, name, content_type, size, created_at, created_by, updated_at, updated_by FROM workspace_files WHERE deleted_at IS NULL AND section = ? AND COALESCE(project_id, ?) = ? AND (COALESCE(client_id, ?) = ? OR (section IN ('projetos','engenharia') AND ?='')) AND (client_id IS NULL OR client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL)) ORDER BY created_at DESC LIMIT 500`,
          )
          .bind(
            section,
            "",
            projectId,
            "",
            url.searchParams.get("clientId") ?? "",
            url.searchParams.get("clientId") ?? "",
          )
          .all();
        return json({ files: rows.results });
      }
      if (request.method === "POST") {
        if (!bucket) return json({ error: "Arquivos indisponíveis." }, 503);
        const bytes = await boundedBody(request, maxSize + 65536);
        const form = await new Request(request.url, {
          method: "POST",
          headers: {
            "content-type": request.headers.get("content-type") ?? "",
          },
          body: bytes,
        }).formData();
        const section = String(form.get("section") ?? "");
        if ((await isDesigner(db, actor)) && section !== 'documentos' && !(section==='clientes'&&scope(actor,'clientes')))
          return json({ error: "Acesso somente à leitura dos projetos atribuídos." }, 403);
        if (!scope(actor, section))
          return json({ error: "Acesso não autorizado." }, 403);
        const category = String(form.get("category") ?? ""),
          stage = String(form.get("stage") ?? ""),
          clientId = String(form.get("clientId") ?? "");
        if (
          !validCategory(section, category) ||
          !FILE_STAGES.includes(stage as (typeof FILE_STAGES)[number])
        )
          return json({ error: "Categoria inválida." }, 400);
        if (
          (section === "clientes" || (["projetos","engenharia"].includes(section) && clientId)) &&
          !(await db
            .prepare(
              "SELECT id FROM workspace_clients WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(clientId)
            .first())
        )
          return json({ error: "Cliente não encontrado." }, 404);
        if (!["clientes", "projetos", "engenharia"].includes(section) && clientId)
          return json({ error: "Destino inválido." }, 400);
        const projectId = String(form.get("projectId") ?? "");
        if (
          projectId &&
          (!["projetos","engenharia"].includes(section) ||
            !(await canReadProject(db, actor, projectId, section)))
        )
          return json({ error: "Projeto inválido." }, 403);
        const project = projectId
          ? await db
              .prepare("SELECT client_id FROM engineering_projects WHERE id=?")
              .bind(projectId)
              .first<{ client_id: string }>()
          : null;
        const { name, type, body, size } = await (section==="engenharia"?validatedEngineeringFile(form.get("file")):validatedFile(form.get("file")));
        const purposeRaw = form.get("purpose");
        const purpose = purposeRaw ? clean(purposeRaw, 500) : "";
        if (purpose === null)
          return json(
            { error: "Informe uma finalidade com até 500 caracteres." },
            400,
          );
        const title = clean(form.get("title") || name);
        if (!title)
          return json({ error: "Informe um nome de até 160 caracteres." }, 400);
        const id = crypto.randomUUID(),
          key = section==="clientes"&&isClientDocumentFolder(category)?clientDocumentKey(clientId,category,id):`workspace/${id}`;
        await bucket.put(key, body);
        try {
          await transaction(db, [
            db
              .prepare(
                "INSERT INTO workspace_files (id,section,category,stage,client_id,project_id,title,purpose,name,content_type,size,object_key,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              )
              .bind(
                id,
                section,
                category,
                stage,
                clientId || null,
                projectId || null,
                title,
                purpose,
                name,
                type,
                size,
                key,
                new Date().toISOString(),
                actor.username,
              ),
            ...(actor.sections.includes("reservas") &&
            (project?.client_id || clientId)
              ? projectOrWorkflowNotifications(
                  db,
                  section,
                  project?.client_id || clientId,
                  projectId || null,
                  "file:" + id,
                  "Novo documento adicionado: " + title,
                  url.origin,
                )
              : []),
          ]);
        } catch (e) {
          await bucket.delete(key);
          throw e;
        }
        return json({ id }, 201);
      }
      return json({ error: "Método não permitido." }, 405);
    }
    if (!scope(actor, "clientes"))
      return json({ error: "Acesso não autorizado." }, 403);
    const propertyMatch=/^clients\/([\w-]+)\/details$/.exec(path);
    if(propertyMatch){
      if(request.method==='GET'){
        const client=await readClientProperty(db,propertyMatch[1]);
        return client?json({client}):json({error:'Cliente não encontrado.'},404);
      }
      if(request.method==='PATCH')return await saveClientProperty(request,db,propertyMatch[1],actor.username);
      return json({error:'Método não permitido.'},405);
    }
    const clientMatch = /^clients\/([\w-]+)$/.exec(path);
    if (clientMatch && request.method === "PATCH") {
      const data = JSON.parse(
        new TextDecoder().decode(await boundedBody(request, 8192)),
      );
      if (Object.prototype.hasOwnProperty.call(data, 'name')) {
        const name=clientNameInput(data.name);
        if(!name||typeof data.expectedName!=='string'||data.expectedName.length>160||Object.keys(data).some(k=>!['name','expectedName'].includes(k)))return json({error:'Informe o nome e atualize o cadastro antes de editar.'},400);
        const auditId=crypto.randomUUID();
        // The name is a bound value, never executable SQL. The old value is a concurrency guard.
        await transaction(db,[
          db.prepare("INSERT INTO activity_logs (id,username,action,module,description,created_at) SELECT ?,?,'Edição','Clientes',?,? WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND name=? AND deleted_at IS NULL)").bind(auditId,actor.username,'Nome do cliente corrigido: '+clientMatch[1],new Date().toISOString(),clientMatch[1],data.expectedName),
          db.prepare('UPDATE workspace_clients SET name=? WHERE id=? AND name=? AND deleted_at IS NULL').bind(name,clientMatch[1],data.expectedName),
        ]);
        if(!await db.prepare('SELECT id FROM activity_logs WHERE id=?').bind(auditId).first())return json({error:'Cliente alterado ou excluído. Atualize a página.'},409);
        return json({ok:true,id:clientMatch[1],name});
      }
      const email = typeof data.email === "string" ? data.email.trim() : "";
      const phone =
        typeof data.phone === "string" ? data.phone.replace(/\D/g, "") : "";
      if (
        email.length > 254 ||
        (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
        (phone && !/^\d{10,15}$/.test(phone))
      )
        return json(
          { error: "Confira e-mail e WhatsApp com código do país e DDD." },
          400,
        );
      const row = await db
        .prepare(
          "UPDATE workspace_clients SET email=?,phone=? WHERE id=? AND deleted_at IS NULL RETURNING id",
        )
        .bind(email, phone, clientMatch[1])
        .first();
      return row
        ? json({ ok: true })
        : json({ error: "Cliente não encontrado." }, 404);
    }
    if (clientMatch && request.method === "DELETE") {
      const deleted = await db
        .prepare(
          "UPDATE workspace_clients SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL RETURNING id",
        )
        .bind(new Date().toISOString(), actor.username, clientMatch[1])
        .first();
      return deleted
        ? json({ ok: true })
        : json({ error: "Cliente não encontrado." }, 404);
    }
    if (request.method === "GET") {
      if (path === "clients")
        return json({
          clients: (
            await db
              .prepare(
                "SELECT id,name,email,phone,created_at FROM workspace_clients WHERE deleted_at IS NULL ORDER BY name LIMIT 1000",
              )
              .all()
          ).results,
        });
      const clientId = url.searchParams.get("clientId") ?? "";
      if (
        ["installments", "requirements"].includes(path) &&
        !(await db
          .prepare(
            "SELECT id FROM workspace_clients WHERE id = ? AND deleted_at IS NULL",
          )
          .bind(clientId)
          .first())
      )
        return json({ error: "Cliente não encontrado." }, 404);
      if (path === "installments")
        return json({
          installments: (
            await db
              .prepare(
                "SELECT * FROM workspace_installments WHERE client_id = ? ORDER BY due_date, created_at",
              )
              .bind(clientId)
              .all()
          ).results,
        });
      if (path === "requirements")
        return json({
          requirements: (
            await db
              .prepare(
                "SELECT * FROM workspace_requirements WHERE client_id = ? ORDER BY created_at",
              )
              .bind(clientId)
              .all()
          ).results,
        });
      return json({ error: "Não encontrado." }, 404);
    }
    if (!["POST", "PATCH"].includes(request.method))
      return json({ error: "Método não permitido." }, 405);
    const data = JSON.parse(
      new TextDecoder().decode(await boundedBody(request, 8192)),
    );
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    if (path === "clients" && request.method === "POST") {
      const name = clean(data.name);
      if (!name)
        return json(
          { error: "Informe o nome do cliente (até 160 caracteres)." },
          400,
        );
      await db
        .prepare(
          "INSERT INTO workspace_clients (id,name,created_at,created_by) VALUES (?,?,?,?)",
        )
        .bind(id, name, now, actor.username)
        .run();
      return json({ id }, 201);
    }
    if (
      (path === "requirements" && request.method === "POST") ||
      (path === "installments" && request.method === "POST")
    ) {
      if (
        typeof data.clientId !== "string" ||
        !(await db
          .prepare(
            "SELECT id FROM workspace_clients WHERE id = ? AND deleted_at IS NULL",
          )
          .bind(data.clientId)
          .first())
      )
        return json({ error: "Cliente não encontrado." }, 404);
      if (path === "requirements") {
        const title = clean(data.title);
        if (!title)
          return json({ error: "Informe o documento solicitado." }, 400);
        await db
          .prepare(
            "INSERT INTO workspace_requirements (id,client_id,title,received,created_at) VALUES (?,?,?,0,?)",
          )
          .bind(id, data.clientId, title, now)
          .run();
      } else {
        const description = clean(data.description);
        const date = typeof data.dueDate === "string" ? data.dueDate : "";
        if (
          !description ||
          !Number.isSafeInteger(data.amountCents) ||
          data.amountCents <= 0 ||
          data.amountCents > 1000000000 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date
        )
          return json(
            { error: "Informe descrição, valor positivo e vencimento válido." },
            400,
          );
        await db
          .prepare(
            "INSERT INTO workspace_installments (id,client_id,description,amount_cents,due_date,created_at) VALUES (?,?,?,?,?,?)",
          )
          .bind(id, data.clientId, description, data.amountCents, date, now)
          .run();
      }
      return json({ id }, 201);
    }
    if (typeof data.id !== "string")
      return json({ error: "Registro inválido." }, 400);
    if (
      path === "requirements" &&
      request.method === "PATCH" &&
      typeof data.received === "boolean"
    ) {
      const found = await db
        .prepare(
          "UPDATE workspace_requirements SET received = ?, updated_by = ? WHERE id = ? AND client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL) RETURNING id",
        )
        .bind(data.received ? 1 : 0, actor.username, data.id)
        .first();
      return found
        ? json({ ok: true })
        : json({ error: "Registro não encontrado." }, 404);
    }
    if (
      path === "installments" &&
      request.method === "PATCH" &&
      typeof data.paid === "boolean"
    ) {
      const row = await db
        .prepare(
          "SELECT paid_at FROM workspace_installments WHERE id = ? AND client_id IN (SELECT id FROM workspace_clients WHERE deleted_at IS NULL)",
        )
        .bind(data.id)
        .first<{ paid_at: string | null }>();
      if (!row) return json({ error: "Parcela não encontrada." }, 404);
      if (Boolean(row.paid_at) === data.paid) return json({ ok: true });
      await db.batch([
        db
          .prepare(
            "INSERT INTO workspace_payment_events (id,installment_id,action,actor,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM workspace_installments WHERE id = ? AND paid_at IS ?)",
          )
          .bind(
            id,
            data.id,
            data.paid ? "baixa" : "estorno",
            actor.username,
            now,
            data.id,
            row.paid_at,
          ),
        db
          .prepare(
            "UPDATE workspace_installments SET paid_at = ?, paid_by = ? WHERE id = ? AND paid_at IS ?",
          )
          .bind(
            data.paid ? now : null,
            data.paid ? actor.username : null,
            data.id,
            row.paid_at,
          ),
      ]);
      return json({ ok: true });
    }
    return json({ error: "Não encontrado." }, 404);
  } catch (e) {
    if (e instanceof FileInputError) return json({ error: e.message }, 400);
    if (e instanceof Error && e.message === "large")
      return json(
        { error: "Arquivo ou solicitação excede o tamanho permitido." },
        413,
      );
    if (e instanceof SyntaxError || e instanceof TypeError)
      return json({ error: "Dados inválidos." }, 400);
    return json({ error: "Não foi possível concluir. Tente novamente." }, 500);
  }
}
