# Portfolio Rio2C

Mini-site one-page para apresentar o portfolio criativo de Alexandre Schaefer.

## Arquitetura atual

- O site publico passa a ler o conteudo principal em XML UTF-8.
- A persistencia principal deve ficar no Cloudflare D1, acessada por um Worker com assets estaticos.
- O `admin.html` publica esse XML pelo backend e o backend cria um backup automatico em tabela de historico antes de sobrescrever o conteudo principal.
- O navegador continua mantendo rascunho e backups locais apenas como camada extra de seguranca.

## Arquivos principais

- `index.html`: site publico
- `styles.css`: visual do site publico
- `script.js`: renderizacao do site publico
- `admin.html`: painel de manutencao
- `admin.css`: visual do painel
- `admin.js`: logica do painel
- `data-manager.js`: utilitarios compartilhados de XML, API e backups locais
- `content.js`: fallback legado usado apenas se nenhum XML publicado estiver disponivel
- `worker.js`: rotas da API e entrega dos assets estaticos
- `wrangler.jsonc`: configuracao do Worker e dos assets
- `.assetsignore`: arquivos que nao devem ser publicados como assets
- `schema.sql`: schema inicial do banco D1

## Fluxo de conteudo

1. Abra `admin.html`
2. Digite a senha do painel
3. Edite contatos, destaque, categorias e projetos
4. Clique em `Salvar alteracoes`
5. O painel envia o XML para o backend da Cloudflare
6. O backend cria backup do XML atual no D1 e grava a nova versao publicada

## Fluxo de seguranca extra

- `Salvar alteracoes`: publica no backend e tambem salva backup local no navegador
- `Exportar XML`: baixa uma copia manual do XML atual
- `Exportar JSON`: baixa um snapshot em JSON
- `Importar JSON`: restaura dados a partir de um arquivo JSON
- `Restaurar backup`: recupera o backup local mais recente do navegador

## Cloudflare Workers

Voce precisa configurar estes itens no projeto `criamundo-site` no Cloudflare Workers:

### 1. D1 Database

Crie um banco D1, por exemplo:

- `criamundo-content`

Depois execute o schema deste repositorio:

- arquivo: `schema.sql`

### 2. Binding no Pages

No projeto Worker, adicione um binding D1:

- Binding name: `CONTENT_DB`
- Database: o banco criado acima

### 3. Autenticação administrativa com senha e código por e-mail

Antes de publicar a autenticação, aplique no D1:

```sql
-- conteúdo de migrations/0016_admin_passkey_auth.sql
```

No primeiro acesso ao `/admin`, informe uma nova senha com pelo menos 12 caracteres
e a senha administrativa atual. Após validar a senha, o sistema envia um código de
5 dígitos para `aleschaefer@gmail.com`. O código expira em 10 minutos, admite no
máximo cinco tentativas e pode ser usado somente uma vez.

A sessão é mantida em cookie `HttpOnly`, `Secure` e `SameSite=Strict`, com
validade de oito horas. A senha e o token da sessão não são salvos no
`localStorage` ou `sessionStorage`.

### 4. Variáveis de ambiente e envio de e-mail

Adicione uma variavel de ambiente no Worker:

- `ADMIN_PASSWORD`

Ela autoriza somente o cadastro inicial do primeiro usuário. Depois da configuração,
as APIs administrativas aceitam apenas a sessão segura. Não configure
`ALLOW_LEGACY_ADMIN_AUTH` em produção.

O envio utiliza a API do Resend. Cadastre a chave como segredo:

```sh
npx wrangler secret put RESEND_API_KEY
```

Por padrão, o Worker usa `onboarding@resend.dev`, que permite os primeiros testes
para o e-mail da própria conta Resend. Depois de verificar `criamundo.art.br` no
Resend, substitua `AUTH_EMAIL_FROM` no `wrangler.jsonc` por um remetente do domínio,
por exemplo `Financeiro Anale <acesso@criamundo.art.br>`. O destinatário fica fixado
no servidor e não pode ser alterado pelo navegador.

