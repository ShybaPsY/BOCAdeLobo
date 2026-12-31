# BOCAdeLobo

Sistema de juiz para competições de programação no formato ICPC / Maratona de
Programação. Faz o que o BOCA faz, com uma interface moderna e em tempo real, e
com o sistema de balões por questão acertada integrado ao fluxo da equipe de
apoio.

![Placar ao vivo de uma competição de exemplo](docs/imagens/placar.png)

Feito em TypeScript: Next.js na tela, Fastify na API e PostgreSQL como banco,
fila de julgamento e canal de eventos. Cada submissão roda em um container
próprio, sem rede e com limites de tempo e memória. O porquê de cada escolha está
em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

<details>
<summary>Mais telas: julgamento e balões</summary>

![Fila de julgamento com o código do time e o veredito sugerido](docs/imagens/julgamento.png)

![Painel de balões da equipe de apoio](docs/imagens/baloes.png)

</details>

## O que ele faz

**Para os times**

- Envio de solução com confirmação (o arquivo errado custa 20 minutos de penalidade)
- Detecção automática da linguagem pela extensão do arquivo
- Histórico de submissões com veredito, tempo de execução e nota do juiz
- Conversa privada com a organização para tirar dúvidas de enunciado
- Fila de impressão
- Os balões conquistados, com a cor de cada problema
- Cronômetro que segue o relógio do **servidor**, não o da máquina do time

**Para os juízes**

- Fila de julgamento com o código-fonte lado a lado
- Veredito sugerido pelo autojudge, confirmável com um clique ou com `Enter`
- Todos os vereditos do BOCA, mais memória e saída excedidas
- Conversa com os times para tirar dúvidas, com aviso sonoro de pergunta nova
- Mensagem que a organização inicia: para um time específico ou para todos
- Publicar uma conversa como aviso geral quando a dúvida vale para todos
- Rejulgamento em massa (caso de teste corrigido no meio da prova)
- Trilha de auditoria de cada decisão

**Para a equipe de apoio**

- Painel de balões em três colunas: a entregar → em rota → entregues
- Aviso sonoro quando cai um balão novo (a equipe costuma ficar em outra sala)
- Sala e lugar de cada time, cor do problema e destaque de primeiro a resolver
- Alerta de balão esperando há muito tempo
- Fila de impressão com o arquivo pronto para abrir

**Para a organização**

- Competição, problemas, casos de teste, enunciados em PDF, times e linguagens
- **Pausar e retomar a prova** (alarme, queda de energia): o cronômetro para para
  todos e o tempo parado é descontado do fim
- **Encerrar antes da hora** e reabrir, sem mexer na duração nem no placar
- Ver e trocar a senha de qualquer time, uma a uma ou todas de uma vez
- Inscrição de times por seleção (um a um, em lote ou todos), com a seleção
  sobrevivendo à troca de página
- Editar problema já criado (limite de tempo, memória, cor, comparação) e dados
  do time (nome, instituição, sala, lugar, fora de competição)
- Apagar competição inteira, com confirmação pelo nome e limpeza dos arquivos
- Congelamento do placar e modo "telão" com rolagem automática
- Monitoramento dos autojudges: julgando, desabilitado, desligado ou caído —
  com vaga fixa, para reiniciar não encher o painel de linhas mortas
- Central de notificações: histórico em ordem de chegada, som e aviso do
  sistema operacional mesmo com a aba em segundo plano
- Backup completo e exportação do resultado em JSON e CSV
- Script de ensaio geral para rodar na véspera

## Linguagens

As cinco da Maratona de Programação: **C, C++, Java, Python 3 e Kotlin**. A
tabela de linguagens é editável pelo painel — dá para acrescentar, ajustar
parâmetros de compilação ou desabilitar sem mexer no código.

## Subindo o sistema pela primeira vez

**Requisitos:** uma máquina **Linux** com Docker e Docker Compose v2
(`docker compose version` tem que responder), internet durante o build e
**~6 GB de disco livre** (só a imagem dos compiladores tem ~1,5 GB). Rode como
um usuário que pode falar com o Docker (no grupo `docker`, ou use `sudo` em
todos os comandos).

