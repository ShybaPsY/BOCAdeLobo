# Como funciona um juiz de maratona

Este documento explica o que um sistema de juiz faz numa competição no formato
ICPC (a Maratona de Programação é a etapa brasileira do ICPC) e por que cada
peça existe. Se você vai operar o BOCAdeLobo pela primeira vez, comece por aqui.

---

## 1. O formato da competição

Uma equipe tem **três pessoas e um computador**. A prova dura **cinco horas** e
tem entre 10 e 15 problemas. Cada problema é uma especificação: dada uma
entrada com certo formato, produza uma saída com certo formato, dentro de um
limite de tempo e de memória.

O time escreve um programa, envia ao juiz, e o juiz responde **aceito** ou
**não aceito**. Não existe nota parcial: ou o programa acerta todos os casos de
teste, ou não acerta o problema. Isso é o que mais choca quem vem de outros
formatos de competição — resolver 90% do problema vale exatamente zero.

### Pontuação

Duas coisas entram na classificação, nesta ordem:

1. **Quantidade de problemas resolvidos** — mais é melhor.
2. **Penalidade** — menos é melhor, e só desempata.

A penalidade de um problema resolvido é:

```
minuto em que o acerto foi enviado  +  20 × (tentativas incorretas antes do acerto)
```

Detalhes que importam e que costumam gerar dúvida:

- O minuto é **truncado**, não arredondado. Acertar aos 47min59s vale 47.
- **Problema não resolvido não gera penalidade nenhuma.** Um time pode errar
  quinze vezes num problema que não resolveu e isso não custa nada. Por isso
  vale a pena tentar até o fim.
- Tentativas **depois** do acerto não contam.
- Erro de compilação conta como tentativa no regulamento oficial do ICPC. Vários
  seletivos locais preferem não contar. No BOCAdeLobo isso é configurável por
  competição.
- Empate em problemas e penalidade é desempatado pelo **tempo do último acerto**.
  Se ainda assim empatar, os times dividem a mesma colocação — o ICPC não
  desempata além disso.

### Congelamento do placar

Na última hora, o placar público **congela**: ele para de mostrar resultados
novos. As submissões continuam sendo julgadas normalmente e os times continuam
recebendo suas próprias respostas, mas ninguém mais sabe a classificação real.

Isso existe por um motivo só: a premiação. Com o placar congelado, a
organização revela os resultados ao vivo, problema por problema, e a plateia
descobre o campeão junto com os times. É o momento mais bonito da competição, e
depende de o congelamento ter funcionado direito.

No BOCAdeLobo, o congelamento é aplicado **no servidor**: o placar congelado
nem sequer é calculado com os dados novos. Um time não consegue descobrir a
classificação real inspecionando as requisições do navegador.

### Balões

Cada problema tem uma **cor**. Quando um time acerta um problema, alguém da
equipe de apoio leva um balão daquela cor até a mesa do time.

Na prática, os professores ficam numa sala separada e acompanham por uma tela:
quando um time acerta, o balão aparece na fila com a cor do problema, a sala e
o lugar do time. Alguém clica em "peguei", leva o balão e marca "entreguei" ao
voltar. O estado intermediário existe para dois voluntários não saírem com o
mesmo balão. Como ninguém fica encarando a tela a prova inteira, o painel
também avisa com som quando cai um balão novo.

Parece decoração, mas é informação. Olhando a sala, todo mundo vê quem está
resolvendo o quê, e um time percebe pelos balões vizinhos que o problema "F"
está saindo — talvez ele devesse olhar o F em vez de insistir no que está
travado. O primeiro time a resolver cada problema costuma ganhar um balão
especial.

---

## 2. O que o sistema precisa fazer

### Receber a submissão

O time escolhe o problema, a linguagem, anexa o arquivo e envia. O sistema:

- confere que a competição está em andamento (nem antes, nem depois);
- confere que o time está inscrito naquela competição;
- confere que a extensão do arquivo corresponde à linguagem escolhida;
- **carimba o tempo pelo relógio do servidor**, nunca pelo do time;
- guarda o arquivo e coloca a submissão na fila.

O carimbo de tempo pelo servidor não é detalhe: as máquinas da sala frequentemente
estão com a hora errada, e a penalidade depende do minuto.

### Julgar

Um processo chamado **autojudge** pega a submissão da fila e:

