# Mega Engenharia — terreno, documentos, progresso e Engenharia/Medição

Extensão para a base existente `services/api-postgres`: Express 5, TypeScript, PostgreSQL, React e bucket privado compatível com S3 (incluindo R2). Este pacote inclui uma cópia da base necessária para compilar e testar isoladamente. Na integração, revise o diff e incorpore os arquivos alterados; não substitua mudanças mais recentes do repositório.

O site publicado usa D1/SQLite e R2. O preparo desta extensão não troca o banco usado pelo site. A estrutura PostgreSQL e a cópia privada de preparação foram aplicadas separadamente; consulte `docs/preparacao-dominio-api-migracao.md` para a situação conferida. A API PostgreSQL é um serviço Node separado; ela não deve ser executada no Worker do site com conexão TCP `pg`. O frontend deve acessar o serviço por proxy da mesma origem, preservando Authorization e corpo multipart. Não remova a proteção do proxy para disponibilizar estes endpoints.

## 1. Informação do terreno

Arquivo: `sql/002_client_portal.sql`, aplicado depois de `001_security_base.sql`.

```sql
ALTER TABLE mega_api.clients
 ADD COLUMN terrain_description text NOT NULL DEFAULT ''
   CHECK (char_length(terrain_description) <= 4000),
 ADD COLUMN construction_progress smallint
   CHECK (construction_progress BETWEEN 0 AND 100);
```

`terrain_description` aceita observações livres de até 4.000 caracteres. O React renderiza texto, sem `innerHTML`. A API normaliza Unicode, recusa caracteres de controle e usa parâmetros SQL. O dado fica no cliente porque a estrutura atual não possui tabela de obras; se um cliente passar a ter várias obras, mova terreno e progresso para a entidade obra com sua própria autorização.

O formulário completo e a persistência estão em `frontend/ClientPortal.tsx`:

```tsx
<label htmlFor="terrain">Informações do terreno</label>
<textarea id="terrain" rows={4} maxLength={4000}
  value={terrain} onChange={e => setTerrain(e.target.value)}
  placeholder="Localização, dimensões e observações do terreno" />
```

`PATCH /clients/:clientId/portal` exige administrador e recebe:

```json
{"terrain_description":"Lote de esquina, 10 × 25 m","construction_progress":35,"version":1}
```

A versão é obrigatória: alterações concorrentes retornam HTTP 409. Ao receber 409, recarregue os dados e reconcilie a edição; não repita automaticamente a gravação com uma versão nova. A alteração e o registro de auditoria participam da mesma transação.

## 2. Pastas de documentos

| Texto na interface | Categoria validada na API | Prefixo dentro do bucket |
|---|---|---|
| Doc Pessoal | `personal` | `tenants/{tenantId}/clients/{clientId}/personal/` |
| Contrato | `contract` | `tenants/{tenantId}/clients/{clientId}/contract/` |
| Docs Emitidos | `issued` | `tenants/{tenantId}/clients/{clientId}/issued/` |

Em object storage, essas pastas são prefixos de chave. O backend valida a categoria em uma lista fechada e gera o nome com UUID. O nome original serve para exibição e download; não define o destino. O servidor também inclui a empresa e o cliente autorizados no prefixo. A chave nunca vem do navegador.

`frontend/DocumentsPanel` contém seleção de categoria, formulário de envio, feedback, listagem e paginação. O upload envia um arquivo por requisição em `attachments`; para múltiplos documentos, faça envios separados. Isso preserva o limite de 10 MB por documento e identifica a falha individualmente. O `accept` do navegador é apenas uma ajuda: a validação real continua no middleware, incluindo extensão, assinatura do conteúdo, MIME, antivírus e tratamento de imagens/PDFs.

