# Tráfego pago detalhado

A tela `/trafego/google` usa `GET /api/v1/ads/detail` para consultar as métricas sincronizadas. Filtros de período e campanha abrangem indicadores, gráficos e tabelas. Buscas, ordenação e paginação ocorrem nas tabelas, sem chamadas externas. A leitura do JSON é compartilhada em memória e invalidada quando o arquivo sincronizado muda.

## Ativar e pausar campanhas do Google Ads

Em **Tráfego pago → Google Ads → Campanhas**, use **Ativar** ou **Pausar** ao lado do status. Confira o nome, o ID e a conta antes de confirmar. Ativar pode gerar custos com o orçamento já configurado. A entrega depende das demais condições do Google Ads.

No modo MongoDB, com a conta sincronizada e `INTEGRATIONS_ENABLED=true`, `GET /api/v1/ads/campaigns` consulta as campanhas ativas e pausadas no Google, inclusive quando não há métricas no período. **Atualizar status** refaz apenas essa consulta. Campanhas disponíveis somente no histórico ficam sem ação.

A confirmação envia `POST /api/v1/ads/campaigns/:id/status`. O servidor confere a conta, o nome e o status atual, registra a solicitação e usa `campaigns:mutate` com máscara restrita a `status`. A operação exige permissão de edição no Google Ads. Em produção, exige sessão autenticada e origem do CRM. O histórico fica em `google_campaign_changes`, com o usuário da sessão (ou `local` no desenvolvimento), a campanha, os horários, os estados e o resultado.

O CRM consulta o Google de novo para confirmar a mudança. Se o resultado ficar incerto, confira o status antes de repetir. A escrita não tem repetição automática. Durante uma sincronização, aguarde a conclusão antes de tentar alterar a campanha.

## Regras de orçamento do Google Ads