## Endpoints

- `GET /api/content`: retorna o XML publicado
- `POST /api/admin/content`: valida senha, cria backup e publica novo XML

## XML

O XML publicado usa UTF-8:

```xml
<?xml version="1.0" encoding="UTF-8"?>
```

Isso garante compatibilidade com acentuacao em portugues BR.

## Observacoes

- Se o Worker/D1 ainda nao estiver configurado, o site pode cair no fallback legado de `content.js`.
- O `localStorage` nao e mais a fonte principal de publicacao.
- O modo `?preview=local` continua servindo para revisar rascunhos locais no mesmo navegador.

## Finanças no admin

Acesse **Finanças** para incluir ativos, registrar transações de compra e consultar
os saldos e o histórico. A transação informa quantidade e valor unitário; o total
é calculado automaticamente no formulário e novamente no servidor, em centavos.
O total é somente leitura e permanece gravado na coluna `value`. Esta mudança não
exige migração do banco. O valor unitário aceita até duas casas decimais, limitado
a R$ 999.999,99; o total continua limitado a R$ 99.999.999,99.
Nesta versão as transações são entradas (compras); vendas não fazem parte deste modelo.

### Modelo relacional

- `finance_assets`: `id`, `name CHAR(30)`, `type SMALLINT`, `subtype SMALLINT`, `quantity INTEGER`,
  `average_price DECIMAL(8,2)`, `value DECIMAL(10,2)`,
  `current_price DECIMAL(8,2)` e `current_income DECIMAL(7,5)`.
  A coluna antiga `current_dy` é preservada apenas como legado, sem uso na aplicação.
- `finance_transactions`: `id`, `asset_id`, `name CHAR(30)`, `type SMALLINT`, `subtype SMALLINT`,
  `quantity INTEGER`, `value DECIMAL(10,2)`, `transaction_date` e `created_at` automático.
- Tipo: **1 = Renda Variável, 2 = Renda Fixa, 3 = Outro**.
- Subtipo: **1 = Ações, 2 = FII, 3 = BDR, 4 = CDB, 5 = LCA, 6 = LCI, 7 = Outro**.
- Renda Variável aceita subtipos 1/2/3; Renda Fixa aceita 4/5/6/7; Outro usa 7.
  O subtipo é selecionável no cadastro;
  para tipo Outro o campo fica oculto e seu valor é Outro automaticamente.
- Nome, tipo e subtipo da transação são herdados do ativo. A chave estrangeira
  composta impede associar uma transação a um ativo com classificação diferente.
- SQLite/D1 não aplica a precisão declarada em CHAR/DECIMAL. Por isso o script usa
  CHECKs para comprimento, enum, quantidades inteiras, limites e duas casas decimais.
- Quantidades: 0 a 2.147.483.647 no ativo e 1 a 2.147.483.647 na transação.
  Preço médio: até R$ 999.999,99. Valor: até R$ 99.999.999,99.

O cadastro inicial calcula `value = quantity × average_price`. Em uma compra,
o trigger soma quantidade e valor, e calcula `average_price = round(value / quantity, 2)`.
O valor acumulado mantém todos os centavos; multiplicar a média arredondada pela
quantidade pode diferir ligeiramente desse valor. Não há cotação de mercado.
Uma falha no recálculo reverte também a inclusão da transação. O identificador
mantido no formulário permite repetir um envio sem duplicá-lo. Edições e exclusões
recalculam os saldos por triggers no banco, na mesma operação.

Todas as leituras e escritas em `GET/POST /api/admin/finance` exigem a senha do admin.
Os dados não entram no XML público, nas exportações ou nos backups do portfólio.

### Distribuição e campos de mercado

A visão geral inclui um gráfico de pizza com o montante acumulado por tipo de ativo,
acompanhado de legenda com valores e percentuais para Renda Variável, Renda Fixa e Outro. Usa o custo de aquisição (`value`),
não a cotação atual. O gráfico é atualizado ao salvar ativos e transações, e exibe
uma mensagem quando não há valores positivos. A legenda também oferece os dados em texto.

