# Relatório Comparativo — TEC-1053

Instituto Federal do Piauí — Tópicos Especiais em Programação. Entrega de 11/12/2026.

## Problema e escopo
Centralizar solicitações de engenharia, documentos e andamento, evitando informações dispersas. O fluxo principal é criar solicitação com cliente, título, descrição e anexo e consultar/atualizar seu estado.

| Aspecto | Antes: sistema empresarial | Depois: cópia acadêmica |
|---|---|---|
| Dados | Ambiente operacional separado | Registros sintéticos em demo/seed.sql |
| Autenticação | Contas de equipe | Contas locais geradas, identificadores fictícios |
| Hospedagem | Configuração do ambiente original | Bindings locais D1/R2 |
| Integrações | Possibilidade de serviços externos | Desativadas na configuração de demonstração |
| Interface | Catálogo e módulos administrativos | Código e recursos visuais reaproveitados |
| Verificação | Suíte original | Suíte reaproveitada e instruções reproduzíveis |

## Regras e oráculos determinísticos
- Descrição vazia ou com caracteres proibidos: rejeição.
- Anexos ausentes, inválidos ou acima dos limites: rejeição sem persistência da solicitação.
- Status e versão: alteração válida somente com versão correspondente; conflito deve impedir sobrescrita.
- Prazo vencido, próximo, concluído ou ausente: resultado previsto a partir de data fixa.
- Projetista não atribuído: acesso ao projeto negado.
- Cobranças e notificações: desabilitadas no ambiente acadêmico.

## Verificação
Executar scanner, TypeScript, build e npm test conforme README. Os resultados reais devem ser coletados na execução; este relatório não afirma aprovação sem evidência. A adaptação de nomes e de ambiente não constitui prova automática de equivalência semântica. Nenhum teste antes/depois foi medido nesta sessão.

## Limitações e próximos passos
Verificar a suíte em ambiente limpo, testar a navegação HTTPS local e gravar demonstração com dados fictícios. Serviços externos exigiriam ambiente de sandbox próprio. O vídeo deve ser entregue separadamente no Classroom.