1. **Compila** o programa. Se não compilar, o veredito é erro de compilação.
2. **Executa** o programa uma vez para cada caso de teste, alimentando a entrada
   pela entrada padrão e capturando a saída padrão.
3. **Compara** a saída produzida com a saída esperada.
4. Para **no primeiro caso que falha** — o primeiro erro define o veredito.

Os vereditos possíveis:

| Veredito | O que aconteceu |
| --- | --- |
| Aceito | Passou em todos os casos de teste |
| Resposta errada | A saída difere da esperada |
| Erro de apresentação | Os valores estão certos, a formatação não |
| Tempo limite excedido | Demorou mais que o limite do problema |
| Memória excedida | Usou mais memória que o limite |
| Saída excedida | Escreveu muito mais do que deveria (normalmente laço infinito com impressão) |
| Erro de execução | Terminou com erro: divisão por zero, acesso inválido, código de saída diferente de zero |
| Erro de compilação | Não compilou |
| Procure a equipe de apoio | Situação administrativa, decidida por um humano |

### Isolar a execução

Aqui está a parte que separa um juiz sério de um script.

O programa que vai rodar foi escrito por um estranho, sob pressão, e pode fazer
qualquer coisa — de propósito ou por acidente. Ele **não pode**:

- ler ou apagar os casos de teste;
- acessar a rede e falar com o mundo;
- consumir a máquina inteira de CPU ou memória;
- criar processos sem parar (o clássico *fork bomb*);
- encher o disco escrevendo saída;
- sobreviver ao fim do próprio julgamento e atrapalhar a próxima submissão.

O BOCAdeLobo resolve isso com duas camadas:

**O container** (isolamento): cada submissão roda num container sem rede, sem
capacidades, com sistema de arquivos somente leitura, sem swap, com limite de
memória e limite de número de processos.

**O `boxrun`** (medição e limites por execução): um programa pequeno em C que
aplica limites de tempo de CPU, tempo de relógio, memória e tamanho de saída, e
mede exatamente quanto o programa gastou. Ao terminar, ele varre o grupo de
processos para que nenhum órfão sobreviva.

As duas camadas são necessárias. Um teste durante o desenvolvimento mostrou por
quê: um *fork bomb* passou pelo `RLIMIT_NPROC` (que conta processos por
usuário, não por execução) e deixou processos girando depois do fim. Quem
segura esse caso é o `--pids-limit` do container.

### O tempo precisa ser reproduzível

Se o mesmo programa às vezes leva 0,9 s e às vezes 1,1 s num limite de 1 s, o
veredito vira sorteio. Por isso:

- cada submissão recebe **um núcleo de CPU fixo**;
- o limite principal é **tempo de CPU**, que não sofre com a carga da máquina;
- existe também um limite de relógio, mais folgado, para pegar programa que
  dorme ou fica esperando entrada;
- linguagens de máquina virtual (Java, Kotlin) recebem uma folga de memória
  configurável, porque a JVM tem um custo fixo que não é do algoritmo do time.

### Automático ou com revisão

O autojudge é rápido e não se cansa, mas não entende contexto. Se um caso de
teste estiver errado, ele reprova a solução certa de todo mundo sem hesitar.

Por isso o formato oficial usa **revisão**: o autojudge executa e **sugere** o
veredito; um juiz humano olha e confirma antes de a resposta chegar ao time.
Na prática o juiz confirma quase tudo com um clique, mas ele é a rede de
proteção contra o erro sistemático — e é ele que percebe quando dez times
seguidos recebem "resposta errada" no mesmo problema.

Em treinos, o modo automático é mais prático. O BOCAdeLobo tem os dois, por
competição.

### Dúvidas

Times fazem perguntas sobre os enunciados; a organização responde. Quando a
pergunta revela uma ambiguidade real, a resposta vira um **aviso para todos os
times** — porque corrigir o enunciado para um time só e não para os outros
seria injusto.

Perguntas sobre a solução ("meu algoritmo está certo?") não são respondidas.

No BOCAdeLobo o canal cobre os quatro sentidos que uma prova precisa:

| Quem escreve | Para quem | Como funciona |
| --- | --- | --- |
| Time | Organização | Abre uma conversa privada; nenhum outro time vê |
| Organização | Um time (respondendo) | Responde dentro da conversa que o time abriu |
| Organização | **Um time** (iniciando) | Conversa privada que a organização começa — "a máquina de vocês caiu da rede". O time **pode responder** |
| Organização | **Todos os times** | Aviso geral. Ninguém responde num aviso geral |

