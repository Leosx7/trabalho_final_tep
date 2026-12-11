import { readJson } from './db-utils';
import { validatedEngineeringFile, engineeringFileError } from './engineering-file';
import type { Database } from './reservations-api';
import type { FileBucket } from './workspace-api';
import { boundedBody, FileInputError } from './workspace-file-input';

export type ActionResponse = {
  id: string;
  name: string;
  status: 'em_analise' | 'aceito' | 'corrigir';
  review_note: string;
  submitted_at: string;
};

const uploadLimit = 10 * 1024 * 1024 + 32 * 1024;
const idPattern = /^[a-zA-Z0-9-]{1,80}$/;
const fileKey = (id: string) => 'process-action-responses/' + id;
const privateHeaders = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders });
const stale = () => json({error:'A pendência ou a resposta mudou. Atualize o acompanhamento e tente novamente.'},409);

export function readActionResponse(db: Database, clientId: string, version: number) {
  return db.prepare(`SELECT id,name,status,review_note,submitted_at
    FROM process_action_responses WHERE client_id=? AND action_version=?`)
    .bind(clientId, version).first<ActionResponse>();
}

export async function submitActionResponse(request: Request, db: Database, bucket: FileBucket | undefined, clientId: string, now: number) {
  if (!bucket) return json({error:'O envio de arquivos está temporariamente indisponível.'},503);
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*;/i.test(contentType))
    return json({error:'Selecione um arquivo para enviar.'},400);

  let bytes;
  try {
    bytes = await boundedBody(request, uploadLimit);
  } catch {
    return json({error:engineeringFileError},413);
  }

  const form = await new Response(bytes, {headers:{'Content-Type':contentType}}).formData()
    .catch(() => null);
  const rawVersion = form?.get('version');
  const replacedId = form?.get('replaceId');
  if (!form || typeof rawVersion !== 'string' || !/^\d{1,15}$/.test(rawVersion) ||
      (replacedId !== null && (typeof replacedId !== 'string' || !idPattern.test(replacedId))))
    return json({error:'Atualize o acompanhamento antes de enviar o arquivo.'},400);
  const version = Number(rawVersion);
  const action = await db.prepare(`SELECT id FROM workspace_clients WHERE id=? AND deleted_at IS NULL
    AND process_client_action_version=? AND process_client_action_attachment=1 AND process_client_action<>''`)
    .bind(clientId, version).first();
  if (!action) return stale();
  const previous = await readActionResponse(db, clientId, version);
  if (previous ? previous.status !== 'corrigir' || previous.id !== replacedId : replacedId !== null)
    return stale();

  let file;
  try {
    file = await validatedEngineeringFile(form.get('file'));
  } catch (error) {
    if (error instanceof FileInputError) return json({error:error.message},400);
    throw error;
  }

  const id = crypto.randomUUID();
  const submittedAt = new Date(now).toISOString();
  await bucket.put(fileKey(id), file.body);
  let saved;
  try {
    saved = await db.prepare(`INSERT INTO process_action_responses
      (id,client_id,action_version,name,content_type,status,submitted_at)
      SELECT ?,?,?,?,?,'em_analise',?
      WHERE EXISTS(SELECT 1 FROM workspace_clients WHERE id=? AND deleted_at IS NULL
        AND process_client_action_version=? AND process_client_action_attachment=1 AND process_client_action<>'')
      AND NOT EXISTS(SELECT 1 FROM process_accounts WHERE client_id=? AND disabled=1)
      ON CONFLICT(client_id,action_version) DO UPDATE SET
        id=excluded.id,name=excluded.name,content_type=excluded.content_type,status='em_analise',
        submitted_at=excluded.submitted_at,review_note='',reviewed_at=NULL,reviewed_by=NULL
      WHERE process_action_responses.status='corrigir' AND process_action_responses.id=?
      RETURNING id`)
      .bind(id,clientId,version,file.name,file.type,submittedAt,clientId,version,clientId,replacedId)
      .first();
  } catch (error) {
    // Preserve the object if the write committed before its response was lost.
    const persisted = await db.prepare('SELECT id FROM process_action_responses WHERE id=?')
      .bind(id).first().catch(() => undefined);
    if (persisted === null) await bucket.delete(fileKey(id)).catch(() => {});
    if (!persisted) throw error;
    saved = persisted;
  }
  if (!saved) {
    await bucket.delete(fileKey(id)).catch(() => {});
    return stale();
  }
  if (previous) await bucket.delete(fileKey(previous.id)).catch(() => {});

  const response: ActionResponse = {id,name:file.name,status:'em_analise',review_note:'',submitted_at:submittedAt};
  return json(response,201);
}

export async function reviewActionResponse(request: Request, db: Database, clientId: string, id: string, actor: string, now: number) {
  const input = await readJson(request);
  if (input.status !== 'aceito' && input.status !== 'corrigir')
    return json({error:'Escolha o resultado da análise.'},400);
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (input.status === 'corrigir' &&
      (!note || note.length > 500 || /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)))
    return json({error:'Explique o que o cliente deve corrigir em até 500 caracteres.'},400);

  const response = await db.prepare(`UPDATE process_action_responses
    SET status=?,review_note=?,reviewed_at=?,reviewed_by=?
    WHERE id=? AND client_id=? AND status='em_analise'
    AND EXISTS(SELECT 1 FROM workspace_clients c WHERE c.id=process_action_responses.client_id
      AND c.deleted_at IS NULL AND c.process_client_action_attachment=1
      AND c.process_client_action_version=process_action_responses.action_version)
    RETURNING id,name,status,review_note,submitted_at`)
    .bind(input.status,input.status==='corrigir'?note:'',new Date(now).toISOString(),actor,id,clientId)
    .first<ActionResponse>();
  return response ? json(response) : stale();
}

export async function downloadActionResponse(db: Database, bucket: FileBucket | undefined, clientId: string, id: string) {
  if (!bucket) return json({error:'Os arquivos estão temporariamente indisponíveis.'},503);
  const row = await db.prepare(`SELECT r.name,r.content_type FROM process_action_responses r
    JOIN workspace_clients c ON c.id=r.client_id
    WHERE r.id=? AND r.client_id=? AND c.deleted_at IS NULL`)
    .bind(id,clientId).first<{name:string;content_type:string}>();
  if (!row) return json({error:'Arquivo não encontrado.'},404);
  const object = await bucket.get(fileKey(id));
  if (!object) return json({error:'Arquivo não encontrado.'},404);
  const name = encodeURIComponent(row.name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16));
  return new Response(object.body,{
    headers:{
      ...privateHeaders,
      'Content-Type':row.content_type,
      'Content-Disposition':`attachment; filename="arquivo"; filename*=UTF-8''${name}`,
      'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; sandbox",
    },
  });
}
