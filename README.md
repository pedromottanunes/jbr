# CRM JBR

CRM para acompanhar aquisição, leads e atendimento da JBR. Integra Google Ads, Meta Ads e leitura de conversas do Umbler Talk, com persistência no MongoDB Atlas, identificação dos CTAs do site, indicadores por atendente e orçamento de conta consultado na API. Não envia mensagens pelo WhatsApp.

O menu **Tráfego pago** expande Google Ads e Meta Ads. O painel Meta usa as três contas autorizadas da JBR, com campanhas, conjuntos, anúncios e conteúdos patrocinados no Instagram. A coleta acontece no backend, pela fila existente, com cache limitado no Atlas e credencial criptografada. Consulte [Integração Meta](META-INTEGRACAO.md) para regras das métricas, limites e operação. `/trafego` continua funcionando e redireciona para `/trafego/google`; a nova área usa `/trafego/meta`.

## Organização do código

```text
CRM JBR/
  front-end/
    src/             # páginas React, componentes e estilos
    public/          # imagens, ícones e fontes
    index.html
    vite.config.ts
    dist/            # interface compilada (gerada, fora do Git)
  back-end/
    src/             # API Fastify, integrações e persistência MongoDB
    scripts/         # worker, OAuth, importação e verificações
    migrations/      # SQL legado, sem uso no Atlas
    dist/            # servidor e worker compilados (gerados)
  shared/            # contratos da API e regras comuns, sem segredos
  package.json       # comandos e dependências de todo o projeto
  .env               # configuração privada do backend, fora do Git
  local-data/        # arquivos locais privados, fora do Git
```

Execute os comandos abaixo a partir da raiz `CRM JBR`. Há um único `package-lock.json`. A separação de pastas preserva as URLs: `/`, `/trafego`, `/conversas`, `/leads`, `/relatorios`, `/configuracoes` e `/api/*`. O front-end acessa a API pela mesma origem; no desenvolvimento, o proxy Vite encaminha `/api` à porta 3000. No build, o servidor entrega `front-end/dist` e mantém o fallback das páginas React sem transformar erros de API em HTML.

`npm run build:web` compila a interface e `npm run build:api` compila servidor e worker. `npm run build` verifica os tipos e compila ambos; `npm run verify:layout`, após o build, confere páginas, assets e rotas de API. Os contratos em `shared/contracts.ts` são verificados tanto no servidor quanto na interface.

Para o Render, a **Root Directory deve continuar vazia** (raiz do repositório). O Web Service usa `npm start` e pode processar a fila com `EMBEDDED_WORKER=true`. Login e sessões no Atlas protegem os dados reais. Veja a configuração completa em [Deploy no Render](RENDER.md).

## Análises com IA

