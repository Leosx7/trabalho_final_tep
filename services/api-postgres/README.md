# Base de segurança PostgreSQL — Mega Engenharia

Módulo independente para a futura API Node.js/TypeScript/PostgreSQL. **Não está conectado ao site em produção**: o site usa Cloudflare Workers, D1/SQLite e R2. Esta pasta não migra nem copia clientes automaticamente. Nenhuma credencial real está incluída.

## 1. Organização e proteção do repositório

- `src/config`: validação de ambiente, sem valores padrão secretos.
- `src/db`: pool PostgreSQL com TLS verificado em produção.
- `src/security`: JWT/OIDC, autorização por empresa/cliente, textos e uploads.
- `src/modules/payments`: exemplo concreto de webhook assinado Stripe.
- `src/modules/engineering`: solicitações de engenharia e remedição.
- `src/modules/clients`: rota e repositório de alteração de nome.
- `src/modules/whatsapp`: adaptador desativado até confirmação do fornecedor.
- `sql`: schema novo `mega_api` e exemplo de permissões mínimas.
- `tests`: testes de segurança e de execução SQL PostgreSQL em PGlite.
- `scripts`: migração transacional com checksum e advisory lock.

Copie `.env.example` para `.env` (ignorado), configure os valores no servidor/gerenciador de segredos e carregue-os no processo. Node não lê `.env` automaticamente neste projeto: use `node --env-file=.env dist/server.js` em desenvolvimento, ou injeção de ambiente do provedor em produção. Não use prefixos públicos para tokens.

```bash
npm ci
npm run typecheck
npm test
# Use conta de migração separada, com DATABASE_MIGRATION_URL.
npm run db:migrate
# Crie a conta de runtime e aplique sql/002_runtime_grants.sql.example como owner.
npm run build
npm start
```

Configure issuer, audience e JWKS de um provedor OIDC real. A API aceita apenas Bearer JWT validado, nunca confia em `role` enviado pelo navegador. Cadastre usuários e vínculos administrativos via processo administrativo autorizado; a API não possui endpoint público para conceder permissões. O runtime não deve ser superuser, owner do schema ou ter `BYPASSRLS`. O isolamento desta base é feito por consultas com `tenant_id` e vínculos no banco; ela não declara políticas RLS.

## 2. Webhook de pagamentos

`POST /webhooks/stripe` usa `express.raw` **antes** de `express.json`, verifica assinatura pelo SDK oficial, rejeita assinatura expirada/futura (5 minutos), modo teste/produção divergente e eventos de contas Connect. Somente tipos explicitamente aceitos entram na inbox persistente. A chave primária `(provider,event_id)` elimina entregas duplicadas. Falha de banco retorna erro e permite a repetição pelo fornecedor.

O endpoint fica desativado por padrão. Configure a chave e o segredo de webhook próprios da Stripe somente se ela for escolhida. É uma referência concreta de assinatura criptográfica, **não uma assinatura inventada para o Asaas**. O gateway do site continua Asaas: ele usa `asaas-access-token`, comparação sem saída antecipada e reconciliação pelo estado consultado diretamente no provedor. Consulte `../../docs/preparacao-integracoes.md`.

A inbox grava apenas IDs/tipo/modo, sem cartão, payload integral ou contato. O recebimento não dá baixa financeira. Quando as regras forem definidas, um worker deve buscar o evento canônico no fornecedor, localizar a cobrança pelo ID externo salvo no servidor e validar empresa, cliente, valor em centavos, moeda e estado atual antes da baixa. Atualização financeira e consumo do evento devem compartilhar a mesma transação. Reenvios e eventos fora de ordem não podem reverter um estado confirmado arbitrariamente. Não deduza pagamento de parâmetros de URL ou tela de sucesso.

## 3. Engenharia: inputs e anexos

`POST /v1/tenants/:tenantId/clients/:clientId/engineering-requests`, com Bearer JWT:

