# Arquitetura

## Visão geral

```
                        ┌──────────────┐
   times, juízes,       │    nginx     │   porta 80, entrada única
   equipe de apoio ────▶│              │
                        └──────┬───────┘
                        ┌──────┴───────┐
                        │              │
                  ┌─────▼─────┐  ┌─────▼──────┐
                  │  Next.js  │  │  Fastify   │
                  │ interface │  │    API     │
                  └───────────┘  └─────┬──────┘
                                       │
                              ┌────────▼────────┐
                              │   PostgreSQL    │
                              │ dados + fila +  │
                              │ LISTEN/NOTIFY   │
                              └────────┬────────┘
                                       │ HTTP (token)
                              ┌────────▼────────┐
                              │   autojudges    │
                              │   (N réplicas)  │
                              └────────┬────────┘
                                       │ docker run
                              ┌────────▼────────┐
                              │ sandbox isolada │  1 container por submissão
                              │  (boxrun + gcc, │  sem rede, cgroups, rlimits
                              │  g++, JVM, py)  │
                              └─────────────────┘
```

## Decisões e o porquê

### Só PostgreSQL, sem Redis

A fila de julgamento é uma tabela com `FOR UPDATE SKIP LOCKED`; os eventos em
tempo real usam `LISTEN/NOTIFY`. Nenhum dos dois precisa de um broker externo.

**Por quê:** cada serviço a mais é mais uma coisa que pode falhar no dia da
prova, e a fila de uma competição tem no máximo alguns milhares de itens — bem
dentro do que o Postgres resolve sem esforço. Menos peças, menos motivos para
alguém precisar depurar às duas da manhã.

### Autojudges falam com a API por HTTP, não com o banco

O autojudge pede trabalho, baixa os arquivos e devolve o resultado — tudo por
HTTP autenticado com um token compartilhado.

**Por quê:** permite rodar autojudges em outras máquinas da sala sem expor o
PostgreSQL na rede, e mantém a lógica de negócio num lugar só. É o mesmo
desenho do DOMjudge.

### Um container por submissão, um `docker exec` por caso de teste

Subir um container leva de 200 a 500 ms. Um problema com 40 casos de teste
gastaria 20 segundos só de sobrecarga. Com um container por submissão e
`docker exec` por caso (poucos milissegundos), o julgamento pode parar no
primeiro caso que falha — como manda o ICPC — sem pagar esse preço.

### Duas camadas de isolamento

| Camada | Responsabilidade |
| --- | --- |
| Container | Sem rede, sem capacidades, `no-new-privileges`, raiz somente leitura, sem swap, limite de memória, `--pids-limit`, usuário sem privilégio |
| `boxrun` | Limites por execução (CPU, relógio, espaço de endereçamento, tamanho de saída, processos), medição de tempo e pico de memória, varredura do grupo de processos ao final |

As duas são necessárias. Um teste com *fork bomb* durante o desenvolvimento
mostrou que `RLIMIT_NPROC` não basta: ele conta processos **por usuário**, não
por execução, e órfãos sobrevivem ao fim do processo direto. Quem contém esse
caso é o `--pids-limit` do container; a varredura do `boxrun` garante que o
próximo caso de teste comece com a casa vazia.

### Sessões opacas em vez de JWT

O cookie carrega 32 bytes aleatórios; o banco guarda o hash.

**Por quê:** dá para revogar na hora — time que deixou a sessão aberta, senha
trocada, usuário desativado. Um JWT válido continuaria valendo até expirar.

### Senha com `scrypt` da biblioteca padrão do Node

Sem `argon2` nem `bcrypt`.

**Por quê:** os dois exigem compilação nativa ou binário pré-compilado. O
sistema precisa instalar sem surpresa numa máquina de faculdade, possivelmente
sem internet. O `scrypt` vem no Node, é memory-hard e é suficiente para o
tamanho do problema (algumas centenas de logins).

### Tempo de CPU decide o limite; relógio é rede de proteção

O limite principal é tempo de CPU, que não sofre com a carga da máquina. Existe
também um limite de relógio, mais folgado, para pegar programa que dorme ou
fica esperando entrada que não vem.

Cada submissão recebe um núcleo fixo (`--cpus=1`) para o tempo ser reproduzível
entre times.

### Memória: cgroup, `RLIMIT_AS` e pico de RSS

Linguagens compiladas recebem `RLIMIT_AS` no limite do problema. A JVM não:
ela reserva memória virtual muito acima do heap real, e `RLIMIT_AS` a mataria
na largada. Para Java e Kotlin, o controle vem do `-Xmx` mais o limite do
cgroup, e o veredito de memória excedida é decidido comparando o **pico de
RSS** com o limite do problema mais a folga configurada por linguagem.

### O congelamento é aplicado no servidor

O placar congelado nem é calculado com os dados novos. Um time não descobre a
classificação real inspecionando as requisições do navegador.

### WebSocket carrega notificação, não dados

O socket avisa "algo mudou"; o cliente busca pela API REST.

**Por quê:** a autorização fica num lugar só. Se os dados viessem pelo socket,
haveria um segundo caminho para o veredito congelado vazar. Se o socket cair,
as telas voltam a buscar por tempo — nunca congelam.

### O dono da conversa é sempre o time, não quem escreveu primeiro

