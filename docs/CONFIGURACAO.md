# Configuração local e integração

## Desenvolvimento com HTTPS

As sessões existentes usam cookies seguros. Preserve esse comportamento.

1. Instale Node.js 24, npm, Git e uma ferramenta local de certificados confiáveis, como mkcert.
2. Execute `npm ci` e `node scripts/create-team-config.mjs` na raiz do projeto.
3. Aplique o banco local: `npx wrangler d1 migrations apply DB --local --config wrangler.local.json`.
4. Crie um certificado local confiável fora do repositório, por exemplo:

```bash
mkcert -install
mkcert -cert-file /CAMINHO/mega-local.pem -key-file /CAMINHO/mega-local.key localhost 127.0.0.1
MEGA_DEV_CERT=/CAMINHO/mega-local.pem MEGA_DEV_KEY=/CAMINHO/mega-local.key npm run dev
```

No Windows PowerShell:

```powershell
$env:MEGA_DEV_CERT="C:\certificados\mega-local.pem"
$env:MEGA_DEV_KEY="C:\certificados\mega-local.key"
npm run dev
```

Abra a URL HTTPS indicada pelo Vite. Use o certificado confiável do seu sistema; não ignore alertas de certificado no navegador. Configure APP_URL com a origem HTTPS utilizada, incluindo a porta se houver.

O arquivo `wrangler.local.json` configura somente recursos locais para migrações. A hospedagem existente continua configurada por `.openai/hosting.json` e pelo pipeline Sites. Não use o ID de banco de demonstração para deploy remoto.

## Operação

1. Entre com uma conta administrativa da equipe.
2. Cadastre os clientes na área Clientes existente.
3. Em Clientes → Dados de contato do cliente, cadastre e-mail e WhatsApp. Não há bloco de responsáveis nas abas Projetos ou Financeiro.
4. A conta do projetista já deve existir no registro de contas da equipe (`MEGA_ADMIN_ACCOUNTS`). O cadastro de perfil altera permissões e contatos, não cria novas senhas ou credenciais.
5. As atribuições existentes continuam restritas à equipe correspondente; novas solicitações não exigem cadastrar um responsável.
6. A nova solicitação tem exatamente quatro campos: nome do cliente (seleção), projeto, descrição e anexos obrigatórios (até 20 arquivos, 20 MB no total).
7. O projetista abre sua solicitação para ler e baixar anexos. Pode atualizar o andamento. O administrador pode anexar outros arquivos ao projeto.
8. O Financeiro é independente das antigas parcelas/comprovantes: as parcelas existentes não são convertidas em cobranças automaticamente.
9. O cliente acessa Financeiro com o login individual do acompanhamento (`/acompanhar`). O login de reservas por Google é um fluxo distinto e não associa faturas por coincidência de e-mail.

## APIs e contratos

- `POST /api/engineering/projects`: multipart (`clientId`, `project`, `description`, `attachment`), intenção `engineering`.
- `GET /api/engineering/projects`: lista somente os projetos autorizados.
- `PATCH /api/engineering/projects/:id`: status e versão para evitar sobrescritas.
- `GET /api/finance/admin`: faturas e contatos, somente administrador.
- `POST /api/finance/invoices`: rascunho com UUID, clientId, description, valor em centavos e vencimento ISO.
- `POST /api/finance/invoices/:id/emit`: emissão/conciliação, somente administrador.
- `POST /api/finance/invoices/:id/sync`: consulta o estado atual da cobrança.
- `GET /api/finance/client`: faturas da conta do acompanhamento; não aceita clientId externo para selecionar outro cliente.
- `POST /api/finance/webhook`: autenticação Asaas no header `asaas-access-token`.
- `POST /mcp`: descoberta e ferramenta de execução da régua, autorizada pelo e-mail verificado do proprietário.