O adapter real está em `src/storage/private-storage.ts`, com o SDK oficial S3. O bucket deve ser privado, sem URL pública e sem política de leitura anônima. As credenciais ficam no servidor, com permissão somente para `PutObject` e `GetObject` no prefixo `tenants/` do bucket. Não dê permissão de administração do bucket à API. Configure criptografia em repouso conforme o provedor.

Não existe transação distribuída entre PostgreSQL e storage. A sequência implementada é:

1. Validar o arquivo e reservar metadados com estado `pending`.
2. Enviar o objeto ao bucket com chave imutável.
3. Em transação, confirmar cliente ativo, marcar `ready` e registrar auditoria.

Somente `ready` aparece nas listagens ou pode ser baixado. Falhas deixam registros `pending`, nunca links públicos ou arquivos parcialmente visíveis. Não apague o objeto imediatamente após erro de COMMIT: o banco pode ter confirmado antes da conexão cair. Para operação contínua, monitore `pending` antigo e implemente reconciliação operacional com o bucket; este pacote não inclui um agendador de limpeza. Em retenção/expurgo, reconcilie com exclusão de cliente e regras de retenção existentes.

Documentos que já existem no site não são movidos nem categorizados automaticamente. Revise a categoria de cada arquivo em uma migração própria, sem adivinhar se é pessoal, contrato ou emitido.

## 3. Percentual da obra em Processos

`construction_progress` é inteiro de 0 a 100, validado pela API e por `CHECK` no PostgreSQL. `NULL` significa “ainda não informado”; não é exibido como 0%. A alteração é manual pela administração, com auditoria. Etapas administrativas/documentais não calculam automaticamente o avanço físico da obra.

`frontend/ClientPortal.tsx` exporta:

- `ProgressRing`: gráfico circular SVG, acessível, sem biblioteca adicional.
- `ProcessProgress`: consulta o percentual persistido e trata carregamento e erro.
- `ClientPortalAdmin`: formulário de terreno/medição e documentos para administração.

```tsx
<ProcessProgress key={clientId} api={api} clientId={clientId} />
```

O hook cancela fetches ao desmontar ou trocar o cliente e descarta resultados antigos. Mudanças administrativas locais atualizam o gráfico após salvar. Para atualizações feitas em outro computador, recarregue/remonte o componente; não há polling ou realtime neste pacote.

Crie `api` uma vez por empresa/sessão, usando um getter estável de token da autenticação existente:

```tsx
const api = useMemo(
  () => createPortalApi(tenantId, getAccessToken),
  [tenantId, getAccessToken]
);
return <ClientPortalAdmin key={clientId} api={api} clientId={clientId} />;
```

Os arquivos React são para integração no frontend existente, que já deve fornecer React e seu build. O backend é compilado separadamente. O formulário é funcional e sem estilo obrigatório; aplique os componentes visuais do site ao incorporá-lo.

## 4. Engenharia/Medição

Não copie a aba Projetos inteira. Extraia os componentes de formulário, seleção múltipla de anexos, lista e estados de carregamento para uma área compartilhada de solicitações. Projetos e Engenharia/Medição usam esses componentes, mas recebem configurações próprias de título, tipos e endpoint. A escolha visual da aba nunca substitui a autorização do servidor.

`frontend/EngineeringWorkspace.tsx` fornece o formulário da nova aba, usando os tipos `engineering` e `remeasurement` existentes. O backend reaproveita `engineeringRoutes`, `authorizeClient`, `requestInput`, `uploadParser` e `validateUpload`. A nova listagem é paginada e o POST seguro existente é preservado.

Registro no router autenticado existente:

```ts
router.use('/clients', engineeringRoutes(db, {
  root: config.UPLOAD_ROOT,
  scan: path => clamScan(path, config.CLAMDSCAN_BIN)
}));
```

O módulo Engenharia continua com seu armazenamento privado em disco da base existente; configure volume persistente e restrito em `UPLOAD_ROOT`. A mudança de documentos do cliente para bucket não altera silenciosamente esse módulo. Os anexos de engenharia não ficam em uma pasta estática pública.

