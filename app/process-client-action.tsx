'use client';

import FilePicker from './file-picker';
import { useState, type FormEvent } from 'react';
import { engineeringFileAccept } from '@/lib/engineering-file';
import { ACTION_RESPONSE_STATUS, processRequest, type ProcessDetail } from './process-shared';

type Props = Pick<ProcessDetail, 'clientAction' | 'clientActionAttachment' | 'clientActionVersion' | 'actionResponse'> & {
  onSubmitted: () => Promise<unknown>;
};

export default function ProcessClientAction({
  clientAction, clientActionAttachment, clientActionVersion, actionResponse, onSubmitted,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSubmit = clientActionAttachment && (!actionResponse || actionResponse.status === 'corrigir');
  const needsAction = clientAction && (!actionResponse || actionResponse.status === 'corrigir');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.set('version', String(clientActionVersion));
    if (actionResponse) data.set('replaceId', actionResponse.id);
    setBusy(true);
    setError('');
    try {
      await processRequest('action-response', data, 'POST', true);
      await onSubmitted();
    } catch (error) {
      setError(error instanceof TypeError
        ? 'A conexão falhou. Atualize o acompanhamento para conferir o envio.'
        : (error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={needsAction ? 'process-summary-action requires-action' : 'process-summary-action'}>
      <h3>{actionResponse && !needsAction ? 'Pendência respondida' : 'O que você precisa fazer'}</h3>
      <p>{clientAction || 'Nenhuma ação solicitada pela Mega no momento.'}</p>
      {actionResponse && (
        <div className="process-response-status" role="status">
          <strong>{ACTION_RESPONSE_STATUS[actionResponse.status]}</strong>
          <a href={'/api/process-client/action-response/' + actionResponse.id} download>
            Baixar {actionResponse.name}
          </a>
          {actionResponse.review_note && <p>{actionResponse.review_note}</p>}
        </div>
      )}
      {canSubmit && (
        <form className="process-response-form" onSubmit={submit}>
          <FilePicker
            key={actionResponse?.id ?? 'primeiro-envio'}
            label={actionResponse ? 'Arquivo corrigido' : 'Arquivo solicitado'}
            name="file"
            accept={engineeringFileAccept}
            required
            disabled={busy}
          />
          <small>PDF, JPG, PNG ou RAR. Até 10 MB.</small>
          <button className="btn workspace-primary" disabled={busy}>
            {busy ? 'Enviando…' : actionResponse ? 'Reenviar arquivo' : 'Enviar arquivo'}
          </button>
        </form>
      )}
      {error && <p className="workspace-error" role="alert">{error}</p>}
    </div>
  );
}