As mutações de browser exigem `Origin` correto e `X-Mega-Intent` correspondente à área. Tokens de APIs nunca são enviados ao browser. No Asaas, habilite eventos de criação, confirmação, recebimento, exclusão, reembolso e chargeback conforme as opções da sua conta; o servidor consulta o estado atual antes de atualizar a fatura.

## Ativação dos avisos

Deixe `NOTIFICATIONS_ENABLED=false` até concluir a configuração e testar destinatários autorizados. O modo oficial Meta exige template aprovado. A fila registra cada canal separadamente. Ao ativar, solicitações antigas ainda pendentes podem ser notificadas; revise a fila antes de habilitar em produção.

A ferramenta diária não cria cobranças, somente enfileira lembretes das faturas pendentes e processa avisos. O mecanismo de agendamento é separado: no Sites, precisa de tarefa vinculada e conexão com a ferramenta publicada; fora dele, configure Cron Trigger da Cloudflare. O handler `scheduled()` está pronto, mas não agenda sozinho.

## Acesso adicional a Documentos

engenheira_demo e projetista_demo (grafia alternativa projetista_antigo_demo) possuem a permissão adicional `documentos` nas contas existentes. A sessão é revalidada a cada requisição, sem troca de senha ou recriação da conta. A regra aplica-se também quando a conta possui perfil de projetista; nesse caso a restrição de projetos atribuídos continua válida nas abas Projetos e Engenharia/Medição. O acesso adicional não concede Processos, Financeiro ou administração. engenheira_demo e projetista_demo também possuem acesso ao cadastro de Clientes, conforme autorização posterior do proprietário.

## Conexão do login e cadastro do cliente

As chamadas HTTP do SDK Auth usam `lib/client-auth-transport.ts` e os endpoints fixos `/api/auth/provider/*`. O servidor se conecta ao Supabase configurado no runtime; o navegador usa a mesma origem do site. O redirecionamento Google continua no provedor oficial e as sessões existentes mantêm a configuração de armazenamento. Não há migração de usuários, alteração de senha ou relaxamento da validação da sessão.

O relay não aceita destinos arbitrários, exige origem e intenção nas mutações, limita o JSON a 16 KiB, usa timeout de 15 segundos, rejeita redirecionamentos HTTP e limita chamadas a 60 por endereço de borda em 15 minutos. O identificador do limite é um hash com segredo; não grava e-mails ou senhas. As respostas não são cacheadas. Falhas de configuração deixam de ficar presas na memória do navegador e permitem nova tentativa. Erros de rede aparecem em português. Nunca habilitar logs de corpos ou tokens nessas rotas.

## Logins dos clientes pela administração

admin_demo, gestora_demo e gestor_demo acessam **Logins dos clientes** em `/administrador/logins-clientes`. A lista usa os clientes ativos já cadastrados, com busca e paginação. “Criar login” gera um usuário e uma senha inicial forte, exibida somente na resposta da criação; a administração copia os dados e os repassa ao cliente. A senha nunca é listada novamente, gravada em texto ou incluída no histórico. A criação e o registro de auditoria são atômicos; repetir a criação retorna conflito sem trocar uma senha existente.

Esse login é do acompanhamento da casa e do financeiro individual, usando a infraestrutura existente `process_accounts`, sem criar uma conta Supabase de reservas. Na tela `/login`, o campo **E-mail ou usuário** encaminha usuários fornecidos pela Mega ao portal `/acompanhar`, que exige troca de senha no primeiro acesso. E-mail e Google mantêm o fluxo atual de reservas. “Gerenciar acesso” abre o processo do cliente para usar as funções existentes de redefinição e bloqueio, que revogam suas sessões. Contas da equipe sem a permissão de administração principal continuam impedidas de criar ou listar esses logins.

## Painel de pendências, prazos e ficha integrada

