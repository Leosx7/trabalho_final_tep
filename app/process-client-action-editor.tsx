'use client';

import { useState, type FormEvent } from 'react';
import type { ActionResponse } from '@/lib/process-action-response';
import { ACTION_RESPONSE_STATUS, processRequest } from './process-shared';

type Props = {
  clientId: string;
  message: string;
  attachment: boolean;
  version: number;
  response: ActionResponse | null;
  onSaved: () => Promise<unknown>;
};

export default function ProcessClientActionEditor({ clientId, message, attachment, version, response, onSaved }: Props) {
  const [saving, setSaving] = useState(false);
  const [decision, setDecision] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const responsePath = 'clients/' + clientId + '/action-response/' + response?.id;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = String(data.get('message') ?? '').trim();
    setSaving(true);
    setNotice('');
    setError('');
    try {
      await processRequest('clients/' + clientId + '/client-action', {
        message: text, attachment: data.has('attachment'), version,
      }, 'PATCH');
      await onSaved();
      setNotice(text ? 'Orientação publicada para o cliente.' : 'Orientação removida.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setNotice('');
    setError('');
    try {
      await processRequest(responsePath, { status: decision, note: data.get('note') }, 'PATCH');
      await onSaved();
      setDecision('');
      setNotice('Resultado da análise publicado para o cliente.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="process-publish">
      <h3>O que o cliente precisa fazer</h3>
      <p>Esta orientação aparece no topo do portal do cliente. Para removê-la, limpe o campo e salve.</p>
      <form key={version} onSubmit={save}>
        <label>
          Orientação para o cliente
          <textarea
            name="message"
            rows={3}
            maxLength={500}
            defaultValue={message}
            placeholder="Ex.: Envie um comprovante de residência atualizado."
            disabled={saving}
          />
        </label>
        <label className="process-request-attachment">
          <input name="attachment" type="checkbox" defaultChecked={attachment} disabled={saving} />
          Solicitar anexo pelo portal
        </label>
        <button className="btn workspace-primary" disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar orientação'}
        </button>
      </form>
      {response && (
        <div className="process-response-review" key={response.id}>
          <h4>Resposta do cliente</h4>
          <div className="process-response-status">
            <strong>{ACTION_RESPONSE_STATUS[response.status]}</strong>
            <a href={'/api/process-admin/' + responsePath} download>Baixar {response.name}</a>
            {response.review_note && <p>{response.review_note}</p>}
          </div>
          {response.status === 'em_analise' && (
            <form onSubmit={review}>
              <label>
                Resultado da análise
                <select value={decision} onChange={e => setDecision(e.target.value)} required disabled={saving}>
                  <option value="">Selecione</option>
                  <option value="aceito">Aceitar arquivo</option>
                  <option value="corrigir">Pedir correção</option>
                </select>
              </label>
              {decision === 'corrigir' && (
                <label>
                  O que o cliente deve corrigir
                  <textarea name="note" rows={3} maxLength={500} required disabled={saving} />
                </label>
              )}
              <button className="btn workspace-primary" disabled={saving || !decision}>Publicar análise</button>
            </form>
          )}
        </div>
      )}
      {notice && <div className="workspace-success" role="status">{notice}</div>}
      {error && <div className="workspace-error" role="alert">{error}</div>}
    </section>
  );
}
