# Deploy no Render

O CRM aceita o login master e logins individuais com permissões por função. As sessões ficam no MongoDB Atlas. O mesmo Web Service entrega a interface, a API e, quando `EMBEDDED_WORKER=true`, processa a fila. O modo local permanece restrito ao loopback.

## Serviço existente

| Campo | Valor |
| --- | --- |
| Tipo | Web Service / Node |
| Repositório / branch | pedromottanunes/jbr / main |
| Root Directory | vazio |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/api/ready` |

Execute `npm run render:prepare` localmente. O comando preserva `.env`, copia as credenciais necessárias para `.env.render` e cria um acesso em `local-data/render-login.txt` na primeira execução. Ambos os arquivos são privados e ignorados pelo Git. O hash inicial fica no ambiente do servidor. Uma nova execução preserva o login já configurado. O arquivo privado contém somente o acesso inicial e não acompanha trocas de senha no CRM.

Em **Environment → Add from .env**, importe o conteúdo completo de `.env.render`, substituindo os valores antigos das mesmas variáveis. Use **Save, rebuild, and deploy** após enviar o código atualizado. Não copie o `.env` local: ele aponta para loopback e desenvolvimento. Não é necessário definir `PORT`; o servidor usa a porta fornecida pelo Render.

O arquivo gerado usa `APP_MODE=mongo`, `ALLOW_PUBLIC_DEMO=false`, `INTEGRATIONS_ENABLED=true` e `EMBEDDED_WORKER=true`. `SYNC_SCHEDULER_ENABLED=false` mantém as atualizações sob demanda pelo CRM. Os tokens de Google e Umbler já são lidos do Atlas com a mesma `CREDENTIALS_ENCRYPTION_KEY`; não precisa repetir o OAuth no Render. O nome `jbr_crm_dev` é intencional para acessar o histórico já importado.

No Atlas, mantenha liberadas as faixas de saída exibidas em **Connect → Outbound IP Addresses** do serviço. As faixas configuradas nesta instalação são `74.220.48.0/24` e `74.220.56.0/24`. Se mudar de região, confira novamente.

## Validar o acesso

1. Aguarde o deploy mostrar **Live** e abra `https://jbr-o9l2.onrender.com`.
2. Entre com o usuário e a senha do arquivo privado. A sessão dura 12 horas; **Sair** a revoga imediatamente.
3. Confira as áreas Leads, Visão geral e Tráfego pago. Elas leem o Atlas existente.
4. Em Conversas, selecionar um período agenda apenas o que precisa de análise. Em Tráfego pago, use a atualização do período para consultar métricas recentes.
5. Os logs devem mostrar o servidor ouvindo a porta e `Worker integrado ativo`. Erros não exibem credenciais.

`npm run render:verify` valida o arquivo de ambiente, o login, os tokens criptografados e as leituras reais no Atlas, sem consultar Google/Umbler. Requer que o IP do computador local também esteja autorizado no Atlas.

## Funcionamento no plano Free

### Análise de conversas com a DeepSeek

A funcionalidade começa desativada e só funciona no modo MongoDB autenticado em produção. Antes da ativação, valide com a JBR o envio de texto ao provedor, a retenção dos resultados e o tratamento dos dados pessoais. O mascaramento reduz a exposição e pode deixar informações identificáveis em texto livre.

No ambiente privado do serviço e do worker, configure `DEEPSEEK_API_KEY` e `AI_ANALYSIS_ENABLED=true`. Mantenha `INTEGRATIONS_ENABLED=true`, a conexão da Umbler e a mesma `CREDENTIALS_ENCRYPTION_KEY` nos dois processos. Use o worker já integrado (`EMBEDDED_WORKER=true`) ou um worker dedicado em funcionamento. Se o serviço dormir, os pedidos aguardam a retomada. O primeiro uso prepara os índices automaticamente. A chave da DeepSeek fica no ambiente do servidor.