A administração principal abre **Painel geral** para consultar solicitações abertas/atrasadas, vencimentos até sete dias, solicitações sem responsável, documentos solicitados não recebidos, faturas/parcelas em atraso e clientes sem login. Os números são calculados no banco, com referência de data no Brasil, excluindo clientes apagados e solicitações concluídas. As categorias podem se sobrepor; faturas e parcelas são cadastros distintos e não devem ser somados como uma dívida única. A lista é paginada, e cada item abre a aba apropriada da ficha do cliente.

A aba **Clientes** passa a reunir Ficha, Documentos, Planilhas, Parcelas, Projetos, Engenharia/Medição, Processo, Financeiro e Acesso. Contatos e informações do terreno continuam editáveis na Ficha. Os componentes existentes são reutilizados, com projetos e faturas filtrados no servidor pelo cliente. Não há cópia de cadastros, arquivos ou senhas. engenheira_demo e projetista_demo também acessam o cadastro de Clientes. A gestão de logins, o painel geral, Processos e Financeiro continuam restritos à administração principal. Senhas e chaves de storage não fazem parte da API de resumo.

As novas solicitações podem receber data prevista e projetista. A administração pode editar esses campos posteriormente; projetistas apenas consultam o planejamento e continuam acessando somente os próprios projetos. Alterações usam a versão do registro e geram auditoria, impedindo sobrescrita silenciosa de uma edição concorrente. Datas inválidas e pessoas sem perfil de projetista no registro ativo de contas são recusadas. Solicitações sem data continuam como “Sem prazo”. Os dados antigos não recebem datas inventadas. Os indicadores de prazo não alteram o percentual físico da obra.

Em Documentos do cliente, a lista **Documentos que precisamos receber** permite cadastrar exigências e marcar recebimento. Essas marcações alimentam o painel; o simples upload não presume conferência. As pastas e arquivos anteriores continuam preservados. As atualizações não ativam mensagens, gateway financeiro ou novos envios externos. Engenharia/Medição continua excluída da cobrança semanal.

Rotas de leitura novas: `/api/admin/operations/summary` e `/api/admin/operations/clients/:id`. Os testes de `portal-updates.test.mjs` cobrem classificação de prazos, datas no Brasil, autorização, paginação, clientes excluídos, filtro por cliente, alteração concorrente, seleção de projetistas, persistência de anexos e resolução de pendências documentais.

## Responsável por Engenharia/Medição e acesso da equipe a Clientes

Engenharia/Medição é destinada à engenheira_demo (`engenheira_demo`), com acesso administrativo preservado para admin_demo, gestora_demo e gestor_demo. projetista_demo e os demais projetistas não recebem acesso a essa área. Novas solicitações são vinculadas à engenheira_demo independentemente do projetista padrão do cliente. Registros e anexos antigos permanecem no mesmo lugar e tornam-se acessíveis à engenheira_demo sem alteração das referências ou apagamento. A visualização da responsabilidade considera a regra atual; o histórico de atribuição antigo no banco é preservado.

Somente os avisos de nova solicitação de Engenharia/Medição são preparados, exclusivamente para os contatos da engenheira_demo em `team_profiles`, inclusive quando seu perfil é Equipe. Avisos antigos dessa área destinados a outro integrante são cancelados antes do envio. Se faltarem contatos, não há destinatário alternativo: nunca usar o cliente ou o administrador como substituto. A API de mensagens continua desativada até a configuração e o teste autorizados; nenhuma cobrança semanal é criada para Engenharia/Medição.

engenheira_demo e projetista_demo (ou a grafia de conta projetista_antigo_demo) têm acesso à aba Clientes, incluindo cadastro, contatos, dados do terreno e documentos. Isso não concede a gestão de logins, Processos, Financeiro ou o Painel geral. As abas internas da ficha respeitam as permissões de cada conta, e a API de resumo omite faturas, logins e projetos alheios para esses integrantes. O controle de parcelas já pertencente ao cadastro de Clientes permanece nessa aba. As permissões são reavaliadas nas sessões existentes; não há troca de senha ou recriação de contas.