A mensagem direcionada a um time existe porque nem toda comunicação nasce de
uma pergunta: às vezes é a organização que precisa avisar algo que só diz
respeito àquela equipe. E ela é uma conversa, não um comunicado, porque um
aviso sem resposta vira um beco sem saída — o time precisa poder dizer
"voltou a funcionar".

Isso é uma **conversa**, não uma pergunta única. É comum a
primeira resposta não resolver: o professor precisa entender o que o time
entendeu errado antes de conseguir esclarecer. Cada conversa é privada entre
um time e a organização — nenhum time vê a conversa de outro — e o professor
pode publicá-la como aviso geral com um clique quando perceber que a dúvida
vale para todos. Ao publicar, os outros times veem a conversa **sem saber qual
time perguntou**.

Como os professores costumam ficar numa sala separada dos times, esse é o
único canal entre os dois lados durante a prova. Por isso a tela dos
professores avisa com som e no título da aba quando chega pergunta nova.

### Impressão

Os times não têm acesso à internet nem a impressora. Quando querem imprimir o
código para depurar no papel, enviam o arquivo pelo sistema, a organização
imprime e leva até a mesa.

### Backup

O servidor vai cair no pior momento possível. É lei.

O sistema precisa de backup do banco **e** dos arquivos (fontes submetidos,
casos de teste), com frequência alta durante a prova, e pelo menos uma cópia
fora do servidor. Sem isso, uma competição de cinco horas com dezenas de times
pode simplesmente deixar de existir.

---

## 3. Os perfis de usuário

| Perfil | O que faz |
| --- | --- |
| **Time** | Submete, pergunta, imprime, vê o próprio histórico |
| **Juiz** | Revisa e libera vereditos, conversa com os times, rejulga |
| **Equipe de apoio** | Entrega balões e imprime |
| **Coordenador de sede** | Vê o que acontece na sua sede (competição com várias sedes) |
| **Placar** | Só assiste ao placar, sem poder mexer em nada |
| **Administrador** | Monta a competição, cadastra tudo, faz backup |

A separação existe porque numa competição real essas são pessoas diferentes, e
o voluntário que entrega balões não deveria conseguir mudar um veredito.

---

## 4. O que costuma dar errado

Lista construída com o que quebra de verdade em competição:

| Problema | Como o BOCAdeLobo lida |
| --- | --- |
| A prova começa atrasada | O admin corrige o horário e usa "recalcular tempos das submissões" |
| Caso de teste errado, descoberto no meio da prova | Corrigir o caso e rejulgar em massa; a auditoria registra o motivo |
| Um autojudge morre | A tarefa volta para a fila sozinha; o painel mostra quem está vivo |
| A fila de julgamento cresce | Suba mais autojudges: `docker compose up -d --scale judge=4` |
| Um time perde a senha | O admin gera uma nova pelo painel |
| Time submete no problema errado | Nada a fazer: é tentativa incorreta. Por isso a tela pede confirmação |
| Um time acha que o balão não chegou | O painel mostra o estado de cada balão e quem o pegou |
| Alguém contesta o resultado depois da prova | A trilha de auditoria mostra quem julgou o quê, quando, e o que mudou |

---

## 5. Diferenças em relação ao BOCA

O BOCAdeLobo mantém os conceitos do BOCA (perfis, sedes, vereditos, fluxo de
esclarecimentos e impressão) e acrescenta:

- **Balões como parte do sistema**, com fila, estado e responsável — no BOCA,
  balão é planilha de papel.
- **Tempo real**: placar, fila do juiz e painel de balões atualizam sozinhos.
- **Fila de julgamento explícita**, com concessão temporária: autojudge que
  morre devolve o trabalho automaticamente.
- **Vereditos de memória e saída excedidas**, que o BOCA agrupa em erro de
  execução.
- **Trilha de auditoria** de tudo que muda resultado.
- **Ensaio geral automatizado** (`scripts/ensaio.mjs`).

O que o BOCA tem e aqui é deliberadamente diferente: o BOCA roda em PHP com
execução no próprio servidor; aqui cada submissão roda em container isolado.