Em Leads, o botão de cada atendimento analisa o histórico em texto. Em Conversas e Relatórios, o botão no topo analisa as conversas do período e reúne os resultados. O recurso é opcional e usa a DeepSeek pelo backend. Veja [ativação e limites no Render](RENDER.md#análise-de-conversas-com-a-deepseek).

**Análises IA** (`/analises-ia`) reúne os resultados da organização, inclusive quando novas análises estão desativadas. Filtre pela data de criação em Brasília, escolha o tipo ou busque um cliente por nome ou telefone. Ao abrir um período pela busca, a lista mostra os atendimentos correspondentes e os indicadores continuam representando o período inteiro. **Comparar períodos** coloca dois resultados concluídos lado a lado. Abrir, comparar e baixar os PDFs do resumo, do atendimento ou da comparação usa os resultados salvos, sem chamar a DeepSeek.

Após o build, `npm run verify:conversation-ai` testa autenticação, migração do histórico, paginação, filtros, intervalo, custos e retomada com um MongoDB temporário e respostas simuladas. Requer `mongod` no PATH ou `MONGOD_BINARY` apontando para o executável local.

## Diagnósticos com evidências

Em **Relatórios**, cada diagnóstico publicado reúne fato observado, interpretação, incertezas, ação sugerida e trechos selecionados com nome, telefone, IDs, autor e data. A URL guarda a análise e o diagnóstico para abrir o mesmo caso depois. A ficha do lead é vinculada quando existe na base atual; o histórico de evidências permanece acessível mesmo quando a ficha não está disponível.

Os diagnósticos publicados nesta lista são preparados fora do CRM. Não há chamada a modelo de IA, nova coleta do Umbler ou envio de mensagem ao abrir essa tela. O recorte, a data de corte, a seleção dos casos e o método ficam explícitos. A faixa de horário usa a primeira mensagem do contato **no recorte**, não uma primeira aquisição presumida.

O contrato está em `shared/diagnoses.ts`. Para validar um pacote privado contra o `dataset.json` dos relatórios existentes, sem acessar rede ou banco:

```powershell
npm run diagnoses:publish -- --file local-data/analise.json --source ../exportacao/dataset.json
```

O comando confere a assinatura SHA-256 da fonte, organização, janela, IDs, texto, data e origem das mensagens. Notas privadas e transcrições de áudio não são aceitas como citações literais. Adicionar `--apply` publica no MongoDB configurado, exigindo `UMBLER_ORGANIZATION_ID` correspondente. A coleção `conversation_diagnoses` mantém um documento por versão: repetir a mesma publicação não duplica; alterações exigem outro ID. Ela guarda apenas os trechos selecionados do relatório e não muda a política de armazenamento do histórico completo. Os pacotes com dados reais devem permanecer em `local-data/`, fora do Git e do bundle público.

As rotas `GET /api/v1/diagnoses` e `GET /api/v1/diagnoses/:id` usam a sessão existente em produção e não expõem publicação pelo navegador. No modo local, `DIAGNOSIS_PREVIEW_FILE` permite visualizar um pacote específico; demo pública ignora essa variável e não apresenta dados privados. A fila de recuperação de leads é uma etapa posterior.

## Executar localmente

Requer Node.js da linha 22, versão 22.18 ou superior, e acesso ao Atlas. API, interface e worker usam Node; Python/PowerShell permanecem apenas no legado e no assistente OAuth local.

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

Abra `http://127.0.0.1:5173`. A configuração inicial usa `APP_MODE=demo`, com uma amostra anonimizada. A instalação JBR já está configurada com `APP_MODE=mongo` e histórico importado em `jbr_crm_dev`. Para outra instalação, siga [MongoDB Atlas](MONGODB.md) e [Google OAuth](GOOGLE-OAUTH.md). Crie `.env` apenas na primeira configuração; preserve seu arquivo existente.

Validação: `npm run check`, `npm run test:collector` e `npm run build`. Os recursos de sábado, desempenho dos atendentes e saldo estão descritos em [Implementação local](IMPLEMENTACAO.md).

O repositório contém código, testes e documentação. Credenciais privadas, dumps e estudos com dados reais ficam fora do Git; os dados operacionais ficam no Atlas. O login atual é o master. Em **Configurações → Usuários**, ele pode alterar a própria senha, criar logins, escolher funções, redefinir senhas e desativar acessos. Cada sessão dura até 12 horas. Veja [Usuários e permissões](RENDER.md#usuários-e-permissões). O plano Free processa atualizações enquanto o Web Service estiver ativo.

O objetivo é acompanhar a jornada entre aquisição, contato pelo WhatsApp, atendimento e resultado comercial. A plataforma reunirá métricas do Google Ads, conversas provenientes do Umbler Talk e cadastro de leads, com identidade visual inspirada em `Land Page Atualizada`.

## Documentos

| Documento | Conteúdo |
| --- | --- |
| [Inventário e evidências](01-inventario.md) | O que existe no projeto, fontes consultadas e limites do material atual. |
| [Produto e experiência](02-produto-e-experiencia.md) | Módulos, telas, identidade visual e primeira proposta de escopo. |
| [Integrações e arquitetura](03-integracoes-e-arquitetura.md) | Como aproveitar as referências Google Ads e Umbler Talk. |
| [Rastreamento e atribuição](04-rastreamento-e-atribuicao.md) | Jornada, evidências de origem e catálogo inicial das mensagens de CTA. |
| [Dados e indicadores](05-dados-e-indicadores.md) | Contatos, conversas, oportunidades, deduplicação e definição das métricas. |
| [Etapas e decisões](06-etapas-e-decisoes.md) | Sequência proposta, critérios de aceite e assuntos a definir. |
| Propostas visuais (somente locais) | Estudos em `estudos-visuais/`, excluídos do Git por conterem dados reais. |
| [Planejamento técnico](planejamento-tecnico/README.md) | Arquitetura, interface limpa, sincronização, banco, segurança, desenvolvimento local e publicação futura no Render. |
| [Implementação local](IMPLEMENTACAO.md) | Como executar, o que funciona e o que falta para conectar as APIs. |
| [Credenciais locais](CREDENCIAIS.md) | Local do MCC, requisitos OAuth e token Umbler protegido. |
| [Dados reais](DADOS-REAIS.md) | Coleta WhatsApp, cache local, cobertura e testes. |
| [Autorizar Google Ads](GOOGLE-OAUTH.md) | Configurar o Cloud e executar o assistente OAuth local. |
| [MongoDB Atlas](MONGODB.md) | Configuração ativa, dados migrados, coleções, comandos e recuperação. |
| [Revisão da integração](REVISAO-INTEGRACAO.md) | Correções, medições, testes de integridade e pendências para o Render. |

## Decisões já dadas pelo projeto

- O novo CRM fica integralmente em `CRM JBR`, separado do coletor existente.
- A referência visual principal é `Land Page Atualizada/public_html`.
- O produto deve reunir tráfego pago, conversas e cadastro de leads.
- Decisão de 21/11/2026: a integração Umbler Talk será exclusivamente de leitura. O CRM não enviará mensagens pelo WhatsApp nem alterará conversas no provedor.
- O telefone recebido pelo WhatsApp será uma das bases de identificação do contato.
- `Google API Referência.txt` e `API CRM JBR` são referências para o desenvolvimento.
- A implementação local foi iniciada após autorização posterior do usuário.
- Pedido de 10/12/2026 para a próxima atualização no Render. Na tela **Relatórios**, incluir o histórico desde 1º de outubro no seletor **Análise disponível** e apresentar todo o seu conteúdo na própria tela. A apresentação deve seguir o padrão visual do CRM JBR, com cores e gráficos que facilitem a leitura e distribuição proporcional à largura disponível.
- Diretriz de interface: área útil limpa, sem subtítulos explicativos permanentes. Os estudos visuais serão simplificados conforme o plano técnico.
- Desenvolvimento local primeiro; repositório GitHub e deploy no Render posteriormente, com configuração portável desde a fundação.

A integração de 24/11/2026 mantém React/TypeScript e API Fastify e usa **MongoDB Atlas**, substituindo PostgreSQL/pg-boss. Histórico, configurações, credenciais protegidas e tarefas foram migrados. `npm run dev` inicia também o worker; coletas automáticas continuam desligadas e os botões de atualização usam a fila persistente. Estado e operação em [MongoDB Atlas](MONGODB.md).

## Ponto central

Cliques, conversões publicitárias, contatos únicos, oportunidades e vendas são medidas diferentes. O CRM deve preservar essas diferenças e apresentar a evidência que sustenta a origem atribuída. Reconhecer uma mensagem da landing é útil; associá-la a uma campanha específica exige uma ligação adicional entre a visita e a conversa.
