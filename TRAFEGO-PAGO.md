# Tráfego pago detalhado

A tela `/trafego/google` usa `GET /api/v1/ads/detail` para consultar as métricas sincronizadas. Filtros de período e campanha abrangem indicadores, gráficos e tabelas. Buscas, ordenação e paginação ocorrem nas tabelas, sem chamadas externas. A leitura do JSON é compartilhada em memória e invalidada quando o arquivo sincronizado muda.

## Ativar e pausar campanhas do Google Ads

Em **Tráfego pago → Google Ads → Campanhas**, use **Ativar** ou **Pausar** ao lado do status. Confira o nome, o ID e a conta antes de confirmar. Ativar pode gerar custos com o orçamento já configurado. A entrega depende das demais condições do Google Ads.

No modo MongoDB, com a conta sincronizada e `INTEGRATIONS_ENABLED=true`, `GET /api/v1/ads/campaigns` consulta as campanhas ativas e pausadas no Google, inclusive quando não há métricas no período. **Atualizar status** refaz apenas essa consulta. Campanhas disponíveis somente no histórico ficam sem ação.

A confirmação envia `POST /api/v1/ads/campaigns/:id/status`. O servidor confere a conta, o nome e o status atual, registra a solicitação e usa `campaigns:mutate` com máscara restrita a `status`. A operação exige permissão de edição no Google Ads. Em produção, exige sessão autenticada e origem do CRM. O histórico fica em `google_campaign_changes`, com o usuário da sessão (ou `local` no desenvolvimento), a campanha, os horários, os estados e o resultado.

O CRM consulta o Google de novo para confirmar a mudança. Se o resultado ficar incerto, confira o status antes de repetir. A escrita não tem repetição automática. Durante uma sincronização, aguarde a conclusão antes de tentar alterar a campanha.

## Coleta e interpretação

`npm run sync:google` consulta, de forma sequencial, campanhas, palavras-chave (`keyword_view`), grupos, termos (`search_term_view`), anúncios responsivos e horários. Cada relatório informa disponibilidade separadamente; falhas não viram zeros. O cache completo é publicado atomicamente. A sincronização não altera campanhas.

Conversões usam `metrics.conversions` por data da interação e preservam frações. CTR = cliques / impressões; CPC = custo / cliques; custo por conversão = custo / conversões. Denominadores zerados resultam em indisponível. Conversões / cliques é uma relação entre ações reportadas, não pessoas únicas.

Evolução diária, dias da semana e horas respeitam o fuso da conta. Gráficos possuem seletor de métrica e valores ao passar o mouse ou focar os pontos. Datas sem movimento são preenchidas apenas dentro da cobertura sincronizada; datas externas não são tratadas como zero.

Orçamento, estratégia e otimização refletem o momento da coleta. Quando o controle de campanhas está desabilitado, o status também vem da coleta. Parcela de impressões é consultada para a janela completa: não se calcula uma média incorreta ao reduzir o período, e o campo fica indisponível nesse caso. O valor sentinela inferior a 10% é apresentado como limite.

Termos de pesquisa podem ter cobertura inferior aos totais, devido à disponibilização pelo Google. Os textos ficam agrupados por anúncio; impressões e custos são do anúncio inteiro, não de cada título/descrição. Não são inventadas métricas individuais de ativos.

Google + CRM apresenta indícios de site/Google no mesmo período, para todas as campanhas. CTA e etiqueta não comprovam atribuição paga. Fechamentos, receita e ROAS permanecem indisponíveis até haver registros comerciais e atribuição verificável.

Campos consultados conforme a [referência oficial do Google Ads](https://developers.google.com/google-ads/api/fields/v26/keyword_view).