### Rotas fornecidas

Prefixo completo: `/v1/tenants/:tenantId`.

| Método | Caminho | Permissão e comportamento |
|---|---|---|
| GET | `/clients/:clientId/portal` | Administração ou profissional atribuído; dados do terreno e progresso |
| PATCH | `/clients/:clientId/portal` | Administração; versão obrigatória e auditoria |
| GET | `/clients/:clientId/documents/:category?page=1&limit=15` | Administração; listagem paginada |
| POST | `/clients/:clientId/documents/:category` | Administração; um arquivo validado |
| GET | `/clients/:clientId/documents/:category/:documentId/content` | Administração; download privado por streaming |
| GET | `/clients/:clientId/engineering-requests?page=1&limit=15` | Administração ou profissional atribuído; paginação |
| POST | `/clients/:clientId/engineering-requests` | Administração ou profissional atribuído; múltiplos anexos seguros |

A cópia da autenticação PostgreSQL atual possui somente os papéis `admin` e `engineer`. Este pacote preserva esse modelo: não cria contas finais de clientes nem lhes concede acesso por um ID enviado pelo navegador. Para usar o gráfico com as contas de clientes do portal já publicado, integre a sessão existente e uma autorização explícita entre conta e cliente; não reutilize permissões de engenheiro para clientes. A leitura de documentos pessoais permanece restrita à administração.

Nenhum disparo de WhatsApp, e-mail ou cobrança foi ativado. Solicitações de engenharia continuam sujeitas à regra de notificar somente o projetista atribuído quando a integração aprovada for implementada.

## Instalação e validação

1. Revise as alterações contra a versão atual de `services/api-postgres`.
2. Configure variáveis usando `.env.example`. Injete valores reais como segredos do ambiente. Não envie `.env` ao GitHub.
3. Instale dependências com `npm ci`. Se o npm bloquear scripts nativos de `sharp`, libere a instalação apenas desse pacote conforme a política do ambiente.
4. Aplique em homologação com `npm run db:migrate`. O runner percorre migrações numeradas, usa lock transacional e verifica o checksum de migrações aplicadas. Não execute `002` duas vezes manualmente.
5. Configure privilégios mínimos: a conta runtime deve ter `USAGE` no schema `mega_api`, os privilégios necessários nas tabelas usadas pela API e `SELECT/INSERT/UPDATE` na nova tabela `client_documents`. A conta de migração deve ser separada e não deve ser usada no servidor. Não exponha `mega_api` pela Data API do Supabase.
6. Configure bucket privado, credenciais restritas, antivírus e volume privado. Valide um envio e download no provedor real em homologação.
7. Execute `npm test`, `npm run typecheck`, `npx tsc -p tsconfig.frontend.json` e `npm run build`.
8. Depois de validar a integração real, use `PORTAL_ENABLED=true`, inicie o backend e incorpore os componentes ao frontend. `false` mantém as novas rotas do portal desabilitadas. Engenharia conserva as rotas existentes.

### Validação realizada neste pacote

O backend e os componentes React foram verificados por TypeScript. Os testes automatizados usam PGlite (PostgreSQL embarcado), HTTP local e storage em memória: verificam migração/constraints, parâmetros SQL, versão concorrente, isolamento entre empresas, permissões, categorias, prefixos, download e invisibilidade de uploads pendentes. Os testes anteriores de validação, upload e integrações desativadas também são incluídos.

Os testes automatizados não usam PostgreSQL de produção, bucket real ou antivírus real. A aplicação das três migrações e a conferência da cópia privada no PostgreSQL foram feitas separadamente e estão registradas no guia de preparação. O teste opcional `npm run test:postgres` exige um banco PostgreSQL descartável e atualmente verifica a migração base; o teste das novas funcionalidades está em `tests/portal.test.ts`. Antes de produção, repita os cenários críticos na infraestrutura de homologação.