> **Por que Linux:** o autojudge cria containers pelo daemon do host e monta o
> diretório de trabalho pelo mesmo caminho dos dois lados. No Docker Desktop
> (macOS/Windows) esse caminho não é o mesmo, e o julgamento falha.

### Passo 1 — Baixar o código

```bash
git clone https://github.com/ShybaPsY/BOCAdeLobo.git
cd BOCAdeLobo
```

### Passo 2 — Criar o `.env` com os segredos

```bash
cp .env.example .env
```

Abra o `.env` e preencha os **quatro** valores em branco (o sistema recusa subir
sem eles). Gere os três primeiros com `openssl rand -hex 32`:

| Variável | Para quê |
| --- | --- |
| `POSTGRES_PASSWORD` | senha do banco |
| `SESSION_SECRET` | assina o cookie de sessão (mínimo 32 caracteres) |
| `JUDGE_TOKEN` | segredo entre a API e os autojudges |
| `ADMIN_PASSWORD` | senha do administrador que o passo 5 vai criar |

Duas que talvez você precise ajustar:

- **`PUBLIC_PORT`** — o padrão é `80`. Se a porta 80 já estiver ocupada na
  máquina, o `up` falha com *port is already allocated*; ponha `8080` e o
  sistema passa a responder em `http://localhost:8080`.
- **`PUBLIC_URL`** — o endereço pelo qual os times vão acessar. Numa
  apresentação em uma máquina só, deixe `http://localhost`.

### Passo 3 — Construir a imagem dos compiladores

```bash
docker compose --profile build-only build sandbox
```

**Não pule este passo.** É a imagem onde as submissões de fato rodam (C, C++,
Java, Python e Kotlin). Ela fica num perfil separado porque não é um serviço, e
**`docker compose build` sozinho não a constrói** — sem ela o sistema sobe
inteiro e só falha na hora de julgar a primeira submissão.

São ~1,5 GB e leva de 5 a 15 minutos na primeira vez, dependendo da rede. O
Kotlin é baixado do GitHub; se a rede da faculdade bloquear, o resto funciona e
basta desabilitar o Kotlin no painel depois.

### Passo 4 — Construir e subir o sistema

```bash
docker compose build
docker compose up -d
```

Acompanhe até todos ficarem de pé:

```bash
docker compose ps
```

Você deve ver `db`, `api`, `web`, `proxy` e **dois** `judge` (o padrão de
`JUDGE_REPLICAS`). O `api` demora até ~40 s para ficar `healthy` — ele aplica as
migrações do banco antes de subir.

### Passo 5 — Criar as linguagens e o administrador

```bash
docker compose exec api node_modules/.bin/tsx prisma/seed.ts
```

Isso cria as cinco linguagens da Maratona, o usuário administrador (com a senha
do `ADMIN_PASSWORD`) e uma competição de treino **desativada**, pronta para você
editar. Pode rodar de novo sem medo: não duplica nada.

### Passo 6 — Conferir que está tudo no ar

```bash
curl http://localhost/health          # tem que responder: ok
docker compose logs --tail=20 judge   # tem que aparecer "Registrado na API"
```

Abra `http://localhost` no navegador — cai na tela de login. Entre com `admin` e
a senha do `ADMIN_PASSWORD`. **Troque a senha no primeiro acesso**; o sistema
avisa até você trocar.

Em **Direção → Autojudges** você deve ver `autojudge-01` e `autojudge-02` em
verde, com as versões dos compiladores. Se aparecer *"Imagem de sandbox não
encontrada"*, o passo 3 foi pulado.

### Passo 7 — Provar que o sistema julga de verdade

Este é o teste que vale: ele dirige o sistema inteiro pela API — cria uma
competição, problemas com casos de teste, times, envia soluções que devem dar
cada veredito (aceito, resposta errada, tempo excedido, erro de compilação),
espera o autojudge, confere o placar e a fila de balões.

```bash
ADMIN_PASS="a-senha-que-voce-pos-no-.env" node scripts/ensaio.mjs
```

Precisa de Node 18 ou mais novo na máquina (`node --version`). Se você trocou a
porta: `BASE=http://localhost:8080 ADMIN_PASS=... node scripts/ensaio.mjs`.