Tipo é o primeiro campo do formulário, seguido por Subtipo. Ações e FII exibem todos os campos abaixo;
Renda Fixa exibe somente Valor atual, sem rendimento ou DY.

- **Valor atual:** preço por unidade em reais, com duas casas. Se não informado,
  `current_price` é NULL e a API retorna o preço médio usando COALESCE. Assim o padrão
  acompanha eventuais mudanças na média. Um zero explícito é mantido como zero.
- **Rendimento atual (R$):** rendimento por unidade, com até duas casas inteiras e
  cinco decimais (`DECIMAL(7,5)`, intervalo 0 a 99,99999). `DECIMAL(2,5)` foi
  interpretado como duas casas inteiras e cinco decimais, pois precisão total 2
  não comporta escala 5. Em branco, assume zero.
- **DY atual (%):** `rendimento atual / valor atual × 100`.
- **DY médio (%):** `rendimento atual / preço médio × 100`.

Os DY são somente leitura, calculados no formulário e pela API a cada consulta.
Valores de DY enviados pelo cliente não são utilizados. A exibição usa até cinco
casas decimais; não há anualização implícita ou consulta de dividendos. O rendimento
deve corresponder ao período desejado. Preço zero gera `null` na API e “—” na tela.

Rendimento e DY continuam exclusivos para Ação e FII. Valor atual também aparece
para Renda Fixa. Em BDR/Outro todos esses campos ficam ocultos e desabilitados;
a API ignora os valores enviados para campos não aplicáveis. Na tabela, aparecem na
ordem valor atual, rendimento atual, DY atual e DY médio, com travessão para outros tipos.

Para **Renda Fixa**, o rótulo do formulário muda de “Preço médio (R$)” para
**“Valor de Compra (R$)”**, sem alterar a coluna ou as regras de cálculo existentes.
O campo **Valor atual (R$ por unidade)** é opcional e, em branco, acompanha esse
valor de compra. Ao selecionar outro tipo, o rótulo volta a “Preço médio (R$)”.

### Editar e excluir

As listas de Ativos e Histórico de Transações têm botões **Editar** e **Excluir**.
Editar preenche o formulário existente; Cancelar edição volta à visão geral sem salvar.
Excluir pede confirmação. As tabelas, os DY, o total e a pizza são atualizados após salvar.

- Ativos sem transações permitem corrigir quantidade e preço médio diretamente.
- Ativos com transações permitem editar nome, tipo e campos de mercado. Quantidade e
  preço médio ficam somente leitura; suas correções devem ocorrer pelo histórico.
  Alterar nome/tipo/subtipo também atualiza as transações vinculadas.
- Um ativo com transações não pode ser excluído até que elas sejam excluídas. Não há
  exclusão automática do histórico ao clicar em Excluir ativo.
- Editar uma transação remove seu efeito anterior e aplica os novos quantidade/valor.
  Também é possível selecionar outro ativo; ambos os saldos são recalculados.
- Excluir uma transação remove seu efeito e preserva o saldo de abertura do ativo.
- Cada registro tem uma revisão. Se os dados mudaram desde a abertura do formulário,
  a gravação é recusada para evitar sobrescrever alterações; atualize os dados e reabra a edição.
- Transações antigas cujo total não corresponde a um preço unitário com duas casas
  exibem um aviso de arredondamento ao editar. Confira o total antes de salvar.

### Última atualização

Os rodapés dos formulários de ativos e transações exibem **Última atualização**, com
data e hora até os segundos no fuso `America/Sao_Paulo` (horário de Brasília).
Antes da inclusão, aparece “Ainda não salvo”; ao abrir a edição, aparece a data
persistida do registro. Não se utiliza a hora do navegador para gravar esses dados.