Em **Tráfego pago → Regras de orçamento** (`/trafego/google/regras`), a área mostra o orçamento diário de campanhas ativas e pausadas da conta sincronizada. O CRM gerencia apenas as regras cadastradas nele. As [automações do painel do Google Ads](https://groups.google.com/g/adwords-api/c/ym1qVOLeQhs) continuam independentes. Confira essas automações antes de ativar uma programação equivalente no CRM.

No computador, **Orçamentos atuais** e **Regras automáticas** ficam lado a lado, com uma tabela de sete dias abaixo. No celular, navegue por **Regras**, **Campanhas** e **Previsão**. O botão **Como funciona** explica quando o Google recebe uma mudança. Use **Histórico** para consultar os registros.

Enquanto não houver regras no CRM, clique em **Simular os 3 modelos** para comparar os valores atuais com o exemplo semanal da JBR. A simulação usa as campanhas elegíveis a partir do próximo horário, sem salvar ou ativar nada. **Usar modelo** preenche uma regra e deixa a seleção das campanhas para você.

1. Em **Nova regra**, escolha as campanhas, o valor diário em reais por campanha, a frequência, a hora de Brasília e a vigência. As opções incluem execução única, diária, semanal, mensal e exceção de feriado. Meses sem o dia escolhido são pulados.
2. Em **Revisar e simular**, confira as campanhas e os totais. A regra começa pausada por padrão. Para executá-la, marque a ativação e confirme. O primeiro horário precisa estar no futuro e coincidir com o horário revisado na confirmação. Se o horário passar ou o agendador ficar sem sinal, o servidor bloqueia a ativação. Editar uma regra ativa recalcula a próxima execução. Pausar, excluir ou encerrar a vigência preserva o último valor aplicado.
3. **Simular também as pausadas** inclui as regras com datas futuras válidas. O calendário soma o valor ao final de cada dia de todas as campanhas elegíveis, inclusive pausadas. Conflitos são sinalizados. A projeção de 7 e 30 dias é uma referência de orçamento, sem prever o gasto efetivo ou mudanças externas.
4. **Ajustar agora** exige confirmação dos valores atuais e propostos. O CRM recusa a operação se o valor lido mudou ou se houver uma execução vencida para alguma campanha selecionada. A próxima execução automática poderá substituir um ajuste manual.

Os modelos da reunião são opcionais e não criam regras ao abrir o painel. Todos usam meia-noite como horário inicial.

| Modelo | Dias de execução | Valor diário por campanha |
| --- | --- | --- |
| Aumentar segunda | Segunda | R$ 150,00 |
| Diminuir quinta | Quinta | R$ 100,00 |
| Diminuir final de semana | Sábado e domingo | R$ 10,00 |

Com duas campanhas, uma semana completa nessa programação soma R$ 1.340,00 em orçamentos diários. O limite inicial de R$ 500,00 por campanha é editável e vale para os valores enviados pelo CRM. Esse limite não controla a cobrança do Google.

Uma exceção de feriado tem prioridade da meia-noite inicial ao fim da última data. No dia seguinte, o CRM retoma o valor que caberia pela programação normal ou, na ausência de outros ajustes, o valor anterior. O calendário usa a mesma lógica do agendador. Durante a exceção, o retorno fica protegido contra exclusão e ajustes imediatos. Se o vínculo ou valor esperado mudar externamente, o retorno é bloqueado e o histórico indica a necessidade de revisão.

O servidor aceita até 100 regras por conta e 50 campanhas por regra. Valida BRL, fuso `America/Sao_Paulo`, identificadores, vínculo individual e limite em centavos. Se um dos vínculos deixar de ser elegível na execução, o CRM ignora o grupo inteiro daquela regra e registra o motivo. Regras independentes continuam a ser processadas. A leitura usa `GET /api/v1/ads/budget-rules` e `GET /api/v1/ads/budget-rules/campaigns`. Cada confirmação usa `POST /api/v1/ads/budget-rules`, com conta, revisão e identificador único. Em produção exige o administrador autenticado e a origem do CRM. A alteração no Google usa [CampaignBudgetService](https://developers.google.com/google-ads/api/reference/rpc/v26/CampaignBudgetService/MutateCampaignBudgets) com máscara restrita a `amountMicros`. O status e a associação de campanha ficam intactos.

O histórico exibe os 60 registros mais recentes com horário, responsável e resultado. Para um resultado pendente, desconhecido ou recusado, confira a conta e os valores antes de repetir o ajuste. Uma consulta posterior verifica o valor enviado. Após interrupção ou perda de resposta, o agendador faz nova conferência por leitura, sem reenviar a alteração. Quando o Google recusa a abertura de uma exceção, o CRM cancela os retornos referentes aos ajustes recusados.

## Coleta e interpretação

`npm run sync:google` consulta, de forma sequencial, campanhas, palavras-chave (`keyword_view`), grupos, termos (`search_term_view`), anúncios responsivos e horários. Cada relatório informa disponibilidade separadamente; falhas não viram zeros. O cache completo é publicado atomicamente. A sincronização não altera campanhas.

Conversões usam `metrics.conversions` por data da interação e preservam frações. CTR = cliques / impressões; CPC = custo / cliques; custo por conversão = custo / conversões. Denominadores zerados resultam em indisponível. Conversões / cliques é uma relação entre ações reportadas, não pessoas únicas.

Evolução diária, dias da semana e horas respeitam o fuso da conta. Gráficos possuem seletor de métrica e valores ao passar o mouse ou focar os pontos. Datas sem movimento são preenchidas apenas dentro da cobertura sincronizada; datas externas não são tratadas como zero.

Orçamento, estratégia e otimização refletem o momento da coleta. Quando o controle de campanhas está desabilitado, o status também vem da coleta. Parcela de impressões é consultada para a janela completa: não se calcula uma média incorreta ao reduzir o período, e o campo fica indisponível nesse caso. O valor sentinela inferior a 10% é apresentado como limite.

Termos de pesquisa podem ter cobertura inferior aos totais, devido à disponibilização pelo Google. Os textos ficam agrupados por anúncio; impressões e custos são do anúncio inteiro, não de cada título/descrição. Não são inventadas métricas individuais de ativos.

Google + CRM apresenta indícios de site/Google no mesmo período, para todas as campanhas. CTA e etiqueta não comprovam atribuição paga. Fechamentos, receita e ROAS permanecem indisponíveis até haver registros comerciais e atribuição verificável.

Campos consultados conforme a [referência oficial do Google Ads](https://developers.google.com/google-ads/api/fields/v26/keyword_view).