Se terminar sem falhas, a cadeia inteira está funcionando: API, fila, autojudge,
compiladores, vereditos, placar, balões e backup.

No fim ele **desativa** a competição de ensaio e mantém os dados, para você
conferir o resultado no painel e apagar quando quiser. Com `MANTER=1` ela fica
**ativa** — é assim que se demonstra o sistema com dados de verdade na tela:

```bash
MANTER=1 ADMIN_PASS="..." node scripts/ensaio.mjs
```

Depois disso, abra o placar e o painel de balões: as submissões do ensaio já
estão lá, julgadas.

### Se algo der errado

| Sintoma | Causa provável |
| --- | --- |
| `port is already allocated` | a porta 80 está ocupada — use `PUBLIC_PORT=8080` no `.env` |
| `required variable SESSION_SECRET is missing` | faltou preencher os segredos no `.env` (passo 2) |
| Painel diz "Imagem de sandbox não encontrada" | o passo 3 foi pulado |
| Autojudges vermelhos, tudo o mais no ar | `docker compose logs judge` — quase sempre é acesso ao `/var/run/docker.sock` |
| `permission denied` no Docker | seu usuário não está no grupo `docker`; use `sudo` |
| Submissão fica "na fila" para sempre | nenhum autojudge habilitado: veja **Direção → Autojudges** |

Para começar do zero (**apaga o banco e os arquivos**):

```bash
docker compose down -v
```

### Comandos do dia a dia

```bash
docker compose logs -f api          # acompanhar a API
docker compose restart judge        # reiniciar os autojudges
docker compose up -d --scale judge=4  # mais autojudges, com o sistema no ar
docker compose down                 # parar tudo, sem apagar dados
```

### Ensaio na véspera

O mesmo ensaio do passo 7 é o que você roda na véspera da prova, no hardware e
na rede de verdade — apontando para o servidor da sala:

```bash
BASE=http://192.168.1.10 ADMIN_USER=admin ADMIN_PASS=... node scripts/ensaio.mjs
```

Ele cria a própria competição de ensaio e a desativa no fim. Não encosta na
competição de verdade — mas repare que ele **ativa** a de ensaio enquanto roda,
então não o execute com a prova em andamento.

## Documentação

| Documento | Para quê |
| --- | --- |
| [docs/COMO-FUNCIONA-UM-JUIZ.md](docs/COMO-FUNCIONA-UM-JUIZ.md) | O que um juiz de maratona faz e por quê — leia primeiro se nunca operou um |
| [docs/OPERACAO.md](docs/OPERACAO.md) | Runbook do dia da prova, com o que fazer quando algo dá errado |
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | Como o sistema é montado e por que cada decisão foi tomada |

## Desenvolvimento

```bash
pnpm install
pnpm --filter @bocadelobo/shared build

# Banco para desenvolvimento
docker run -d --name bdl-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=dev -e POSTGRES_USER=dev -e POSTGRES_DB=bocadelobo \
  postgres:16-alpine

cd apps/api
export DATABASE_URL="postgresql://dev:dev@localhost:5432/bocadelobo?schema=public"
export SESSION_SECRET="qualquer-coisa-com-32-caracteres-ou-mais"
export JUDGE_TOKEN="token-de-desenvolvimento"
pnpm db:migrate && pnpm db:seed && pnpm dev

# Em outro terminal
cd apps/web && pnpm dev
```

### Testes

```bash
pnpm test        # todos os pacotes
pnpm typecheck   # verificação de tipos
```

Os testes da API precisam de um PostgreSQL acessível; aponte
`TEST_DATABASE_URL` para ele. Os testes do autojudge compilam e executam
programas C de verdade, com o `boxrun` compilado na hora.

## Estrutura

```
packages/shared     Regras puras: pontuação ICPC, vereditos, comparação de saída
apps/api            API Fastify: autenticação, submissões, julgamento, placar
apps/judge          Autojudge: reivindica da fila e executa na sandbox
apps/web            Interface Next.js
docker/sandbox      Imagem com os compiladores e o executor boxrun
scripts/ensaio.mjs  Ensaio geral / teste de fumaça
```

## Licença

[MIT](LICENSE). Projeto independente, sem ligação com o BOCA oficial.