- `created_at` guarda a inclusão e não é alterado nas edições.
- `updated_at` guarda a inclusão ou a edição mais recente, gerada em UTC pelo banco.
- Inclusão, edição e exclusão de transações também atualizam a data dos ativos cujo
  saldo foi recalculado. Alterações de nome/tipo/subtipo propagadas atualizam a transação.
- Consultas, gravações rejeitadas e reenvios de criação não mudam essas datas.
- Registros antigos sem data conhecida não recebem uma data fictícia. A migração
  aproveita a inclusão das transações com revisão zero; nas demais situações, a
  última atualização fica indisponível até a próxima alteração.

### Filtro pela legenda

Clique no ícone ou em qualquer parte da legenda de um tipo de ativo para filtrar
simultaneamente as listas de Ativos e Histórico de Transações. Um segundo clique
no mesmo tipo ou o botão **Mostrar todos** remove o filtro. Selecionar outro tipo
troca o filtro; a legenda selecionada fica destacada e os botões funcionam por teclado.

O gráfico e os totais da carteira não mudam com o filtro, somente as duas listas.
O formulário de transações tem um seletor próprio de Tipo, independente do filtro da
legenda: ele oferece somente os ativos cadastrados do tipo escolhido. Trocar o tipo
limpa a seleção anterior de ativo; tipos sem ativos mostram um aviso e impedem salvar. O filtro
permanece ao atualizar/salvar registros durante a sessão e é limpo ao sair do admin.
Esta alteração não exige migração de banco.

### Data da transação

O formulário de transações tem **Data da transação**, obrigatória, com o calendário
nativo do navegador. Ao iniciar uma inclusão, assume a data atual no horário de
Brasília; o usuário pode escolher outra data. Na edição, é carregada a data persistida.

O campo `transaction_date` guarda apenas `AAAA-MM-DD`, separado da data/hora de criação
(`created_at`) e de última atualização (`updated_at`). O histórico exibe `DD/MM/AAAA`,
sem conversão de fuso, e ordena primeiro pela data da transação, da mais recente para a
mais antiga, usando data de cadastro como desempate. Datas passadas e futuras são aceitas.

A API e o banco rejeitam datas inexistentes. Registros anteriores à migração ficam
com data da transação não informada, sem inventar uma data a partir do cadastro. Ao
editar um desses registros, é necessário selecionar sua data antes de salvar.

### Aplicação no site existente

