# Mega Engenharia — TEC-1053 / IFPI

Versão acadêmica isolada do CRM/ERP de engenharia. Os dados de demonstração são sintéticos; não importar bancos, documentos, credenciais nem configurações de produção.

## Escopo avaliável
RF-CORE: cadastrar uma solicitação de projeto de engenharia com cliente, título, descrição e anexo; persistir e consultar o andamento. A versão conserva as demais áreas do site: catálogo, reservas, clientes, processos, documentos, lotes, financeiro e administração. Integrações externas ficam desativadas.

## Como executar para apresentar ao professor

Instale Git, Node.js 24, npm e mkcert. Recomendado Linux ou WSL2 no Windows (os scripts de build usam Bash e GNU timeout).

```bash
git clone https://github.com/Leosx7/trabalho_final_tep.git
cd trabalho_final_tep
npm ci
node scripts/create-team-config.mjs
npx wrangler d1 migrations apply DB --local --config wrangler.local.json
npx wrangler d1 execute DB --local --config wrangler.local.json --file=demo/seed.sql
```

O script gera tokens de primeiro acesso para contas locais. Anote-os privadamente; nunca os mostre no vídeo. Não execute o script de novo se .dev.vars existir.

### HTTPS local
```bash
mkcert -install
mkdir -p "$HOME/mega-cert"
mkcert -cert-file "$HOME/mega-cert/localhost.pem" -key-file "$HOME/mega-cert/localhost.key" localhost 127.0.0.1
MEGA_DEV_CERT="$HOME/mega-cert/localhost.pem" MEGA_DEV_KEY="$HOME/mega-cert/localhost.key" npm run dev
```
Abra https://localhost:5173 (ou a porta HTTPS informada pelo Vite). Acesse /login com admin_demo e o token gerado; defina senha local no primeiro acesso. Se a porta mudar, ajuste APP_URL em .dev.vars. Nunca retire Secure dos cookies.

### Demonstração
1. Abra o catálogo e o painel administrativo.
2. Entre em Clientes e confira Cliente Fictício 01 e 02.
3. Em Projetos, crie uma solicitação para um deles com descrição e um PDF criado exclusivamente para a aula.
4. Confira o registro e atualize o status; recarregue para verificar persistência.
5. Mostre Financeiro, Documentos e Processos, sem emitir cobranças ou enviar mensagens.
6. Execute os testes em outro terminal.

```bash
node scripts/scan-secrets.mjs
npx tsc --noEmit --incremental false
npm run build
npm test
```
Os testes de renderização dependem do build. Para identificar o commit entregue: `git rev-parse HEAD`.

## Limitações
Login de reservas via Supabase exige projeto de teste próprio; não conectar o de produção. Pagamentos, mensagens e integrações remotas não fazem parte da demonstração. Os testes e o build devem ser executados para confirmar a compatibilidade do ambiente. Não usar --remote em comandos Wrangler.

## Documentação acadêmica
- [Relatório Comparativo](docs/RELATORIO-COMPARATIVO.md)
- [Registro de IA](docs/REGISTRO-IA.md)
- [Configuração detalhada](docs/CONFIGURACAO.md)

Stack: TypeScript, React, Vite/Vinext, Cloudflare Workers, D1/SQLite, R2, Drizzle e Node Test Runner.
