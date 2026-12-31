# Runbook do dia da prova

Documento para consultar **durante** a competição, quando alguma coisa der
errado e você tiver dois minutos para resolver. Guarde impresso.

---

## Antes da prova

### Uma semana antes

- [ ] Subir o sistema no hardware que será usado de verdade
- [ ] Rodar `node scripts/ensaio.mjs` e corrigir tudo que ele apontar
- [ ] Conferir que as cinco linguagens compilam: o ensaio testa C++ e Python;
      envie manualmente uma solução em Java e uma em Kotlin
- [ ] Medir quanto tempo o autojudge leva para julgar com todos os problemas
      carregados e decidir quantos autojudges usar

### Um dia antes

- [ ] Cadastrar problemas, casos de teste e enunciados
- [ ] Definir a **cor do balão** de cada problema e conferir se são distinguíveis
      (evite dois tons de azul; alguém na sala pode ter daltonismo)
- [ ] Cadastrar os times em lote e **imprimir as senhas** (elas só aparecem uma vez)
- [ ] Preencher sala e lugar de cada time — é o que a equipe de balões usa
- [ ] Configurar horário de início, duração e congelamento
- [ ] Deixar a competição **inativa** até a hora
- [ ] Testar o backup e **copiar um backup para fora do servidor**
- [ ] Rodar o ensaio de novo, agora com os problemas reais

### Uma hora antes

- [ ] `docker compose ps` — todos os serviços de pé
- [ ] Painel de autojudges — todos verdes
- [ ] Abrir o placar num navegador e deixar no telão
- [ ] Ligar o backup automático (abaixo)
- [ ] Ativar a competição e conferir o horário de início na tela

### Backup automático

No servidor, com o sistema no ar:

```bash
# A cada 10 minutos durante a prova.
*/10 * * * * curl -s -X POST -b /root/.bdl-cookie http://localhost/api/backup

# Copiar para fora do servidor a cada 30 minutos.
*/30 * * * * rsync -a /var/lib/docker/volumes/bocadelobo_backups/_data/ /mnt/pendrive/bocadelobo/
```

Para gerar o cookie de sessão do administrador:

```bash
curl -s -c /root/.bdl-cookie -X POST http://localhost/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"SUA_SENHA"}'
```

Se preferir não deixar um cookie no disco, o mais simples é gerar o backup pelo
painel a cada intervalo e copiar o arquivo manualmente. Deixe **alguém
responsável por isso**, com alarme no celular.

---

## Durante a prova

### Rotina a cada 15 minutos

0. A competição está pausada sem querer? (a faixa vermelha aparece em todas as telas)
1. Painel de autojudges: todos vivos?
2. Fila de julgamento: está esvaziando? (a fila crescendo é o primeiro sinal de problema)
3. Painel de balões: nada esperando há mais de 10 minutos?
4. Dúvidas dos times: nenhuma "aguardando resposta" há muito tempo?
5. Backup: o mais recente é de menos de 15 minutos atrás?

### Quero ser avisado sem ficar olhando a tela

O sino no topo de qualquer tela guarda tudo que aconteceu, do mais recente para
o mais antigo. Ele também é o interruptor dos avisos.

Na primeira vez, abra o sino e clique em **Ligar avisos do sistema** — o
navegador pede permissão. A partir daí:

- **som** toca quando chega balão, dúvida ou aviso (não toca para submissão
  nova: numa prova cheia isso seria a cada poucos segundos);
- o número de não lidas aparece **no título da aba**, então dá para ver pela
  barra de tarefas;
- com a aba em segundo plano ou atrás de outra janela, sai a **notificação do
  sistema operacional**.

Cada perfil recebe só o que lhe diz respeito: balão e impressão para a equipe de
apoio, dúvida para quem julga, veredito e resposta para o time.

**Limite que vale saber:** o aviso só sai enquanto a aba existir. Em outra aba,
minimizada ou atrás de outra janela funciona; **com o navegador fechado, não**.
Deixe a tela aberta numa máquina da sala.