- `multipart/form-data` com `kind=engineering|remeasurement`, `title`, `description` e de 1 a 5 campos `attachments`.
- Apenas `.pdf`, `.jpg`, `.png`, máximo 10 MiB por arquivo; máximo 50 MiB de arquivos por requisição. Limite adicional de corpo **52 MiB no proxy**, cabeçalhos e tempo de requisição. O site atual conserva o limite de até 20 anexos e 20 MiB combinados.
- Autenticação e autorização antes de ler arquivos. Engenheiros acessam somente clientes atribuídos; administradores da empresa podem criar solicitações para seus clientes.
- Limites de campos/partes, extensão, MIME, assinatura real, nomes sem caminhos/dupla extensão e textos normalizados NFC. Desconhecidos são rejeitados. Não use `innerHTML` ao renderizar os textos.
- Imagens são decodificadas com limite de pixels e regravadas sem metadados. PDFs são analisados e recursos ativos comuns/arquivos embutidos rejeitados. Arquivos passam por ClamAV antes e depois do processamento; scanner indisponível bloqueia o upload.
- Nomes internos aleatórios e armazenamento privado, com diretórios 0700/arquivos finais 0600. Não existe pasta pública/static para os uploads. A base não expõe rota de download: uma futura rota deverá repetir a autorização, responder como anexo e aplicar `nosniff`/CSP restritiva.

**Infraestrutura necessária:** instale `clamdscan` e um daemon ClamAV local com socket Unix, assinaturas atualizadas por `freshclam` e limites de scan configurados. O scanner foi simulado nos testes: integração real ClamAV/volume deve ser testada antes de produção. Execute como usuário sem privilégios, em container com limites de CPU/memória (sugestão inicial: pelo menos 512 MiB, calibrar sob carga). Trate os decoders e antivírus como camadas de redução de risco, não garantia de ausência de malware.

`UPLOAD_ROOT` deve ser volume persistente privado compartilhado quando houver mais de uma instância. Arquivos finais que sobrarem após falha/incerteza de COMMIT devem ser limpos por job de reconciliação com período de segurança, conferindo referências no banco; não apague automaticamente após timeout de COMMIT. Um crash não é uma transação distribuída entre PostgreSQL e filesystem.

## 4. Clientes: UPDATE parametrizado

`PATCH /v1/tenants/:tenantId/clients/:clientId`, restrito ao administrador da empresa:

```json
{"name":"João D'Ávila","version":1}
```

SQL exato (ver `src/modules/clients/repository.ts`):

```sql
UPDATE mega_api.clients
SET name = $1, version = version + 1, updated_at = NOW()
WHERE id = $2 AND tenant_id = $3 AND version = $4 AND deleted_at IS NULL
RETURNING id, name, version, updated_at;
```

```ts
await tx.query({
  name: 'rename-client-v1',
  text: UPDATE_CLIENT_NAME_SQL,
  values: [name, clientId, actor.tenantId, version],
});
```

Os parâmetros são enviados separados do SQL. Nem apóstrofos nem texto parecido com comandos viram SQL executável. O filtro de empresa impede alteração de cliente alheio; a versão evita sobrescrever uma edição concorrente. UPDATE e auditoria são confirmados juntos. A tela deve obter a versão atual de sua fonte de dados autorizada; esta base não inclui o CRUD de listagem/cadastro completo.

## WhatsApp e ativação amanhã

`sendWhatsApp()` está pronto para o contrato genérico **POST JSON `{phone,message}` + Bearer**. `WHATSAPP_ENABLED=false` e `WHATSAPP_CONTRACT_CONFIRMED=false` impedem chamadas por padrão. Receber apenas o token não basta: confirme URL, cabeçalho de autenticação, corpo, resposta de sucesso, política de templates, idempotência e limites antes de ativar. URL vem só da configuração do servidor, exige HTTPS e não segue redirecionamentos.

Não há endpoint público de disparo livre, envio automático a clientes ou envio real nos testes. O sistema atual mantém a fila interna de solicitações destinada ao projetista. As regras e o mapeamento do fornecedor ficam em um único adaptador, sem espalhar credenciais por telas. Se o fornecedor não garantir idempotência, um timeout exige conciliação e não repetição cega.

## Validação

`npm test` usa PGlite (PostgreSQL em WASM) para executar o schema e testar UPDATE, transações, auditoria e unicidade da inbox. Não substitui um teste com a instância PostgreSQL real, o provedor OIDC, o gateway e o ClamAV. `npm run test:postgres` exige `NODE_ENV=test` e `TEST_DATABASE_URL` apontando para um banco vazio com sufixo `_test`; a CI usa serviço PostgreSQL separado.


## Extensão do portal

Consulte [PORTAL.md](PORTAL.md) para terreno, documentos por categoria, progresso e Engenharia/Medição. A preparação de domínio, APIs e cópia de dados está em [preparacao-dominio-api-migracao.md](../../docs/preparacao-dominio-api-migracao.md).
