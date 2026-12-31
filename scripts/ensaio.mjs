#!/usr/bin/env node
/**
 * Ensaio geral da competicao.
 *
 * Dirige o sistema pela API, exatamente como um operador faria: cria a
 * competicao, os problemas com casos de teste, os times, envia submissoes,
 * confere que o autojudge respondeu, confirma vereditos e valida o placar.
 *
 * Serve para duas coisas:
 *  1. Teste de fumaça depois de subir o sistema.
 *  2. Ensaio na vespera da prova, com o mesmo hardware e a mesma rede.
 *
 * Uso:
 *   ADMIN_PASS=... node scripts/ensaio.mjs         # http://localhost, usuario admin
 *   BASE=http://192.168.1.10 ADMIN_USER=admin ADMIN_PASS=... node scripts/ensaio.mjs
 *
 * Opcoes por variavel de ambiente:
 *   BASE                endereco do sistema (padrao http://localhost)
 *   ADMIN_USER/PASS     credenciais do administrador
 *   ESPERAR_AUTOJUDGE   segundos aguardando o veredito (padrao 120; 0 pula)
 *   MANTER              1 = nao apaga a competicao de ensaio no fim
 */

const BASE = (process.env.BASE ?? 'http://localhost').replace(/\/$/, '');
const ADMIN_USER = process.env.ADMIN_USER ?? 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS;
if (!ADMIN_PASS) {
  console.error('Informe a senha do administrador: ADMIN_PASS=... node scripts/ensaio.mjs');
  process.exit(1);
}
const ESPERAR = Number(process.env.ESPERAR_AUTOJUDGE ?? 120);
const MANTER = process.env.MANTER === '1';

let cookie = '';
const falhas = [];
const avisos = [];

// ---------------------------------------------------------------- utilidades

function log(simbolo, texto) {
  console.log(`${simbolo} ${texto}`);
}

function verificar(condicao, descricao, detalhe = '') {
  if (condicao) {
    log('  \x1b[32mok\x1b[0m  ', descricao);
  } else {
    falhas.push(`${descricao}${detalhe ? ` -- ${detalhe}` : ''}`);
    log('  \x1b[31mFALHOU\x1b[0m', `${descricao}${detalhe ? ` (${detalhe})` : ''}`);
  }
}

function avisar(texto) {
  avisos.push(texto);
  log('  \x1b[33m!\x1b[0m   ', texto);
}

async function chamar(metodo, caminho, corpo, opcoes = {}) {
  const init = { method: metodo, headers: { cookie }, ...opcoes };
  if (corpo instanceof FormData) {
    init.body = corpo;
  } else if (corpo !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(corpo);
  }

  const resposta = await fetch(`${BASE}/api${caminho}`, init);
  const definir = resposta.headers.getSetCookie?.() ?? [];
  for (const valor of definir) {
    const encontrado = /bdl_session=([^;]+)/.exec(valor);
    if (encontrado) cookie = `bdl_session=${encontrado[1]}`;
  }

  const texto = await resposta.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = texto;
  }

  if (!resposta.ok) {
    const mensagem = dados?.message ?? texto.slice(0, 200);
    throw new Error(`${metodo} ${caminho} -> ${resposta.status}: ${mensagem}`);
  }
  return dados;
}

function arquivo(nome, conteudo) {
  return new File([conteudo], nome, { type: 'text/plain' });
}