- Em Leads, abra a ficha e selecione **Analisar com IA** no atendimento desejado. Em Conversas ou Relatórios, confira as datas e o total antes de iniciar. Abrir a janela apenas consulta a base local. A solicitação explícita inicia a fila.
- Cada período considera conversas com eventos de mensagem visíveis sincronizados no CRM, em horário de Brasília, até a solicitação. Confira a cobertura em Conversas antes de pedir um lote. A leitura da Umbler respeita esse recorte. No pedido individual, lê o histórico disponível até o pedido. O limite por leitura é de oito páginas, 300 mensagens e 24 mil caracteres, com até 2.500 por mensagem. O resultado sinaliza recortes parciais. Notas privadas e mídias ficam de fora.
- O modelo `deepseek-flash` recebe apenas os textos selecionados com mascaramento e o papel de cada participante. Os trechos são selecionados por índice entre as mensagens tratadas. O consolidado usa contagens calculadas no servidor. A partir de duas análises válidas, o modelo também recebe os contadores para sugerir uma ação ao gestor. A avaliação da equipe considera apenas mensagens identificadas como humanas pelo cadastro de atendentes da Umbler. A interface só copia a sugestão para revisão humana.
- A área **Análises IA** mantém os pedidos e resultados em `ai_jobs` e `ai_cases` sem expiração automática. Ao iniciar, o servidor retira a expiração dos registros ainda válidos da versão anterior, inclusive se a IA estiver desabilitada. Os índices antigos de expiração ignoram documentos sem data. Registros já excluídos não são recuperados. Mantenha a chave de criptografia e acompanhe o espaço usado no Atlas. Os textos das análises e os trechos ficam cifrados. A transcrição integral não é salva pela IA. Ao repetir o pedido, a Umbler é consultada para conferir o conteúdo e as análises idênticas disponíveis são reutilizadas. Cancelar impede novos itens, mas uma chamada em andamento pode ter custo.
- O histórico é restrito à organização atual. A pesquisa usa o cadastro sincronizado de contatos. Se o contato sair dessa base, o resultado continua acessível pelo histórico, mas nome e telefone deixam de servir para localizá-lo. Os filtros de data usam a criação da análise em Brasília. PDFs são gerados no navegador e podem incluir o nome e trechos do atendimento. Compartilhe-os apenas com pessoas autorizadas.
- `AI_MONTHLY_BUDGET_USD` é um teto interno estimado por organização e mês de Brasília. O padrão é US$ 10. A estimativa inicial considera 4.000 tokens de entrada e 800 de saída por conversa. O controle em `ai_usage` reserva margem antes de cada chamada e ajusta o uso pelo retorno da API com a tarifa de pico sem desconto. Pedidos recusados por credenciais, saldo ou excesso de requisições liberam a reserva. Se não houver confirmação de uso, a reserva é mantida por precaução. Se o servidor for interrompido durante uma chamada paga, o pedido fica interrompido para evitar um segundo envio automático. A cobrança efetiva pode divergir. Verifique a [tabela da DeepSeek](https://api-docs.deepseek.com/quick_start/pricing/) ao atualizar o modelo ou os preços.
- Para suspender o processamento, defina `AI_ANALYSIS_ENABLED=false` no servidor e no worker. Os resultados disponíveis continuam acessíveis pela sessão do CRM. Cancele os pedidos pendentes que não devem ser retomados.

### Atualização dos relatórios

O cartão de orçamento consulta `account_budget` separadamente das campanhas: mostra a situação atual da conta, sem filtro histórico. Com o painel aberto, solicita atualização quando a última tentativa tem pelo menos 15 minutos, mesmo se o agendador global estiver desativado. O botão do próprio cartão permite consulta manual (mínimo 30 segundos); ambas respeitam `retry-after`, fila deduplicada e bloqueio do provedor Google. As requisições HTTP só enfileiram trabalho. Não é necessário ativar as coletas automáticas de outras integrações para manter esse cartão atualizado.

- Google e Meta usam cache automático de uma hora e intervalo mínimo de dez minutos para atualização manual. Abrir filtros lê o Atlas; a coleta externa é enfileirada, deduplicada e acompanhada por consultas de status.
- O botão **Atualizar dados** do Google agora solicita a coleta externa. Na Visão geral, **Atualizar painel** faz a mesma solicitação e relê os indicadores do CRM.
- Google conserva a cobertura histórica. As coletas automáticas renovam os últimos 90 dias dentro dessa cobertura e intervalos ainda ausentes, sem sobrepor consultas. Uma atualização manual também inclui o período escolhido. O histórico completo é reconciliado semanalmente; a primeira execução após esta mudança faz uma revisão completa. Isso permite incorporar revisões tardias de conversões sem reconsultar todo o histórico em cada atualização.
- As linhas Google são armazenadas em blocos de até 200 linhas/1 MiB, com geração publicada atomicamente e compatibilidade com o formato anterior. Dados inalterados reutilizam a geração; falhas preservam a anterior. Versões substituídas são limpas após a janela de segurança dos leitores.
- A Meta possui uma faixa de execução independente. Uma coleta Google/Umbler não bloqueia a Meta, mas cada provedor continua com exclusão mútua, limites persistidos, cancelamento e tentativas limitadas. Não há paralelismo ilimitado de chamadas.
- Teste isolado no mesmo Atlas com os dados reais: 12.803 linhas preservadas, 71 documentos em vez de 12.803; publicação em 1,8 s, com igualdade integral dos relatórios e reutilização da geração no segundo envio. Esse tempo é uma medição local contra o Atlas, não uma garantia de latência no Render.

### Agendamento de orçamentos do Google Ads

Em produção, o agendador de orçamentos usa `NODE_ENV=production`, `APP_MODE=mongo`, `INTEGRATIONS_ENABLED=true`, a conta e o OAuth Google já configurados. O administrador precisa de permissão de edição no Google Ads. Use o worker integrado (`EMBEDDED_WORKER=true`) ou o processo dedicado (`npm run start:worker`) com as mesmas configurações. A execução independe de `SYNC_SCHEDULER_ENABLED` e de uma sessão aberta no navegador. O painel mostra a última verificação do agendador. Após dois minutos sem sinal, o CRM impede novas ativações até a retomada. O worker integrado mantém esse sinal em memória. Um worker dedicado o grava em `google_budget_workers`.

O deploy não ativa regras. A cada 30 segundos, o worker verifica se há horários vencidos, retornos de feriados ou envios sem confirmação. Só consulta o Google quando há trabalho pendente. A reserva da execução e o registro no histórico são feitos na mesma transação do Atlas, em `google_budget_plans` e `google_budget_events`. O primeiro ciclo ou a primeira gravação cria os índices do histórico e das conferências pendentes em bancos da versão 2. A conta do MongoDB precisa poder criar índices. O plano é criado na primeira gravação. A integração compartilha o bloqueio de acesso ao Google com as coletas e os ajustes de status.

Para cumprir horários, mantenha um processo em execução contínua. Ao acordar, o worker consolida horários recorrentes atrasados no último valor aplicável por campanha. Eventos únicos de dias anteriores e períodos já encerrados são sinalizados e ignorados. Uma falha de leitura antes da reserva mantém a execução pendente. Após uma interrupção durante o envio, o worker confere os valores por leitura, sem repetir a escrita. O histórico mostra o resultado. Se a conferência continuar inconclusiva, verifique os valores no Google, inclusive nos retornos de feriados.

Para repetir o teste isolado, rode `npm run build` e `npm run verify:budget-rules` com `mongod` disponível no PATH ou com `MONGOD_BINARY` apontando para o executável. O teste cria um conjunto de réplicas local temporário em loopback. Usa credenciais fictícias, intercepta as chamadas do Google e verifica sessão, concorrência, revisões, reinício e feriados. Não utiliza a URI do Atlas.

O worker integrado só roda enquanto o Web Service está ativo. O Render pode suspendê-lo após 15 minutos sem tráfego; ao retornar, os dados publicados continuam no Atlas e a fila retoma com os bloqueios e checkpoints existentes. Não há promessa de atualização contínua com o serviço dormindo. Referência: [Render Free](https://render.com/docs/free).

Não há um processo novo por clique ou por requisição. A conexão Mongo é compartilhada (pool máximo 8); cada faixa do worker processa um lote por vez (Meta independente, demais integrações sequenciais) e respeita os limites e bloqueios dos provedores. O encerramento interrompe o loop e preserva o progresso. A retenção de conteúdo das conversas continua desativada; indicadores e metadados permanecem no Atlas.

Para execução contínua futura, é possível usar um serviço sempre ativo ou um Background Worker com `npm run start:worker`. Nesse caso, defina `EMBEDDED_WORKER=false` no Web Service. Não é necessário criar outro serviço para este teste.

## Credenciais da Meta

No Web Service do Render, abra **Environment** e defina os valores sem aspas e sem o prefixo `Bearer`. Use credenciais distintas.

| Variável do backend | Uso |
| --- | --- |
| `META_ADS_READ_TOKEN` | Token com `ads_read` para as três contas. Se estiver vazio ou ausente, o servidor usa a credencial de leitura criptografada do Atlas. |
| `META_ADS_MANAGEMENT_TOKEN` | Token com `ads_management` para a JBR CARTÃO. É opcional. Sem esse token os relatórios continuam disponíveis em modo de leitura. |

O comando `npm run render:prepare` inclui esses campos no arquivo privado apenas quando preenchidos no `.env` local. Se eles já estiverem no painel do Render, não é preciso copiá-los para a máquina local. O processo que executa a coleta precisa da variável de leitura. O gerenciamento fica no serviço da API. Mantenha `CREDENTIALS_ENCRYPTION_KEY` para as credenciais armazenadas no Atlas.

As mudanças nas variáveis entram em vigor no próximo deploy. Confira **Configurações → Integrações → Meta Ads → Verificar acessos** depois da publicação. O teste consulta permissões e a visibilidade da conta sem alterar campanhas. Veja [os critérios de acesso à Meta](META-INTEGRACAO.md).

## Acesso

### Cache incremental da Meta

O endpoint de leitura não chama a Meta. Primeiro procura o relatório do intervalo exato; se não existir, monta as métricas com os dias disponíveis em `meta_daily`. O worker busca somente dias ausentes ou vencidos: os últimos 28 dias podem ser reconsultados após dez minutos; dias anteriores são revisados semanalmente. A entrada automática na fila continua com uma hora de validade por relatório, e a atualização manual com dez minutos. Dias sem atividade também recebem cobertura explícita. Uma falha de paginação não marca os dias como coletados.

Os resumos são publicados antes dos detalhes. Investimento, impressões, cliques e ações são agregados por dia; alcance não é somado: consultas separadas obtêm o alcance deduplicado do intervalo exato, em segundo plano. Cadastros das contas e criativos têm cache de uma hora; não baixamos arquivos de mídia. A migração reaproveita os resumos diários antigos sem chamar a API. O cache diário tem retenção de 30 dias e, ao concluir a coleta, é limitado a 400 dias/8 MiB por conta (fora os índices). Relatórios exatos mantêm o limite de oito períodos. Referência: [boas práticas de Insights da Meta](https://developers.facebook.com/docs/marketing-api/insights/best-practices/).

## Usuários e permissões

Em produção com `APP_MODE=mongo`, `AUTH_USERNAME` identifica o master e `AUTH_PASSWORD_HASH` define a senha inicial. Ele é o único que pode administrar logins. A implantação usa as variáveis existentes e o MongoDB cria a coleção `auth_users` no primeiro cadastro. Os modos locais sem autenticação não disponibilizam o cadastro.

### Alterar a senha do master

Em **Configurações → Usuários**, clique em **Alterar senha** na linha do master. Informe a senha atual, digite a nova senha duas vezes e clique em **Salvar senha**. A senha precisa estar preenchida. O navegador recebe uma sessão nova. As demais sessões do master são invalidadas e a equipe mantém o acesso.

A troca grava o hash em `auth_master`, associado à versão das credenciais iniciais. O login usa exclusivamente o hash salvo quando ele existe. Reiniciar ou publicar novamente com as mesmas variáveis preserva a senha escolhida. Não é necessário editar o Render nem arquivos locais. O comando `npm run render:verify` solicita a senha atual sem exibi-la no terminal após a troca.

Se perder a senha, o responsável pelo Render pode definir um novo `AUTH_PASSWORD_HASH` gerado com `hashPassword` e publicar o serviço. Essa alteração de ambiente invalida as sessões de todos os logins. Restaurar variáveis antigas volta a selecionar a credencial associada àquela versão. Mantenha a coleção `auth_master` nos backups. Uma versão do código anterior a esse recurso reconhece somente a senha do ambiente.

### Logins da equipe

1. Em **Configurações → Usuários → Novo usuário**, informe um login e uma senha. Ambos precisam estar preenchidos. Os novos logins aceitam um caractere, assim como as senhas. Os logins ignoram maiúsculas e espaços nas pontas. As senhas preservam os espaços.
2. Marque as funções desejadas e clique em **Criar usuário**. A tela seleciona os pré-requisitos e remove funções dependentes quando uma permissão necessária é desmarcada. Todas as funções começam desmarcadas. Um login sem permissões pode entrar e sair, mas não consegue abrir as áreas.
3. Em **Editar**, altere as permissões, informe uma nova senha ou desmarque **Login ativo** para bloquear o acesso. Deixe a nova senha em branco para manter a atual. Salvar invalida as sessões anteriores desse login na próxima solicitação.

As permissões controlam funções para toda a base. Não há filtro por atendente. Relatórios podem incluir dados de contatos e casos individuais. A consulta de análises permite exportação e os relatórios por período incluem os casos daquele período. A permissão de gerar análises também permite interromper o processamento daquele tipo. Regras de orçamento já ativas continuam em execução mesmo que o login do autor seja desativado.

A API verifica a sessão e as permissões a cada solicitação. Os cookies usam HttpOnly, Secure e SameSite=Lax. O servidor armazena o digest do token com expiração de 12 horas e o hash das senhas com scrypt e salt individual. Mutações exigem a origem HTTPS configurada. Há limites de tentativas por login e por servidor.

Use `npm run verify:users` com `mongod` no PATH ou `MONGOD_BINARY` definido para testar o fluxo em uma réplica local temporária. O teste bloqueia chamadas externas e usa credenciais fictícias.
