import ProcessClientAction from './process-client-action';
import type { ProcessDetail } from './process-shared';

const updateDate = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

export default function ProcessSummary({ detail, onSubmitted }: { detail: ProcessDetail; onSubmitted: () => Promise<unknown> }) {
  const { stages, latestUpdate } = detail;
  const activeStages = stages.filter(stage => stage.status === 'em_andamento');
  const current = activeStages[0];
  const next = stages.find(stage => stage.status === 'pendente');
  const title = current?.title ?? (next || !stages.length
    ? 'Aguardando a próxima etapa'
    : 'Todas as etapas estão concluídas');

  return (
    <section className="process-summary" aria-labelledby="process-summary-title">
      <div className="process-summary-overview">
        <p className="process-summary-label">
          {current ? 'Etapa em andamento' : 'Situação do processo'}
        </p>
        <h2 id="process-summary-title">{title}</h2>
        {activeStages.length > 1 && (
          <p>Mais {activeStages.length - 1} {activeStages.length === 2 ? 'etapa em andamento' : 'etapas em andamento'}</p>
        )}
        {next && <p><strong>Próxima etapa na lista:</strong> {next.title}</p>}
        <a href="#etapas-do-processo">Ver etapas do processo ↓</a>
      </div>
      <ProcessClientAction
        key={detail.clientActionVersion ?? 'informativo'}
        clientAction={detail.clientAction}
        clientActionAttachment={detail.clientActionAttachment}
        clientActionVersion={detail.clientActionVersion}
        actionResponse={detail.actionResponse}
        onSubmitted={onSubmitted}
      />
      {latestUpdate && (
        <div className="process-summary-update">
          <h3>
            Última atualização
            <time dateTime={latestUpdate.created_at}>{updateDate.format(new Date(latestUpdate.created_at))}</time>
          </h3>
          <p>{latestUpdate.message}</p>
        </div>
      )}
    </section>
  );
}