O primeiro clique na página é o que libera o som — navegador nenhum toca áudio
antes disso. Se ninguém tocar na tela depois de abrir, o primeiro aviso pode sair
mudo; clicar em qualquer lugar (ou no próprio **som**) resolve.

### Sala dos professores

Se os professores ficam numa sala separada dos times (o mais comum), deixe
**duas telas abertas** e o aviso sonoro ligado nas duas:

- **Balões** (`/staff`) — para quem leva os balões
- **Julgamento → Dúvidas dos times** (`/juiz`) — para quem responde

As duas avisam com som e mostram o número de pendências no título da aba, então
dá para trabalhar em outra coisa sem perder um balão ou uma pergunta. O som
pode ser desligado no canto de cada tela.

### A fila de julgamento está crescendo

Suba mais autojudges — funciona com o sistema no ar:

```bash
docker compose up -d --scale judge=6
```

Regra prática: `(núcleos do servidor − 2) / 2` autojudges. Cada um usa um
núcleo para a submissão mais uma folga.

Se a fila continuar crescendo, veja se um problema específico está com limite
de tempo alto demais e muitos times batendo nele.

### Quero tirar um autojudge de operação

Administração → Autojudges → desmarque **habilitado**. Ele continua registrado
e respondendo, mas para de pegar submissões. O contador do topo separa as três
coisas: **julgando** (respondendo e habilitado), **respondendo** (heartbeat) e
**registrados**.

Para ter mais autojudges não há botão — é um serviço que se registra sozinho ao
subir. No servidor, com o sistema no ar: `docker compose up -d --scale judge=6`.

Máquina desativada de vez: quando ela parar de responder, aparece o botão
**Remover** para tirá-la do painel.

### Por que aparecem autojudges em vermelho

Cada linha do painel é uma **vaga**, com um dos quatro estados:

| Estado | Cor | O que é |
| --- | --- | --- |
| julgando | verde | responde e está habilitado |
| desabilitado | amarelo | responde, mas você mandou parar de pegar trabalho |
| desligado | cinza | saiu de forma limpa (`docker compose stop`, restart) |
| sem resposta | vermelho | ficou um minuto mudo sem avisar que ia sair |

Vermelho é o único que pede ação: significa que a máquina caiu agora. Cinza é
normal — a vaga fica guardada e a mesma máquina volta para ela ao subir.

O nome da vaga é `autojudge-01`, `autojudge-02`, … A API é quem entrega o
número, então reiniciar não cria linha nova: o autojudge devolve a vaga ao sair
e a próxima subida pega o mesmo nome. Se a máquina tem nome próprio e você quer
vê-lo no painel, defina `JUDGE_HOSTNAME` no serviço — aí esse nome manda.

Sobrou lixo de testes anteriores (linhas de containers que não existem mais):
**Limpar fora do ar** apaga de uma vez tudo que não está respondendo. Quem está
no ar não é tocado.

### Um autojudge morreu

Não há urgência: as tarefas dele voltam para a fila sozinhas quando a concessão
vence (padrão: 5 minutos), e os outros autojudges assumem.

```bash
docker compose logs --tail=100 judge
docker compose restart judge
```

Se **todos** morreram, o mais provável é o Docker do host. Verifique:

```bash
docker ps
df -h            # disco cheio derruba o Docker
free -h
```

### Preciso mudar o limite de tempo de um problema

Administração → Problemas → **Editar** no problema. Dá para mudar limite de
tempo, memória, cor do balão, nome e modo de comparação da saída.

A mudança vale só para as submissões novas. Para aplicar às que já foram
julgadas, use **Rejulgar tudo** no mesmo problema — o formulário avisa quando
isso é necessário.

### Um dado do time está errado (sala, lugar, nome)

Administração → Times → **Editar** na linha do time. Sala e lugar são o que a
equipe de balões usa para achar a mesa; se vierem errados da inscrição, alguém
vai andar pelo prédio inteiro procurando.

O mesmo formulário marca um time como **fora de competição** — ele continua
aparecendo no placar, mas sem colocação e sem concorrer a primeiro-a-resolver.

### Um caso de teste está errado

Este é o cenário mais delicado. Ordem das ações:

1. **Confirme** olhando o enunciado e a solução oficial. Não rejulgue no chute.
2. Corrija o caso de teste no painel do problema (envio substitui todos).
3. Clique em **"Rejulgar tudo"** no problema e escreva o motivo (fica na auditoria).
4. Mande um **aviso a todos os times** informando o que aconteceu.
5. Acompanhe a fila até esvaziar.

O rejulgamento mantém o veredito atual visível até o novo sair, então o placar
não fica piscando.

### O enunciado tem uma ambiguidade

Responda o time na conversa e clique em **"Publicar como aviso para todos"**.
Corrigir só para quem perguntou é injustiça com os outros. Ao publicar, os
demais times veem a conversa sem saber qual time perguntou.

Se preferir escrever um aviso do zero em vez de publicar a conversa, use
Julgamento → Dúvidas dos times → **"+ Nova mensagem"** e deixe o destinatário
em "Todos os times".

### Preciso avisar um time específico

A mesma tela: **"+ Nova mensagem"**, escolha o time no campo "Para quem". Serve
para o que só diz respeito àquela equipe — máquina fora da rede, alguém
chamando na porta, aviso sobre uma submissão. A conversa é privada e o time
pode responder.

O formulário sempre abre em "Todos os times": se você quer falar com um time
só, precisa escolher explicitamente. O botão mostra o nome do destinatário
antes de enviar.

### Preciso encerrar a prova antes da hora

Administração → Competição → **Encerrar agora**, com motivo. Os times param de
enviar imediatamente. **A duração não é alterada**: o placar continua exatamente
como estava e nenhuma submissão já feita é descartada.

Se foi engano, **Reabrir** devolve o tempo que ainda restava.

Para tirar a competição do ar sem encerrá-la (por exemplo, ao trocar para outra),
use **Desativar** — nada é apagado.

### Inscrever times numa competição

Administração → **Inscrições**. Escolha a competição no seletor do topo (vem na
ativa por padrão) e marque os times.

- Clicar na linha marca o time; a caixa do cabeçalho marca a página inteira.
- **A seleção sobrevive à troca de página e de filtro** — dá para marcar dez
  times espalhados por três páginas e inscrever tudo de uma vez.
- O filtro **Só os que faltam** é o atalho na véspera; **Só os inscritos** é o
  de conferência.
- **Inscrever todos** continua existindo, para o caso comum de a prova ter todos
  os times cadastrados.

Para tirar times, marque e use **Remover selecionados**. Quem já submeteu
naquela competição **não sai** — apagar a inscrição levaria junto o histórico
dele no placar. O sistema diz na hora quais ficaram e por quê; para esses o
caminho é marcar o time como **fora de competição** na aba Times e usuários.

### Quero apagar uma competição

Administração → Competição → **Apagar**, no card dela. O botão só aparece em
competição **desativada**: se for a ativa, clique em **Desativar** antes. A
confirmação pede o nome da competição digitado, e não há desfazer — vão junto os
problemas, as submissões, os balões, as dúvidas e os arquivos em disco.

Se quiser guardar o resultado antes, faça o **Backup** e a exportação do placar.
Para simplesmente tirar do caminho uma edição antiga, **Desativar** já basta: ela
some das telas sem perder nada.

### Preciso ver ou trocar a senha de um time

Administração → Times e usuários. A coluna **Senha** mostra a senha que a
organização distribuiu; clique nela para revelar e copiar.

- **sortear** gera uma aleatória
- **definir** deixa você escolher
- **Sortear senha de todos os times** refaz a lista inteira para imprimir

Uma limitação que vale entender: a senha é guardada com hash e **não dá para
recuperar** a que o time escolheu sozinho. Se o time trocou a própria senha, a
coluna mostra "definida pelo time" e a única saída é gerar uma nova — o que
derruba a sessão dele.

### Preciso parar a prova (alarme, queda de energia, rede caindo)

Administração → Competição → **Pausar**. Ele pede o motivo, que fica na
auditoria junto com quem pausou e por quanto tempo.

Enquanto pausada:

- o cronômetro para **para todos**, e cada tela mostra uma faixa vermelha
  avisando que o tempo não está correndo contra ninguém;
- nenhuma submissão é aceita — quem tentar recebe a mensagem certa, não um
  "a competição terminou";
- o autojudge continua julgando o que já estava na fila, então a fila não
  acumula.

Para voltar: **Retomar competição**. O tempo parado é descontado e o fim da
prova anda para frente na mesma medida.

**Comunique os times por voz também.** A faixa na tela resolve para quem está
olhando; num alarme de incêndio ninguém está.

### A prova começou atrasada

1. Administração → Competição → Editar → corrigir o horário de início
2. Clicar em **"Recalcular tempos das submissões"**

Sem o segundo passo, as submissões ficam com o tempo calculado a partir do
horário antigo.

### Um time perde a senha

Administração → Times → **"Nova senha"**. A senha nova aparece na tela; leve
até a mesa do time. A sessão antiga cai automaticamente.

### Um time diz que não recebeu o balão

Painel de balões → procure o time. O sistema mostra se o balão está aguardando,
em rota (e com quem) ou entregue.

### O servidor caiu

1. `docker compose up -d`
2. Se o banco não subir, restaure o backup mais recente (abaixo)
3. **Comunique os times**: o cronômetro é do servidor, então o tempo de
   competição continuou correndo. Avalie estender a duração — e se estender,
   avise todo mundo e registre a decisão.

### Restaurar um backup

```bash
docker compose down
mkdir -p /tmp/restauracao && tar -xzf /caminho/bocadelobo-....tar.gz -C /tmp/restauracao

docker compose up -d db
sleep 10

# Banco
docker compose exec -T db psql -U bocadelobo -d bocadelobo -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
docker compose exec -T db psql -U bocadelobo -d bocadelobo < /tmp/restauracao/db-*.sql

# Arquivos (fontes, casos de teste, enunciados)
docker run --rm -v bocadelobo_storage:/destino -v /tmp/restauracao/storage:/origem:ro \
  alpine sh -c 'rm -rf /destino/* && cp -a /origem/. /destino/'

docker compose up -d
```

Depois de restaurar, confira: placar bate com o que estava no telão, e a tela
do juiz abre o código-fonte de uma submissão antiga. Se o código não abrir, os
arquivos não foram restaurados — só o banco.

---

## Depois da prova

- [ ] Esperar a fila zerar e liberar todos os vereditos pendentes
- [ ] Conferir o placar completo (Administração → placar sem congelamento)
- [ ] **Gerar um backup final**
- [ ] Exportar o resultado em JSON e CSV (Administração → Backup e exportação)
- [ ] Fazer a premiação com o placar congelado, revelando problema a problema
- [ ] Só depois publicar o placar final
- [ ] Guardar o backup final e a exportação em dois lugares diferentes

---

## Comandos de referência

```bash
docker compose ps                       # estado dos serviços
docker compose logs -f api              # log da API
docker compose logs -f judge            # log dos autojudges
docker compose up -d --scale judge=6    # mais autojudges
docker compose restart judge            # reiniciar autojudges

df -h                                   # espaço em disco
docker system df                        # espaço usado pelo Docker
docker system prune -f                  # limpar containers parados (seguro)

# Estado da fila, direto no banco
docker compose exec db psql -U bocadelobo -d bocadelobo \
  -c 'SELECT state, count(*) FROM "JudgingTask" GROUP BY state;'

# Submissões por veredito
docker compose exec db psql -U bocadelobo -d bocadelobo \
  -c 'SELECT verdict, count(*) FROM "Submission" GROUP BY verdict ORDER BY 2 DESC;'
```

---

## Contatos e decisões

Preencha antes da prova:

| Papel | Nome | Telefone |
| --- | --- | --- |
| Coordenador | | |
| Responsável pelo sistema | | |
| Chefe dos juízes | | |
| Responsável pelos backups | | |

**Quem decide** estender a duração, anular um problema ou desclassificar um
time: ______________________

Nenhuma dessas decisões deve ser tomada por quem está mexendo no servidor às
pressas.