A organização pode iniciar uma conversa direcionada a um time. Mesmo assim o
`authorId` aponta para o **time**, não para o professor: é o time quem precisa
ver a conversa na própria caixa e poder responder. Quem começou fica registrado
em `openedByStaff`, e a primeira mensagem carrega `fromStaff: true`, então a
transcrição continua honesta.

### Dúvidas são conversa, e a permissão de responder vem da API

Uma dúvida de enunciado raramente se resolve numa única troca, então a
conversa tem ida e volta em vez de pergunta-e-resposta. Quem pode escrever em
cada conversa é decidido **na API** (campo `canReply`), não na tela: um time
que abre um aviso geral não é dono daquela conversa e não pode responder nela.
Mostrar a caixa de texto e devolver 403 no envio seria pior do que não mostrar.

### A interface é um placar de estádio, não um painel administrativo

Neutros quentes (carvão e papel-osso) em vez do cinza-azulado de dashboard,
tipografia condensada para números e títulos, cantos retos, e hierarquia feita
de réguas e blocos em vez de cartões arredondados com sombra.

A regra que sustenta o resto: **cor com saturação pertence aos dados**. Verde é
acerto, ouro é primeiro a resolver, vermelho é erro, âmbar é pendente. O botão
primário é tinta sólida, não uma pílula colorida — assim a única coisa berrante
na tela é a informação que decide a competição.

Dois temas: *arquibancada* (escuro, padrão) e *papel* (claro), porque auditório
com projetor fraco ou muita luz natural come o tema escuro e o placar precisa
ser legível do fundo da sala. A escolha fica no navegador de quem opera — cada
tela da competição pode querer uma coisa.

As três fontes (Barlow, Barlow Condensed, JetBrains Mono) são **empacotadas no
projeto**, não vindas de CDN, pela mesma razão de sempre: o servidor da
competição pode estar sem internet.

### O cronômetro segue o relógio do servidor

A resposta de `/auth/me` traz o horário do servidor; o cliente guarda a
diferença em relação ao próprio relógio e a aplica a cada segundo. A máquina da
sala pode estar com a hora errada; o tempo oficial é um só.

## Estrutura do código

```
packages/shared/          Regras puras, sem I/O — a parte mais testada
  scoreboard.ts             Pontuação ICPC, desempate, congelamento
  checker.ts                Comparação de saída (exata, tokens, ponto flutuante)
  contest-time.ts           Fases da competição e conversão de tempo
  languages.ts              Linguagens padrão e detecção de classe principal
  verdicts.ts / roles.ts    Vereditos e perfis

apps/api/
  prisma/schema.prisma      Modelo de dados
  src/routes/               Rotas por área
  src/services/             Regras de negócio e barramento de eventos
  src/lib/                  Armazenamento, senha, auditoria, erros

apps/judge/
  src/judge.ts              Orquestração do julgamento
  src/sandbox.ts            Tradução do resultado em veredito (pura, testada)
  src/docker.ts             Camada fina sobre o CLI do Docker
  src/shell.ts              Divisão de comando sem shell (sem injeção)

apps/web/                   Next.js, telas por perfil
docker/sandbox/boxrun.c     Executor com limites
```

## O que é testado, e por quê

| Área | Tipo | O que cobre |
| --- | --- | --- |
| Pontuação | Unitário | Penalidade, desempate, congelamento, primeiro a resolver, empates |
| Comparação de saída | Unitário | Espaços, CRLF, tokens, tolerância numérica, erro de apresentação |
| Tradução de veredito | Unitário | Cada estado do `boxrun` vira o veredito certo |
| Fluxo da competição | Integração (Postgres real) | Submissão, autojudge, julgamento, placar, balões, permissões |
| Dúvidas | Integração (Postgres real) | Privacidade entre times, conversa nos dois sentidos, mensagem direcionada, publicação como aviso |
| Julgamento | Integração (compilação real) | AC, WA, TLE, MLE, saída excedida, erro de compilação e de execução |
| Backup | Integração (`pg_dump` real) | O pacote sai utilizável e contém o dump |
| URL do Postgres | Unitário | Tradução da URL do Prisma para o `pg_dump` |

A escolha do que testar seguiu um critério: **o que quebraria uma competição
sem ninguém perceber a tempo**. A pontuação erra em silêncio; a comparação de
saída reprova quem acertou; o backup só é usado quando já é tarde.

## Onde os defeitos foram encontrados

Três problemas reais apareceram durante o desenvolvimento e viraram testes de
regressão:

1. **Veredito não determinístico no limite de tempo.** O `RLIMIT_CPU` do kernel
   trabalha em segundos inteiros, então com um limite de 1000 ms o `SIGXCPU`
   chegava com o tempo medido exatamente igual ao limite, e a comparação "maior
   que o limite" dava falso — o mesmo programa recebia ora tempo excedido, ora
   erro de execução. Como os limites da Maratona são segundos redondos, isso
   atingiria a prova inteira. Hoje `SIGXCPU` é tempo excedido por definição.

2. **Backup quebrado.** A `DATABASE_URL` do Prisma carrega `?schema=public`, que
   o `pg_dump` rejeita. O backup só seria acionado pela primeira vez no meio da
   competição.

3. **Penalidade indevida no mesmo segundo.** Duas submissões no mesmo segundo
   eram ordenadas por identificador, o que é arbitrário: um acerto podia ser
   contabilizado depois de um erro enviado depois dele. Hoje o desempate é o
   número sequencial da submissão.