function dormir(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ------------------------------------------------------------------ problemas

const PROBLEMAS = [
  {
    letter: 'A',
    name: 'Soma de dois numeros',
    colorName: 'Vermelho',
    colorHex: '#dc2626',
    testes: [
      ['2 3\n', '5\n'],
      ['100 -40\n', '60\n'],
      ['0 0\n', '0\n'],
    ],
    solucoes: {
      correta: [
        'main.cpp',
        '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n',
        'ACCEPTED',
      ],
      errada: [
        'main.cpp',
        '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a-b<<"\\n";}\n',
        'WRONG_ANSWER',
      ],
      lenta: [
        'main.cpp',
        '#include <iostream>\nint main(){volatile long long x=0;while(true)x++;std::cout<<x;}\n',
        'TIME_LIMIT_EXCEEDED',
      ],
      quebrada: ['main.cpp', 'isto nao compila de jeito nenhum\n', 'COMPILATION_ERROR'],
    },
  },
  {
    letter: 'B',
    name: 'Maior de tres',
    colorName: 'Azul',
    colorHex: '#2563eb',
    testes: [
      ['1 2 3\n', '3\n'],
      ['9 4 4\n', '9\n'],
    ],
    solucoes: {
      correta: [
        'main.py',
        'valores = list(map(int, input().split()))\nprint(max(valores))\n',
        'ACCEPTED',
      ],
      'em C': [
        'main.c',
        '#include <stdio.h>\nint main(void){int a,b,c;scanf("%d %d %d",&a,&b,&c);if(b>a)a=b;if(c>a)a=c;printf("%d\\n",a);return 0;}\n',
        'ACCEPTED',
      ],
      'em Java': [
        'Main.java',
        'import java.util.*;\npublic class Main{public static void main(String[] x){Scanner s=new Scanner(System.in);System.out.println(Math.max(s.nextInt(),Math.max(s.nextInt(),s.nextInt())));}}\n',
        'ACCEPTED',
      ],
      'em Kotlin': [
        'main.kt',
        'fun main() {\n    println(readln().split(" ").map { it.toInt() }.max())\n}\n',
        'ACCEPTED',
      ],
    },
  },
];

// ------------------------------------------------------------------- execucao

/**
 * Os quatro estados de uma vaga de autojudge, na mesma ordem do painel:
 * julgando, desabilitado, desligado de proposito e sem resposta.
 */
function rotuloDoAutojudge(host) {
  if (host.working) return 'julgando';
  if (host.responding) return 'responde, mas esta desabilitado';
  if (host.stopped) return 'desligado';
  return 'sem responder';
}

async function main() {
  console.log(`\n\x1b[1mEnsaio geral do BOCAdeLobo\x1b[0m`);
  console.log(`Endereco: ${BASE}\n`);

  // 1. O sistema esta no ar?
  log('\x1b[36m1.\x1b[0m', 'Verificando se o sistema responde');
  const saude = await fetch(`${BASE}/health`).catch(() => null);
  verificar(saude?.ok === true, 'A API responde em /health');
  if (!saude?.ok) {
    console.error('\nO sistema nao respondeu. Suba os servicos antes do ensaio.');
    process.exit(1);
  }

  // 2. Entrar como administrador
  log('\x1b[36m2.\x1b[0m', 'Entrando como administrador');
  const login = await chamar('POST', '/auth/login', {
    username: ADMIN_USER,
    password: ADMIN_PASS,
  });
  verificar(login.user?.role === 'ADMIN', 'Login de administrador funciona');

  // 3. Autojudges vivos
  log('\x1b[36m3.\x1b[0m', 'Conferindo os autojudges');
  const hosts = await chamar('GET', '/judging/hosts');
  // Responder e julgar sao coisas diferentes: um autojudge desabilitado
  // continua mandando heartbeat, ele so nao pega trabalho. Para o ensaio o
  // que importa e ter alguem julgando de verdade.
  const julgando = hosts.hosts.filter((host) => host.working);
  verificar(hosts.hosts.length > 0, 'Existe pelo menos um autojudge registrado');
  verificar(julgando.length > 0, 'Pelo menos um autojudge esta pegando trabalho');
  for (const host of hosts.hosts) {
    const marca = host.working ? '\x1b[32m*\x1b[0m' : '\x1b[31mx\x1b[0m';
    const estado = rotuloDoAutojudge(host);
    log('      ', `${marca} ${host.hostname} (${estado}, visto ha ${host.lastSeenSecondsAgo}s, ${host.totalJudged} julgadas)`);
  }

  // 4. Linguagens
  log('\x1b[36m4.\x1b[0m', 'Conferindo as linguagens');
  const linguagens = await chamar('GET', '/languages');
  const habilitadas = linguagens.items.filter((item) => item.enabled);
  verificar(habilitadas.length > 0, 'Ha linguagens habilitadas');
  const oficiais = ['c', 'cpp', 'java', 'python3', 'kotlin'];
  const faltando = oficiais.filter((codigo) => !habilitadas.some((item) => item.code === codigo));
  if (faltando.length > 0) {
    avisar(`Linguagens da Maratona desabilitadas: ${faltando.join(', ')}`);
  }

  // 5. Montar a competicao de ensaio
  log('\x1b[36m5.\x1b[0m', 'Criando a competicao de ensaio');
  const carimbo = new Date().toISOString().slice(11, 19);
  const competicao = await chamar('POST', '/contests', {
    name: `Ensaio ${carimbo}`,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    durationSeconds: 3600,
    freezeDurationSeconds: 600,
    judgingMode: 'REVIEW',
    active: true,
  });
  verificar(Boolean(competicao.id), 'Competicao de ensaio criada e ativada');

  const idsProblemas = {};
  for (const problema of PROBLEMAS) {
    const criado = await chamar('POST', '/problems', {
      contestId: competicao.id,
      letter: problema.letter,
      name: problema.name,
      colorName: problema.colorName,
      colorHex: problema.colorHex,
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      order: problema.letter.charCodeAt(0) - 65,
    });
    idsProblemas[problema.letter] = criado.id;

    const formulario = new FormData();
    formulario.append('replaceAll', 'true');
    problema.testes.forEach(([entrada, saida], indice) => {
      const nome = String(indice + 1).padStart(2, '0');
      formulario.append('files', arquivo(`${nome}.in`, entrada));
      formulario.append('files', arquivo(`${nome}.out`, saida));
    });
    const envio = await chamar('POST', `/problems/${criado.id}/testcases`, formulario);
    verificar(
      envio.created === problema.testes.length,
      `Problema ${problema.letter}: ${problema.testes.length} casos de teste enviados`,
    );
  }

  // 6. Times
  log('\x1b[36m6.\x1b[0m', 'Criando os times de ensaio');
  const sufixo = Date.now().toString(36).slice(-5);
  const times = await chamar('POST', '/users/bulk-teams', {
    contestId: competicao.id,
    teams: [
      { username: `ensaio-a-${sufixo}`, teamName: 'Ensaio Alfa', institution: 'Faculdade', room: 'Lab 1', seat: 'A1' },
      { username: `ensaio-b-${sufixo}`, teamName: 'Ensaio Beta', institution: 'Faculdade', room: 'Lab 1', seat: 'A2' },
    ],
  });
  verificar(times.created.length === 2, 'Dois times criados e inscritos');

  // 7. Submissoes
  log('\x1b[36m7.\x1b[0m', 'Enviando submissoes como os times');
  const cookieAdmin = cookie;
  const enviadas = [];

  for (const [indice, time] of times.created.entries()) {
    cookie = '';
    await chamar('POST', '/auth/login', { username: time.username, password: time.password });

    const problema = PROBLEMAS[indice % PROBLEMAS.length];
    for (const [rotulo, [nomeArquivo, fonte, esperado]] of Object.entries(problema.solucoes)) {
      const linguagem = habilitadas.find((item) =>
        item.extensions.includes(nomeArquivo.split('.').pop()),
      );
      if (!linguagem) {
        avisar(`Sem linguagem habilitada para ${nomeArquivo}; pulando "${rotulo}"`);
        continue;
      }

      const formulario = new FormData();
      formulario.append('problemId', idsProblemas[problema.letter]);
      formulario.append('languageId', linguagem.id);
      formulario.append('file', arquivo(nomeArquivo, fonte));

      const submissao = await chamar('POST', '/submissions', formulario);
      enviadas.push({
        id: submissao.id,
        numero: submissao.number,
        time: time.teamName,
        problema: problema.letter,
        rotulo,
        esperado,
      });
      log('      ', `run #${submissao.number} - ${time.teamName} - ${problema.letter} (${rotulo}) - esperado: ${esperado}`);
    }
  }

  cookie = cookieAdmin;
  verificar(enviadas.length > 0, `${enviadas.length} submissoes enviadas`);

  // 8. Aguardar o autojudge
  if (ESPERAR > 0) {
    log('\x1b[36m8.\x1b[0m', `Aguardando o autojudge (ate ${ESPERAR}s)`);
    const limite = Date.now() + ESPERAR * 1000;
    let julgadas = [];

    while (Date.now() < limite) {
      // Preso a competicao do ensaio e com pagina grande de proposito: a fila
      // e paginada e ordenada por "nao liberadas primeiro". Sem isso, num
      // sistema que ja tem submissoes de outra prova, as do ensaio cairiam
      // fora da primeira pagina e o ensaio acusaria falha que nao existe.
      const fila = await chamar(
        'GET',
        `/judging/queue?includeReleased=true&contestId=${competicao.id}&pageSize=200`,
      );
      julgadas = fila.items.filter(
        (item) => enviadas.some((envio) => envio.id === item.id) && item.autoVerdict,
      );
      if (julgadas.length >= enviadas.length) break;
      process.stdout.write(`\r       ${julgadas.length}/${enviadas.length} julgadas...`);
      await dormir(2000);
    }
    process.stdout.write('\r' + ' '.repeat(50) + '\r');

    verificar(
      julgadas.length === enviadas.length,
      `Todas as ${enviadas.length} submissoes foram julgadas`,
      `julgadas: ${julgadas.length}`,
    );

    // 9. Vereditos corretos
    log('\x1b[36m9.\x1b[0m', 'Conferindo os vereditos do autojudge');
    for (const envio of enviadas) {
      const julgada = julgadas.find((item) => item.id === envio.id);
      if (!julgada) {
        verificar(false, `run #${envio.numero} (${envio.rotulo}) foi julgada`);
        continue;
      }
      verificar(
        julgada.autoVerdict === envio.esperado,
        `run #${envio.numero} ${envio.problema} (${envio.rotulo}): ${julgada.autoVerdict}`,
        julgada.autoVerdict === envio.esperado ? '' : `esperado ${envio.esperado}`,
      );
    }

    // 10. Liberar e conferir o placar
    log('\x1b[36m10.\x1b[0m', 'Confirmando vereditos e conferindo o placar');
    const liberacao = await chamar('POST', '/judging/release-batch', {
      submissionIds: julgadas.filter((item) => !item.released).map((item) => item.id),
    });
    log('      ', `${liberacao.released} vereditos liberados para os times`);

    const placar = await chamar('GET', `/scoreboard?contestId=${competicao.id}&full=true`);
    const comAcerto = placar.scoreboard.rows.filter((linha) => linha.solved > 0);
    verificar(comAcerto.length > 0, 'O placar registrou pelo menos um acerto');
    for (const linha of placar.scoreboard.rows) {
      log('      ', `${linha.rank ?? '-'}. ${linha.team.name}: ${linha.solved} resolvido(s), ${linha.penalty} de penalidade`);
    }

    // 11. Baloes
    log('\x1b[36m11.\x1b[0m', 'Conferindo a fila de baloes');
    const baloes = await chamar('GET', `/balloons?contestId=${competicao.id}&pageSize=200`);
    verificar(baloes.items.length > 0, `${baloes.items.length} balao(oes) na fila do staff`);
    for (const balao of baloes.items) {
      log('      ', `${balao.problem.colorName} (${balao.problem.letter}) para ${balao.team.name} - ${balao.team.room ?? ''} ${balao.team.seat ?? ''}${balao.firstToSolve ? ' [1o a resolver]' : ''}`);
    }
  } else {
    log('\x1b[36m8.\x1b[0m', 'Espera pelo autojudge desativada (ESPERAR_AUTOJUDGE=0)');
  }

  // 12. Backup
  log('\x1b[36m12.\x1b[0m', 'Testando o backup');
  try {
    const backup = await chamar('POST', '/backup');
    verificar(backup.bytes > 0, `Backup gerado: ${backup.name} (${Math.round(backup.bytes / 1024)} KB)`);
  } catch (erro) {
    verificar(false, 'Backup funciona', erro.message);
  }

  // 13. Limpeza
  if (!MANTER) {
    log('\x1b[36m13.\x1b[0m', 'Limpando a competicao de ensaio');
    try {
      await chamar('PUT', `/contests/${competicao.id}`, { active: false });
      log('      ', `Competicao "${competicao.name}" desativada.`);
      log('      ', 'Os dados foram mantidos para conferencia; apague pelo painel quando quiser.');
    } catch (erro) {
      avisar(`Nao consegui desativar a competicao de ensaio: ${erro.message}`);
    }
  } else {
    log('\x1b[36m13.\x1b[0m', `Competicao de ensaio mantida ativa: "${competicao.name}"`);
  }

  // ------------------------------------------------------------- resultado
  console.log('\n' + '-'.repeat(60));
  if (avisos.length > 0) {
    console.log(`\n\x1b[33m${avisos.length} aviso(s):\x1b[0m`);
    for (const aviso of avisos) console.log(`  - ${aviso}`);
  }

  if (falhas.length > 0) {
    console.log(`\n\x1b[31m${falhas.length} FALHA(S):\x1b[0m`);
    for (const falha of falhas) console.log(`  - ${falha}`);
    console.log('\n\x1b[31mO sistema NAO esta pronto para a competicao.\x1b[0m\n');
    process.exit(1);
  }

  console.log('\n\x1b[32mEnsaio concluido sem falhas. O sistema esta pronto.\x1b[0m\n');
}

main().catch((erro) => {
  console.error(`\n\x1b[31mO ensaio parou com erro:\x1b[0m ${erro.message}\n`);
  process.exit(1);
});