Se já aplicou **0001 a 0007**, aplique **apenas 0008**, uma única vez:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0008_asset_subtypes.sql
npx wrangler deploy
```

A migração converte as classificações antigas: Ação/FII/BDR viram Renda Variável com
seus respectivos subtipos; Renda Fixa vira Renda Fixa/Outro, pois sua modalidade não
era informada; Outro continua Outro. IDs, saldos, valores de mercado, datas, revisões
e histórico são preservados. As tabelas financeiras são reconstruídas com as novas
validações, incluindo a chave estrangeira composta por ativo, nome, tipo e subtipo.

Se faltam migrações, aplique apenas as pendentes na ordem 0001 → 0002 → 0003 → 0004 → 0005 → 0006 → 0007 → 0008.
**Não reaplique as migrações antigas após atualizar**, pois elas podem recriar triggers
obsoletos. Para um banco totalmente novo, `schema.sql` já contém o modelo atual completo;
nesse caso não aplique as migrações depois.

Para testar localmente, use `--local` no lugar de `--remote`, configure `ADMIN_PASSWORD`
em `.dev.vars` e execute `npx wrangler dev`. Nunca publique credenciais como assets.

Testes (Node 24+, usando SQLite real em memória): `node --test tests/*.test.mjs`.

## Cartão de Crédito

A área **Cartão de Crédito** usa a mesma autenticação do admin e mantém os dados no D1,
separados do XML público e das tabelas de investimentos.

- **Incluir grupo:** nome obrigatório de até 30 caracteres. A comparação ignora
  maiúsculas/minúsculas, inclusive em nomes acentuados, para impedir duplicatas. Abaixo
  do formulário aparece a lista atual; **Editar** carrega o grupo no mesmo formulário.
- **Incluir período:** mês, ano, data inicial e data final. Existe apenas uma fatura por
  mês/ano e períodos não podem se sobrepor. As datas usam calendário e são exibidas em
  DD/MM/AAAA. A lista de períodos cadastrados aparece abaixo do formulário, com **Editar**.
- **Incluir transação:** data, nome (até 120 caracteres), valor de cada parcela, grupo e
  pagamento. À vista grava 1/1. À prazo exige parcela atual e quantidade total.
- **Importar transações:** recebe uma fatura em PDF, faz a leitura e o OCR em português
  no próprio navegador e apresenta uma conferência editável antes de salvar. O PDF não
  é enviado ao servidor. Cada lançamento selecionado exige grupo e pode ter data, nome,
  valor e parcela corrigidos. Pagamentos e créditos reconhecidos ficam desmarcados.
- **Exibir gastos:** seleciona a fatura por mês/ano, apresenta pizza com o total por grupo
  e lista as transações, forma de pagamento e posição da parcela.

O valor de uma compra parcelada é interpretado como **valor de cada parcela**. Uma compra
na parcela atual 5 de 10 cria as parcelas 5, 6, 7, 8, 9 e 10; as cinco posteriores recebem
uma data nos meses seguintes. Para datas no fim do mês, usa-se o último dia válido do mês
seguinte (31/01 → 28/02 ou 29/02). O mesmo envio pode ser repetido sem duplicar parcelas.

O encaixe em fatura compara `transaction_date` com `start_date`/`end_date`, incluindo as
duas extremidades. Se o período ainda não existe, a parcela fica sem fatura; ao criar o
período compatível, ela é associada automaticamente. Períodos não podem se sobrepor para
que cada transação pertença a no máximo uma fatura.

Ao editar um período, todas as transações são reavaliadas: registros que saíram do
intervalo são desassociados, e os que passaram a pertencer ao novo intervalo são
encaixados automaticamente. Grupo e período usam revisão de registro para impedir que
uma tela desatualizada sobrescreva uma edição mais recente. **Cancelar edição** limpa o
formulário sem alterar o banco.

### Banco do Cartão de Crédito

Após aplicar as migrações de Finanças até 0008, execute uma vez:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0009_credit_card.sql
npx wrangler deploy
```

A migração cria `credit_card_groups`, `credit_card_periods` e
`credit_card_transactions`, com chaves estrangeiras, índices, validações e triggers de
encaixe. Para banco totalmente novo, `schema.sql` já contém tudo e não exige migrações.

Para habilitar as listas editáveis após aplicar 0009, execute uma vez:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0010_credit_card_edit.sql
npx wrangler deploy
```

A migração 0010 preserva grupos, períodos e transações existentes.

Para habilitar a importação de PDFs, execute uma vez:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0011_credit_card_import.sql
npx wrangler deploy
```

A migração 0011 cria o histórico de arquivos e linhas importadas e os metadados usados
para distinguir a data original da compra da fatura de cobrança. O hash SHA-256 impede
reimportar o mesmo PDF. Parcelas futuras ficam marcadas como previstas; quando a parcela
aparece em outra fatura, ela confirma o registro previsto em vez de criar uma duplicata.

O leitor aceita PDFs de até 15 MB e 30 páginas. PDF.js 6.3.289, Tesseract.js 7.0.0 e o
modelo de português ficam versionados em `vendor/`, de modo que o navegador não envie o
arquivo ou seu conteúdo a CDNs e serviços externos.

Para habilitar **Editar** e **Excluir** na lista abaixo de **Incluir transação**, execute:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0012_credit_card_transaction_edit.sql
npx wrangler deploy
```

A migração 0012 adiciona revisão, última atualização e exclusão lógica às transações. A
lista é ordenada pela data/hora de inclusão. A exclusão retira o registro das listas e dos
gráficos sem apagar a referência histórica de uma importação em PDF.

Para garantir o encaixe das parcelas importadas nas próximas faturas, execute:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0013_credit_card_future_periods.sql
npx wrangler deploy
```

A migração 0013 registra mês e ano de cobrança em cada parcela importada. Assim, uma
parcela futura é associada à competência correta mesmo quando as datas de fechamento
variam de uma fatura para outra.

Se já existiam períodos futuros no momento da importação, aplique também a correção de
competência:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0014_credit_card_installment_competence.sql
npx wrangler deploy
```

A migração 0014 move as parcelas já importadas para a fatura correspondente ao mês e
ano de cobrança. As novas importações passam a fazer esse encaixe imediatamente.

Se uma importação anterior deixou a parcela confirmada ao lado da previsão antiga,
execute a limpeza de duplicidades:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0015_credit_card_remove_duplicate_projections.sql
npx wrangler deploy
```

A migração 0015 faz exclusão lógica apenas de previsões que correspondem a uma parcela
confirmada pelos campos da compra e pelo nome-base. Valores divergentes são preservados
para conferência manual.

Para permitir ativos com o mesmo nome e classificação, mas siglas diferentes, aplique:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0018_finance_asset_identity.sql
```

A migração 0018 inclui a sigla na identidade única do ativo e preserva saldos,
transações, datas e revisões existentes.

Para identificar o proprietário de ativos e transações, aplique depois:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0019_finance_owner.sql
```

Os registros anteriores recebem `Ale`. Novos registros e importações exigem a escolha
entre `Ale` e `Ana`.

Para permitir que Ale e Ana tenham o mesmo ativo sem uma importação substituir a
carteira do outro proprietário, aplique:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0020_finance_owner_identity.sql
```

A migração 0020 preserva os registros e transações existentes e passa a incluir o
proprietário na identidade única do ativo. Se uma importação feita antes desta correção
trocou ativos do Ale para Ana, reaplique o extrato do Ale uma vez após a migração.

Para atualizar a quantidade e recalcular o valor sem sobrescrever o preço médio cadastrado em Renda Variável,
aplique uma vez após a 0020:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0021_finance_independent_import_totals.sql
```

A migração 0021 preserva ativos e transações e permite recalcular o valor pela
quantidade e pelo valor atual, independentemente do preço médio.

Para cadastrar as datas de entrada e retirada dos ativos de Renda Fixa, aplique uma
vez após a 0021:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0022_finance_fixed_income_dates.sql
```

A migração 0022 preserva os registros existentes. As datas são opcionais, mas a data
de retirada, quando informada, exige uma data de entrada igual ou anterior.

Para marcar os ativos disponíveis para compor a entrada de um imóvel, aplique uma
vez após a 0022:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0023_finance_property_entry_availability.sql
```

A migração 0023 preserva todos os registros existentes e inicia o novo atributo
desmarcado (`false`).

Para criar a área Gastos Mensais, aplique uma vez após a 0023:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0024_monthly_expenses.sql
```

A migração cria os grupos, os gastos recorrentes e a seleção dos gastos por mês e ano.

Para cadastrar rendas no módulo Gastos Mensais, aplique uma vez após a 0024:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0025_monthly_income.sql
```

Para registrar data de pagamento e liquidação dos gastos, aplique uma vez após a 0025:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0026_monthly_expense_settlement.sql
```

Para associar cada renda a uma competência mensal, aplique uma vez após a 0026:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0027_monthly_income_period.sql
```

As rendas já cadastradas são preservadas. Edite-as para informar mês e ano e incluí-las
nos totais da competência correspondente.

Para controlar a liquidação individualmente em cada competência, aplique após a 0027:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0028_monthly_entry_settlement.sql
```

Para permitir desconsiderar gastos individualmente em cada mês, aplique após a 0028:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0029_monthly_entry_disregarded.sql
```

Para cadastrar apenas o dia recorrente de pagamento e montar a data conforme a
competência selecionada, aplique após a 0029:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0030_monthly_expense_payment_day.sql
```

Para permitir a importação de créditos e reembolsos negativos no Cartão de Crédito:

```bash
npx wrangler d1 execute criamundo-content --remote --file=migrations/0031_credit_card_refunds.sql
```

A migração preserva os gastos existentes, extraindo o dia das datas já cadastradas.

Para cadastrar categorias e lembretes, aplique após a 0031:

```bash
npx wrangler d1 execute criamundo-content --remote --file=migrations/0032_reminders.sql
```

Para habilitar o módulo Mercado, com catálogo de itens e listas de compras, aplique depois da 0032:

```bash
npx wrangler d1 execute criamundo-content --remote --file=migrations/0033_market.sql
```

### Preço mínimo de 52 semanas (0034)

Em Investimentos, “Importar preços mínimos” consulta o indicador “Min. 52 semanas”
no Status Invest e salva os valores na coluna “Valor Mín.”, antes do preço médio.
DCRA11 usa a página de Fiagros. Consultas sem resultado preservam os valores salvos.
O mínimo é informativo e não altera saldo, preço médio, preço atual ou DY.
Antes de publicar esta versão, aplique a migração:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0034_finance_minimum_price.sql
```

### Gastos recorrentes e valores por mês (0041)

Para que os gastos cadastrados apareçam automaticamente em todas as competências e
possam ter um valor diferente em um mês específico, aplique:

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0041_monthly_expense_recurring_values.sql
```

Os valores atuais são preservados como padrão recorrente. Uma alteração feita em
**Gerenciar Gastos** passa a valer somente para o mês e o ano selecionados.

### Radar da carteira (0042 e 0043)

Em banco existente, aplique a 0042 se ainda faltar e depois a 0043 uma única vez antes de publicar. Em banco novo, schema.sql já inclui as tabelas.

```sh
npx wrangler d1 execute criamundo-content --remote --file=migrations/0042_finance_radar.sql
npx wrangler d1 execute criamundo-content --remote --file=migrations/0043_finance_radar_directions.sql
```

Cadastre os segredos no Worker correspondente. Use o painel Cloudflare ou os comandos interativos abaixo, apenas para os serviços contratados. Mantenha as chaves fora do repositório.

```sh
npx wrangler secret put FINTAY_API_KEY
```

- FINTAY_API_KEY é a chave para cotações e comunicados. Confira em /v1/live/quotes se seu plano cobre as siglas de ações e FIIs. O Worker envia lotes de até 20 siglas a cada hora. Com 40 siglas e 22 dias úteis, são 396 consultas automáticas de preços. Cada consulta manual também consome cota. Falhas e siglas ausentes aparecem no painel.
- A cada hora, o Worker consulta até seis páginas de 200 comunicados da CVM via Fintay (relevância 2 ou 3) e as últimas 100 notícias do Capital Agora (https://capitalagora.com.br/api). Filtra as publicações por sigla, guarda até cinco de cada fonte por ativo por até 30 dias e exibe o link original quando disponível. A cobertura depende dos documentos indexados e das siglas marcadas pelos veículos.
- O radar mantém o primeiro fechamento anterior válido informado pela fonte para cada ativo e pregão. Quando muda o pregão, aguarda o novo fechamento de referência para calcular a variação e emitir alertas.
- Alertas de alta ou queda de pelo menos 5% em relação ao fechamento anterior usam RESEND_API_KEY e AUTH_EMAIL_FROM. O destinatário padrão é o e-mail de autenticação. FINANCE_ALERT_EMAIL permite substituí-lo. A chave de idempotência usa direção, data do pregão e sigla. Em falha, o próximo ciclo tenta novamente no mesmo dia. Só há disparo para cotações do pregão de hoje. Oscilações entre leituras podem passar despercebidas.
- A brapi é opcional. Com Fintay configurada, o Worker só usa BRAPI_TOKEN para proventos e notícias se BRAPI_PAID=true. Para desativar apenas as notícias Pro, defina BRAPI_NEWS=false. Sem Fintay, o modo legado com BRAPI_TOKEN consulta também preços em lotes de dez. Os valores cadastrados são preservados sem dados válidos.
- Publique o Worker com o agendamento de wrangler.jsonc. Em Investimentos → Visão geral → Radar da carteira, confira a última consulta e as pendências. Atualizar carteira executa uma consulta imediata com intervalo mínimo de dois minutos. O cron roda de segunda a sexta das 10h às 18h em Brasília, a cada hora, inclusive com o painel fechado. O radar pula fins de semana e feriados da B3 antes de consultar os provedores. O Worker verifica diariamente o [calendário da B3](https://www.b3.com.br/pt_br/solucoes/plataformas/puma-trading-system/para-participantes-e-traders/calendario-de-negociacao/feriados/) nos dias de semana e salva o ano vigente no D1. Em falha, mantém a última versão válida do ano ou calcula os feriados tradicionais e a abertura de Cinzas às 13h. A consulta manual continua disponível em dias sem pregão.

#### Rico via Pluggy Passport — Ale e Ana

A [cobertura da Pluggy](https://docs.pluggy.ai/en/docs/open-finance/investments) inclui ações e FIIs da Rico Investimentos (Open Finance, 605). Cada titular deve fazer a própria autorização. O [guia do Passport](https://passport.pluggy.ai/api-guide) limita o acesso gratuito à consulta dos próprios dados. Para consultar posições de terceiros, confirme o plano pago e a autorização necessária antes de habilitar o painel compartilhado.

1. Cada titular entra no [Passport](https://passport.pluggy.ai/) com sua própria conta, abre a Carteira e conecta a Rico Investimentos. Selecione o compartilhamento de investimentos e conclua a autorização na Rico. Confira os ativos sincronizados.
2. Em **Acesso via API**, confirme o CPF se solicitado. Crie ou escolha um time pessoal do qual seja proprietário. Selecione a conexão da Rico, clique em **Criar acesso** e guarde o Client ID e o Client Secret em um gerenciador de senhas. O segredo aparece uma única vez.
3. Em **Conexões na API**, quando a Rico estiver disponível, copie o **itemId** exibido abaixo da instituição. Cada titular deve ter seu próprio conjunto de três valores.
4. Em Cloudflare → Workers & Pages → Worker do site → Settings → Variables and Secrets, cadastre os valores com o tipo **Secret**. Alternativamente, na pasta do projeto, use um comando por valor e cole o dado no prompt do Wrangler. Confira o titular antes de salvar.

```sh
npx wrangler secret put PLUGGY_CLIENT_ID_ALE
npx wrangler secret put PLUGGY_CLIENT_SECRET_ALE
npx wrangler secret put PLUGGY_ITEM_ALE

npx wrangler secret put PLUGGY_CLIENT_ID_ANA
npx wrangler secret put PLUGGY_CLIENT_SECRET_ANA
npx wrangler secret put PLUGGY_ITEM_ANA
```

5. Com a versão atual publicada, abra **Investimentos → Visão geral → Radar da carteira → Atualizar carteira**. Confira cada titular e as quantidades na Rico. O botão consulta os dados disponíveis na Pluggy para ambos os titulares configurados. O filtro de proprietário controla a exibição. A consulta automática de posições ocorre a cada hora durante o agendamento do Worker.

Cada titular usa autenticação independente. O radar ignora as variáveis antigas sem sufixo e bloqueia Client ID ou itemId repetido entre os titulares. Uma conexão incompleta ou indisponível não impede a consulta da outra.

Na Pluggy, conecte uma conta autorizada com acesso a investimentos por titular. A conexão deve representar a posição completa desse titular. A consulta lê os dados disponíveis na instituição e atualiza apenas quantidades positivas, inteiras e recentes de ações e FIIs já cadastrados, por sigla exata e proprietário. Revise siglas ausentes, duplicadas, novas ou zeradas. Preços médios ficam no cadastro. Acesso direto à posição individual da B3 exige integração empresarial e consentimento.
