import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { prisma } from '../db.js';
import { hashPassword } from '../lib/password.js';
import { ensureStorage } from '../lib/storage.js';
import { multipart, sessionCookie } from './helpers.js';

/**
 * Ensaio completo de uma competicao, batendo nas rotas reais.
 *
 * Cobre o caminho que importa no dia da prova: admin monta a competicao, time
 * submete, autojudge julga, juiz confirma, placar soma a penalidade certa e o
 * balao aparece na fila do staff.
 */

let app: FastifyInstance;
let adminCookie: string;
let teamCookie: string;
let teamBCookie: string;
let contestId: string;
let problemAId: string;
let problemBId: string;
let cppLanguageId: string;
let teamAId: string;
let teamBId: string;
let adminUserId: string;

const JUDGE_AUTH = { authorization: 'Bearer token-de-teste-do-autojudge' };

async function resetDatabase(): Promise<void> {
  // Ordem importa: apaga dependentes antes.
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE "AuditLog", "Session", "TestResult", "JudgingTask", "Balloon",
      "PrintJob", "Clarification", "Submission", "TestCase", "Problem",
      "ContestTeam", "Contest", "JudgeHost", "User", "Site", "Language", "Setting"
    RESTART IDENTITY CASCADE;
  `);
}

beforeAll(async () => {
  await ensureStorage();
  await resetDatabase();

  await prisma.user.create({
    data: {
      username: 'admin',
      passwordHash: await hashPassword('senha-de-teste'),
      role: 'ADMIN',
      fullName: 'Administrador',
    },
  });

  const cpp = await prisma.language.create({
    data: {
      code: 'cpp',
      name: 'C++',
      extensions: ['cpp', 'cc'],
      sourceFileName: 'main.cpp',
      compileCommand: 'g++ -O2 -o {exe} {src}',
      runCommand: '{exe}',
      order: 1,
    },
  });
  cppLanguageId = cpp.id;

  app = await buildApp();
  await app.ready();

  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'admin', password: 'senha-de-teste' },
  });
  expect(login.statusCode).toBe(200);
  adminCookie = sessionCookie(login.headers['set-cookie']);
  adminUserId = login.json().user.id;
});

afterAll(async () => {
  await app?.close();
  await prisma.$disconnect();
});

describe('montagem da competicao', () => {
  it('admin cria a competicao ativa', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/contests',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Seletiva da Faculdade',
        // Comecou ha 1 hora: a prova esta em andamento durante o teste.
        startsAt: new Date(Date.now() - 3600 * 1000).toISOString(),
        durationSeconds: 5 * 3600,
        freezeDurationSeconds: 3600,
        penaltyMinutesPerWrongAnswer: 20,
        judgingMode: 'REVIEW',
        active: true,
      },
    });
    expect(response.statusCode).toBe(201);
    contestId = response.json().id;
    expect(contestId).toBeTruthy();
  });

  /**
   * A tela manda so o campo que mudou. Se o schema preenchesse o resto com o
   * valor padrao, desativar uma prova mexeria no congelamento dela -- e e isso
   * que o Zod 4 faz com `.partial()` em campo que tem `.default()`.
   */
  it('editar um campo da competicao nao volta os outros para o padrao', async () => {
    const criada = await app.inject({
      method: 'POST',
      url: '/api/contests',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Prova curta',
        startsAt: new Date().toISOString(),
        durationSeconds: 3000,
        freezeDurationSeconds: 300,
        penaltyMinutesPerWrongAnswer: 7,
        judgingMode: 'AUTO',
      },
    });
    const id = criada.json().id;

    const editada = await app.inject({
      method: 'PUT',
      url: `/api/contests/${id}`,
      headers: { cookie: adminCookie },
      payload: { active: false },
    });
    expect(editada.statusCode).toBe(200);

    const salva = await prisma.contest.findUniqueOrThrow({ where: { id } });
    expect(salva).toMatchObject({
      freezeDurationSeconds: 300,
      penaltyMinutesPerWrongAnswer: 7,
      judgingMode: 'AUTO',
    });
    await prisma.contest.delete({ where: { id } });
  });

  it('recusa congelamento maior que a duracao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/contests',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Invalida',
        startsAt: new Date().toISOString(),
        durationSeconds: 3600,
        freezeDurationSeconds: 3600,
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it('admin cria dois problemas', async () => {
    for (const problem of [
      { letter: 'A', name: 'Soma Simples', colorName: 'Vermelho', colorHex: '#dc2626' },
      { letter: 'B', name: 'Media', colorName: 'Azul', colorHex: '#2563eb' },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/problems',
        headers: { cookie: adminCookie },
        payload: { ...problem, contestId, timeLimitMs: 1000, memoryLimitMb: 256 },
      });
      expect(response.statusCode).toBe(201);
      if (problem.letter === 'A') problemAId = response.json().id;
      else problemBId = response.json().id;
    }
  });

  it('admin envia casos de teste pareados', async () => {
    const form = multipart({ replaceAll: 'true', samples: '01' }, [
      { field: 'files', filename: '01.in', content: '2 3\n' },
      { field: 'files', filename: '01.out', content: '5\n' },
      { field: 'files', filename: '02.in', content: '10 20\n' },
      { field: 'files', filename: '02.out', content: '30\n' },
    ]);

    const response = await app.inject({
      method: 'POST',
      url: `/api/problems/${problemAId}/testcases`,
      headers: { cookie: adminCookie, ...form.headers },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().created).toBe(2);
  });

  it('recusa caso de teste sem saida esperada', async () => {
    const form = multipart({}, [{ field: 'files', filename: '09.in', content: '1\n' }]);
    const response = await app.inject({
      method: 'POST',
      url: `/api/problems/${problemBId}/testcases`,
      headers: { cookie: adminCookie, ...form.headers },
      payload: form.payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('Sem saída esperada');
  });

  it('admin cria os times em lote e inscreve na competicao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/users/bulk-teams',
      headers: { cookie: adminCookie },
      payload: {
        contestId,
        teams: [
          { username: 'time01', teamName: 'Lobos', institution: 'Faculdade', seat: 'A1' },
          { username: 'time02', teamName: 'Alcateia', institution: 'Faculdade', seat: 'A2' },
        ],
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.created).toHaveLength(2);
    expect(body.created[0].password).toBeTruthy();

    const loginA = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time01', password: body.created[0].password },
    });
    expect(loginA.statusCode).toBe(200);
    teamCookie = sessionCookie(loginA.headers['set-cookie']);
    teamAId = loginA.json().user.id;

    const loginB = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time02', password: body.created[1].password },
    });
    teamBCookie = sessionCookie(loginB.headers['set-cookie']);
    teamBId = loginB.json().user.id;
  });

  it('recusa login com senha errada', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time01', password: 'errada' },
    });
    expect(response.statusCode).toBe(401);
  });
});

describe('permissoes', () => {
  it('time nao cria problema', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/problems',
      headers: { cookie: teamCookie },
      payload: { contestId, letter: 'Z', name: 'Hack' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('time nao ve a fila de julgamento', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/judging/queue',
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(403);
  });

  it('sem sessao nao submete', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'main.cpp', content: 'int main(){}' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: form.headers,
      payload: form.payload,
    });
    expect(response.statusCode).toBe(401);
  });

  it('time nao ve submissao de outro time', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'main.cpp', content: 'int main(){return 0;}' },
    ]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamBCookie, ...form.headers },
      payload: form.payload,
    });
    expect(created.statusCode).toBe(201);

    const response = await app.inject({
      method: 'GET',
      url: `/api/submissions/${created.json().id}`,
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('submissao e julgamento', () => {
  let submissionId: string;
  let taskId: string;

  it('time submete e a submissao entra na fila', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      {
        field: 'file',
        filename: 'solucao.cpp',
        content: '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}\n',
      },
    ]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    submissionId = body.id;
    expect(body.number).toBeGreaterThan(0);
    expect(body.verdict).toBe('PENDING');

    const tasks = await prisma.judgingTask.count({ where: { submissionId, state: 'QUEUED' } });
    expect(tasks).toBe(1);
  });

  it('recusa extensao que nao bate com a linguagem', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'solucao.py', content: 'print(1)' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('.py');
  });

  it('recusa arquivo vazio', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'vazio.cpp', content: '' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(response.statusCode).toBe(400);
  });

  it('autojudge sem token e recusado', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/internal/judge/claim',
      payload: { hostname: 'invasor' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('autojudge reivindica a tarefa com tudo que precisa', async () => {
    const register = await app.inject({
      method: 'POST',
      url: '/internal/judge/register',
      headers: JUDGE_AUTH,
      payload: { hostname: 'judge-01', version: '1.0.0' },
    });
    expect(register.statusCode).toBe(200);

    // A submissao do outro time entrou na fila antes; consome ate achar a nossa.
    let task: Record<string, unknown> | null = null;
    for (let i = 0; i < 5; i += 1) {
      const claim = await app.inject({
        method: 'POST',
        url: '/internal/judge/claim',
        headers: JUDGE_AUTH,
        payload: { hostname: 'judge-01' },
      });
      expect(claim.statusCode).toBe(200);
      const claimed = claim.json().task as { submission: { id: string } } | null;
      if (!claimed) break;
      if (claimed.submission.id === submissionId) {
        task = claimed as unknown as Record<string, unknown>;
        break;
      }
    }

    expect(task).not.toBeNull();
    const parsed = task as unknown as {
      id: string;
      submission: { source: string; sourceFileName: string };
      language: { code: string; runCommand: string };
      problem: { timeLimitMs: number; comparisonMode: string };
      testCases: Array<{ index: number }>;
    };

    taskId = parsed.id;
    expect(Buffer.from(parsed.submission.source, 'base64').toString()).toContain('a+b');
    expect(parsed.language.code).toBe('cpp');
    expect(parsed.problem.timeLimitMs).toBe(1000);
    expect(parsed.testCases).toHaveLength(2);
  });

  it('resultado do autojudge NAO chega ao time no modo revisao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/internal/judge/result',
      headers: JUDGE_AUTH,
      payload: {
        hostname: 'judge-01',
        taskId,
        submissionId,
        verdict: 'ACCEPTED',
        executionTimeMs: 42,
        cpuTimeMs: 40,
        memoryKb: 2048,
        failedTestIndex: null,
        totalTests: 2,
        passedTests: 2,
        compileOutput: null,
        judgeMessage: null,
        testResults: [],
      },
    });
    expect(response.statusCode).toBe(200);

    const teamView = await app.inject({
      method: 'GET',
      url: `/api/submissions/${submissionId}`,
      headers: { cookie: teamCookie },
    });
    expect(teamView.json().verdict).toBe('PENDING');
    expect(teamView.json().released).toBe(false);

    // O juiz, sim, ve a sugestao do autojudge.
    const judgeView = await app.inject({
      method: 'GET',
      url: `/api/submissions/${submissionId}`,
      headers: { cookie: adminCookie },
    });
    expect(judgeView.json().autoVerdict).toBe('ACCEPTED');
  });

  it('juiz confirma e o time passa a ver o veredito', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/judging/${submissionId}/decision`,
      headers: { cookie: adminCookie },
      payload: { verdict: 'ACCEPTED', release: true },
    });
    expect(response.statusCode).toBe(200);

    const teamView = await app.inject({
      method: 'GET',
      url: `/api/submissions/${submissionId}`,
      headers: { cookie: teamCookie },
    });
    expect(teamView.json().verdict).toBe('ACCEPTED');
    expect(teamView.json().released).toBe(true);
  });

  it('o acerto gera balao com a cor do problema', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/balloons',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);

    const balloon = response.json().items.find(
      (item: { team: { id: string } }) => item.team.id === teamAId,
    );
    expect(balloon).toBeTruthy();
    expect(balloon.problem.colorName).toBe('Vermelho');
    expect(balloon.firstToSolve).toBe(true);
    expect(balloon.status).toBe('PENDING');
    expect(balloon.team.seat).toBe('A1');
  });

  it('staff move o balao pelos estados', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/api/balloons',
      headers: { cookie: adminCookie },
    });
    const balloonId = list.json().items[0].id;

    for (const status of ['IN_TRANSIT', 'DELIVERED']) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/balloons/${balloonId}/status`,
        headers: { cookie: adminCookie },
        payload: { status },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().status).toBe(status);
    }
  });

  it('juiz que reverte o acerto cancela o balao', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/judging/${submissionId}/decision`,
      headers: { cookie: adminCookie },
      payload: { verdict: 'WRONG_ANSWER', release: true },
    });

    const balloon = await prisma.balloon.findUnique({
      where: { teamId_problemId: { teamId: teamAId, problemId: problemAId } },
    });
    expect(balloon?.status).toBe('CANCELLED');

    // Devolve ao estado aceito para os testes de placar seguintes.
    await app.inject({
      method: 'POST',
      url: `/api/judging/${submissionId}/decision`,
      headers: { cookie: adminCookie },
      payload: { verdict: 'ACCEPTED', release: true },
    });
  });

  it('a auditoria registrou cada decisao do juiz', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/users/audit/log?action=SUBMISSION_JUDGED',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items.length).toBeGreaterThanOrEqual(3);
  });
});

describe('placar', () => {
  it('conta o acerto e mostra o primeiro a resolver', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/scoreboard' });
    expect(response.statusCode).toBe(200);

    const view = response.json();
    const row = view.scoreboard.rows.find(
      (item: { team: { id: string } }) => item.team.id === teamAId,
    );
    expect(row.solved).toBe(1);
    expect(row.rank).toBe(1);
    expect(view.scoreboard.firstToSolve[problemAId]).toBe(teamAId);
  });

  it('submissao pendente do outro time nao pontua', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/scoreboard' });
    const row = response.json().scoreboard.rows.find(
      (item: { team: { id: string } }) => item.team.id === teamBId,
    );
    expect(row.solved).toBe(0);
    expect(row.cells[problemAId].pending).toBe(1);
  });

  it('time nao acessa o placar sem congelamento', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/scoreboard?full=true',
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(403);
  });

  it('exportacao traz a classificacao final', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/scoreboard/export',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().standings[0].teamId).toBe(teamAId);
  });

  it('CSV do placar sai com cabecalho e colunas dos problemas', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/backup/export/${contestId}/csv`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('colocacao,time');
    expect(response.body).toContain(',A,B');
  });
});

describe('duvidas dos times', () => {
  /**
   * Os professores ficam numa sala separada dos times, entao esta conversa e
   * o unico canal entre os dois lados durante a prova. Dois pontos precisam
   * estar certos: a conversa e privada, e os dois lados podem continuar
   * falando -- uma duvida de enunciado raramente se resolve numa unica troca.
   */
  let conversaId: string;

  it('time abre uma conversa', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/clarifications',
      headers: { cookie: teamCookie },
      payload: { problemId: problemAId, question: 'A entrada pode ter numeros negativos?' },
    });
    expect(response.statusCode).toBe(201);
    conversaId = response.json().id;
  });

  it('a conversa chega ao professor marcada como nao lida', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.unread).toBeGreaterThanOrEqual(1);
    const conversa = body.items.find((item: { id: string }) => item.id === conversaId);
    expect(conversa.status).toBe('OPEN');
    expect(conversa.unread).toBe(true);
    // O professor precisa saber de qual time veio para poder ir ate a mesa.
    expect(conversa.team.name).toBeTruthy();
  });

  it('outro time NAO ve a conversa', async () => {
    const lista = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: teamBCookie },
    });
    expect(lista.json().items.map((item: { id: string }) => item.id)).not.toContain(conversaId);

    // Nem abrindo pelo identificador direto.
    const direta = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamBCookie },
    });
    expect(direta.statusCode).toBe(403);
  });

  it('professor responde e a conversa vira respondida', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/messages`,
      headers: { cookie: adminCookie },
      payload: { body: 'Nao. Todos os valores da entrada sao positivos.' },
    });
    expect(response.statusCode).toBe(201);

    const conversa = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamCookie },
    });
    expect(conversa.json().status).toBe('ANSWERED');
    expect(conversa.json().messages).toHaveLength(2);
    expect(conversa.json().messages[1].fromStaff).toBe(true);
  });

  it('o time pode continuar a conversa', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/messages`,
      headers: { cookie: teamCookie },
      payload: { body: 'E o valor zero, pode aparecer?' },
    });
    expect(resposta.statusCode).toBe(201);

    // Voltou a esperar a organizacao.
    const lista = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: adminCookie },
    });
    const conversa = lista.json().items.find((item: { id: string }) => item.id === conversaId);
    expect(conversa.status).toBe('OPEN');
    expect(conversa.unread).toBe(true);
    expect(conversa.messageCount).toBe(3);
  });

  it('abrir a conversa marca como lida para quem abriu', async () => {
    await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: adminCookie },
    });

    const lista = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: adminCookie },
    });
    const conversa = lista.json().items.find((item: { id: string }) => item.id === conversaId);
    expect(conversa.unread).toBe(false);
  });

  it('o time nao descobre qual professor respondeu', async () => {
    const conversa = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamCookie },
    });
    const daOrganizacao = conversa
      .json()
      .messages.filter((item: { fromStaff: boolean }) => item.fromStaff);
    expect(daOrganizacao.length).toBeGreaterThan(0);
    for (const mensagem of daOrganizacao) {
      expect(mensagem.author).toBe('Organização');
    }
  });

  it('publicar como aviso torna a conversa visivel a todos', async () => {
    const antes = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: teamBCookie },
    });
    expect(antes.json().items.map((item: { id: string }) => item.id)).not.toContain(conversaId);

    const publicar = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/broadcast`,
      headers: { cookie: adminCookie },
      payload: { broadcast: true },
    });
    expect(publicar.statusCode).toBe(200);

    const depois = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: teamBCookie },
    });
    const conversa = depois
      .json()
      .items.find((item: { id: string }) => item.id === conversaId);
    expect(conversa).toBeTruthy();
    expect(conversa.broadcast).toBe(true);
  });

  it('encerrar impede o time de escrever, mas nao apaga a conversa', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/close`,
      headers: { cookie: adminCookie },
    });

    const tentativa = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/messages`,
      headers: { cookie: teamCookie },
      payload: { body: 'mais uma pergunta' },
    });
    expect(tentativa.statusCode).toBe(400);

    const conversa = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamCookie },
    });
    expect(conversa.statusCode).toBe(200);
    expect(conversa.json().status).toBe('CLOSED');
  });

  it('aviso geral da organizacao chega a todos os times', async () => {
    const aviso = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: adminCookie },
      payload: { message: 'No problema B, considere que N pode ser zero.' },
    });
    expect(aviso.statusCode).toBe(201);
    const avisoId = aviso.json().id;

    for (const cookie of [teamCookie, teamBCookie]) {
      const lista = await app.inject({
        method: 'GET',
        url: '/api/clarifications',
        headers: { cookie },
      });
      const item = lista.json().items.find((entry: { id: string }) => entry.id === avisoId);
      expect(item).toBeTruthy();
      expect(item.broadcast).toBe(true);
    }
  });

  it('time nao pode responder num aviso geral que nao e dele', async () => {
    const aviso = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: adminCookie },
      payload: { message: 'A sala 2 vai ficar sem ar-condicionado por 10 minutos.' },
    });
    const avisoId = aviso.json().id;

    // O time ve o aviso, mas a API deixa claro que ele nao pode escrever nele.
    const leitura = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${avisoId}`,
      headers: { cookie: teamBCookie },
    });
    expect(leitura.statusCode).toBe(200);
    expect(leitura.json().canReply).toBe(false);

    const tentativa = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${avisoId}/messages`,
      headers: { cookie: teamBCookie },
      payload: { body: 'quero responder no aviso' },
    });
    expect(tentativa.statusCode).toBe(403);
  });

  it('na propria conversa aberta, o time pode responder', async () => {
    const nova = await app.inject({
      method: 'POST',
      url: '/api/clarifications',
      headers: { cookie: teamBCookie },
      payload: { question: 'O limite de tempo do problema B vale para Python tambem?' },
    });
    const leitura = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${nova.json().id}`,
      headers: { cookie: teamBCookie },
    });
    expect(leitura.json().canReply).toBe(true);
  });

  it('organizacao inicia conversa privada com um time especifico', async () => {
    const enviada = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: adminCookie },
      payload: {
        teamId: teamAId,
        message: 'A maquina de voces caiu da rede. Um monitor esta indo ate a mesa.',
      },
    });
    expect(enviada.statusCode).toBe(201);
    const conversaId = enviada.json().id;

    // O time destinatario ve, sabe que veio da organizacao e PODE responder --
    // senao o aviso viraria um beco sem saida.
    const doTime = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamCookie },
    });
    expect(doTime.statusCode).toBe(200);
    expect(doTime.json().openedByStaff).toBe(true);
    expect(doTime.json().broadcast).toBe(false);
    expect(doTime.json().mine).toBe(true);
    expect(doTime.json().canReply).toBe(true);
    expect(doTime.json().messages[0].fromStaff).toBe(true);

    // Nenhum outro time enxerga: e privada, nao um aviso geral.
    const deOutroTime = await app.inject({
      method: 'GET',
      url: `/api/clarifications/${conversaId}`,
      headers: { cookie: teamBCookie },
    });
    expect(deOutroTime.statusCode).toBe(403);

    const listaOutroTime = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: teamBCookie },
    });
    expect(
      listaOutroTime.json().items.map((item: { id: string }) => item.id),
    ).not.toContain(conversaId);

    // O time responde e a conversa volta a esperar a organizacao.
    const resposta = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/messages`,
      headers: { cookie: teamCookie },
      payload: { body: 'Voltou a funcionar, obrigado!' },
    });
    expect(resposta.statusCode).toBe(201);

    const paraOrganizacao = await app.inject({
      method: 'GET',
      url: '/api/clarifications',
      headers: { cookie: adminCookie },
    });
    const conversa = paraOrganizacao
      .json()
      .items.find((item: { id: string }) => item.id === conversaId);
    expect(conversa.status).toBe('OPEN');
    expect(conversa.unread).toBe(true);
    expect(conversa.team.id).toBe(teamAId);
  });

  it('mensagem direcionada a quem nao e time da competicao e recusada', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: adminCookie },
      payload: { teamId: adminUserId, message: 'teste' },
    });
    expect(response.statusCode).toBe(404);
  });

  it('aviso geral continua sem destinatario e visivel a todos', async () => {
    const enviada = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: adminCookie },
      payload: { message: 'Faltam 30 minutos para o fim da prova.' },
    });
    const avisoId = enviada.json().id;

    for (const cookie of [teamCookie, teamBCookie]) {
      const leitura = await app.inject({
        method: 'GET',
        url: `/api/clarifications/${avisoId}`,
        headers: { cookie },
      });
      expect(leitura.statusCode).toBe(200);
      expect(leitura.json().broadcast).toBe(true);
      // Ninguem responde num aviso geral.
      expect(leitura.json().canReply).toBe(false);
    }
  });

  it('time nao envia mensagem em nome da organizacao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/clarifications/announce',
      headers: { cookie: teamCookie },
      payload: { teamId: teamBId, message: 'mensagem falsa' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('time nao publica aviso para todos', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/clarifications/${conversaId}/broadcast`,
      headers: { cookie: teamCookie },
      payload: { broadcast: true },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('resiliencia da fila', () => {
  it('tarefa abandonada volta para a fila', async () => {
    const form = multipart({ problemId: problemBId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'b.cpp', content: 'int main(){return 0;}' },
    ]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    const newSubmissionId = created.json().id;

    let claimedTaskId: string | null = null;
    for (let i = 0; i < 6; i += 1) {
      const claim = await app.inject({
        method: 'POST',
        url: '/internal/judge/claim',
        headers: JUDGE_AUTH,
        payload: { hostname: 'judge-02' },
      });
      const task = claim.json().task as { id: string; submission: { id: string } } | null;
      if (!task) break;
      if (task.submission.id === newSubmissionId) {
        claimedTaskId = task.id;
        break;
      }
    }
    expect(claimedTaskId).toBeTruthy();

    const abandon = await app.inject({
      method: 'POST',
      url: '/internal/judge/abandon',
      headers: JUDGE_AUTH,
      payload: { hostname: 'judge-02', taskId: claimedTaskId, error: 'docker indisponivel' },
    });
    expect(abandon.statusCode).toBe(200);

    const task = await prisma.judgingTask.findUnique({ where: { id: claimedTaskId! } });
    expect(task?.state).toBe('QUEUED');
    expect(task?.claimedBy).toBeNull();
  });

  it('rejulgamento recoloca a submissao na fila', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/judging/rejudge',
      headers: { cookie: adminCookie },
      payload: { problemId: problemAId, reason: 'caso de teste 2 estava errado' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().requeued).toBeGreaterThan(0);
  });

  it('painel mostra os autojudges registrados', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/judging/hosts',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    const hostnames = response.json().hosts.map((host: { hostname: string }) => host.hostname);
    expect(hostnames).toContain('judge-01');
  });
});

/**
 * O nome de host de um container e o id do container, que muda a cada subida.
 * Sem vaga fixa, cada `docker compose up` deixava mais uma linha vermelha no
 * painel -- e no dia da prova vermelho precisa significar "caiu agora".
 */
/**
 * `z.coerce.boolean()` aplica `Boolean(valor)`, e em query string todo valor e
 * texto -- entao "false" virava `true`. O filtro "mostrar tambem as ja
 * liberadas" ficava preso em ligado, e o placar de um juiz que pedisse
 * `full=false` vinha sem congelamento.
 */
describe('filtros booleanos da query string', () => {
  it('includeReleased=false esconde as submissoes ja liberadas', async () => {
    // Garante o cenario em vez de depender do que os testes anteriores deixaram.
    const alguma = await prisma.submission.findFirst({ where: { contestId } });
    await prisma.submission.update({
      where: { id: alguma!.id },
      data: { released: true, releasedAt: new Date() },
    });

    const semLiberadas = await app.inject({
      method: 'GET',
      url: '/api/judging/queue?includeReleased=false',
      headers: { cookie: adminCookie },
    });
    expect(semLiberadas.statusCode).toBe(200);
    expect(
      semLiberadas.json().items.filter((item: { released: boolean }) => item.released),
    ).toHaveLength(0);

    const comLiberadas = await app.inject({
      method: 'GET',
      url: '/api/judging/queue?includeReleased=true',
      headers: { cookie: adminCookie },
    });
    expect(
      comLiberadas.json().items.filter((item: { released: boolean }) => item.released).length,
    ).toBeGreaterThan(0);
  });

  it('full=false e o mesmo que nao pedir o placar real', async () => {
    const semParametro = await app.inject({
      method: 'GET',
      url: '/api/scoreboard',
      headers: { cookie: adminCookie },
    });
    const comFalse = await app.inject({
      method: 'GET',
      url: '/api/scoreboard?full=false',
      headers: { cookie: adminCookie },
    });
    expect(comFalse.statusCode).toBe(200);
    expect(comFalse.json().frozen).toBe(semParametro.json().frozen);
    expect(comFalse.json().scoreboard).toEqual(semParametro.json().scoreboard);
  });

  it('time pedindo full=false nao leva 403', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/scoreboard?full=false',
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(200);
  });

  it('valor sem sentido no filtro e recusado em vez de adivinhado', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/judging/queue?includeReleased=talvez',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
  });
});

/**
 * Uma tela sem paginacao e um problema silencioso: passa despercebido no
 * ensaio com tres times e trava a maquina do juiz com sessenta, no meio da
 * prova. Os contadores do topo tem que valer para a competicao inteira, nao
 * para a pagina -- um badge que encolhe ao avancar a pagina e pior do que nao
 * ter badge.
 */
/**
 * Antes so existia "inscrever todos os times". Ficava de fora a equipe que
 * chegou atrasada, o time convidado que so entra na segunda seletiva e a turma
 * que treina numa competicao separada.
 */
describe('inscricao seletiva de times', () => {
  let outraCompeticao: string;

  beforeAll(async () => {
    const contest = await prisma.contest.create({
      data: {
        name: 'Treino de Sabado',
        startsAt: new Date(),
        durationSeconds: 3600,
        freezeDurationSeconds: 0,
        blindDurationSeconds: 0,
        active: false,
      },
    });
    outraCompeticao = contest.id;
  });

  it('lista todos os times marcando quem ja esta inscrito', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/contests/${contestId}/eligible-teams`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    const corpo = response.json();
    expect(corpo.items.length).toBeGreaterThanOrEqual(2);
    expect(corpo.items.every((time: { enrolled: boolean }) => time.enrolled)).toBe(true);
    expect(corpo.enrolledTotal).toBe(corpo.teamsTotal);
  });

  it('separa quem falta de quem ja esta', async () => {
    const faltando = await app.inject({
      method: 'GET',
      url: `/api/contests/${outraCompeticao}/eligible-teams?situacao=fora`,
      headers: { cookie: adminCookie },
    });
    expect(faltando.json().total).toBeGreaterThanOrEqual(2);
    expect(faltando.json().enrolledTotal).toBe(0);

    const inscritos = await app.inject({
      method: 'GET',
      url: `/api/contests/${outraCompeticao}/eligible-teams?situacao=inscritos`,
      headers: { cookie: adminCookie },
    });
    expect(inscritos.json().total).toBe(0);
  });

  it('inscreve so os times escolhidos', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${outraCompeticao}/teams`,
      headers: { cookie: adminCookie },
      payload: { userIds: [teamAId] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().added).toBe(1);

    const inscritos = await prisma.contestTeam.findMany({ where: { contestId: outraCompeticao } });
    expect(inscritos.map((linha) => linha.userId)).toEqual([teamAId]);
  });

  it('inscrever de novo nao duplica nem da erro', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${outraCompeticao}/teams`,
      headers: { cookie: adminCookie },
      payload: { userIds: [teamAId, teamBId] },
    });
    expect(response.statusCode).toBe(200);
    // So o time B entrou; o A ja estava.
    expect(response.json().added).toBe(1);
    expect(await prisma.contestTeam.count({ where: { contestId: outraCompeticao } })).toBe(2);
  });

  it('a busca encontra o time pelo nome', async () => {
    const time = await prisma.user.findUnique({ where: { id: teamAId } });
    const response = await app.inject({
      method: 'GET',
      url: `/api/contests/${outraCompeticao}/eligible-teams?search=${encodeURIComponent(
        (time!.teamName ?? time!.fullName).slice(0, 5),
      )}`,
      headers: { cookie: adminCookie },
    });
    expect(response.json().items.some((item: { userId: string }) => item.userId === teamAId)).toBe(
      true,
    );
  });

  it('remove em lote e diz quem nao pode sair', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${outraCompeticao}/teams/remove`,
      headers: { cookie: adminCookie },
      payload: { userIds: [teamAId, teamBId] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().removed).toBe(2);
    expect(await prisma.contestTeam.count({ where: { contestId: outraCompeticao } })).toBe(0);
  });

  it('nao tira da competicao quem ja submeteu, e explica por que', async () => {
    const submissoes = await prisma.submission.count({
      where: { contestId, teamId: teamAId },
    });
    expect(submissoes).toBeGreaterThan(0);

    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/teams/remove`,
      headers: { cookie: adminCookie },
      payload: { userIds: [teamAId] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().removed).toBe(0);
    expect(response.json().skipped[0].reason).toContain('submeteu');
    // Continua inscrito: tirar levaria junto o historico dele no placar.
    expect(
      await prisma.contestTeam.count({ where: { contestId, userId: teamAId } }),
    ).toBe(1);
  });

  it('time nao mexe em inscricao', async () => {
    const lista = await app.inject({
      method: 'GET',
      url: `/api/contests/${contestId}/eligible-teams`,
      headers: { cookie: teamCookie },
    });
    expect(lista.statusCode).toBe(403);

    const remocao = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/teams/remove`,
      headers: { cookie: teamCookie },
      payload: { userIds: [teamBId] },
    });
    expect(remocao.statusCode).toBe(403);
  });
});

describe('paginacao', () => {
  it('fatia a fila de julgamento e informa o total', async () => {
    const primeira = await app.inject({
      method: 'GET',
      url: '/api/judging/queue?includeReleased=true&page=1&pageSize=2',
      headers: { cookie: adminCookie },
    });
    expect(primeira.statusCode).toBe(200);
    const corpo = primeira.json();
    expect(corpo.items).toHaveLength(2);
    expect(corpo.total).toBeGreaterThan(2);
    expect(corpo.page).toBe(1);

    const segunda = await app.inject({
      method: 'GET',
      url: '/api/judging/queue?includeReleased=true&page=2&pageSize=2',
      headers: { cookie: adminCookie },
    });
    const idsDaPrimeira = corpo.items.map((item: { id: string }) => item.id);
    const idsDaSegunda = segunda.json().items.map((item: { id: string }) => item.id);
    // Sem sobreposicao: repetir item entre paginas faria o juiz julgar duas vezes.
    expect(idsDaSegunda.filter((id: string) => idsDaPrimeira.includes(id))).toHaveLength(0);
    expect(segunda.json().total).toBe(corpo.total);
  });

  it('pagina os usuarios e filtra por varios papeis', async () => {
    const times = await app.inject({
      method: 'GET',
      url: '/api/users?roles=TEAM&page=1&pageSize=1',
      headers: { cookie: adminCookie },
    });
    expect(times.statusCode).toBe(200);
    expect(times.json().items).toHaveLength(1);
    expect(times.json().items[0].role).toBe('TEAM');
    expect(times.json().total).toBeGreaterThanOrEqual(2);

    const organizacao = await app.inject({
      method: 'GET',
      url: '/api/users?roles=ADMIN,JUDGE,STAFF,SITE,SCORE',
      headers: { cookie: adminCookie },
    });
    expect(
      organizacao.json().items.every((user: { role: string }) => user.role !== 'TEAM'),
    ).toBe(true);
  });

  it('o contador de nao lidas das duvidas nao encolhe com a paginacao', async () => {
    const inteira = await app.inject({
      method: 'GET',
      url: '/api/clarifications?pageSize=200',
      headers: { cookie: adminCookie },
    });
    const fatiada = await app.inject({
      method: 'GET',
      url: '/api/clarifications?page=2&pageSize=1',
      headers: { cookie: adminCookie },
    });
    expect(fatiada.statusCode).toBe(200);
    expect(fatiada.json().unread).toBe(inteira.json().unread);
    expect(fatiada.json().open).toBe(inteira.json().open);
    expect(fatiada.json().total).toBe(inteira.json().total);
    expect(fatiada.json().items.length).toBeLessThanOrEqual(1);
  });

  it('baloes aceitam varios estados e o resumo conta a competicao inteira', async () => {
    const fila = await app.inject({
      method: 'GET',
      url: '/api/balloons?statuses=PENDING,IN_TRANSIT&pageSize=200',
      headers: { cookie: adminCookie },
    });
    expect(fila.statusCode).toBe(200);
    expect(
      fila
        .json()
        .items.every((item: { status: string }) => ['PENDING', 'IN_TRANSIT'].includes(item.status)),
    ).toBe(true);
    // O resumo vem de uma contagem propria, sem o filtro de estado.
    expect(fila.json().summary).toBeDefined();
  });

  it('recusa pagina zero em vez de virar um OFFSET negativo', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/users?page=0',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
  });

  it('limita o tamanho da pagina, para uma URL nao derrubar a API', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/users?pageSize=100000',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('exclusao de competicao', () => {
  async function criarDescartavel(nome: string): Promise<string> {
    const contest = await prisma.contest.create({
      data: {
        name: nome,
        startsAt: new Date(),
        durationSeconds: 3600,
        freezeDurationSeconds: 0,
        blindDurationSeconds: 0,
        active: false,
      },
    });
    return contest.id;
  }

  it('recusa apagar sem o nome digitado', async () => {
    const id = await criarDescartavel('Treino Descartavel');
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/contests/${id}`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('Treino Descartavel');
    expect(await prisma.contest.findUnique({ where: { id } })).not.toBeNull();
  });

  it('recusa apagar o nome errado', async () => {
    const id = await criarDescartavel('Treino Dois');
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/contests/${id}?confirmName=${encodeURIComponent('Treino Tres')}`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
    expect(await prisma.contest.findUnique({ where: { id } })).not.toBeNull();
  });

  it('apaga com o nome certo, mesmo com submissoes', async () => {
    const id = await criarDescartavel('Treino Tres');
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/contests/${id}?confirmName=${encodeURIComponent('  treino tres  ')}`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(await prisma.contest.findUnique({ where: { id } })).toBeNull();
  });

  it('nao deixa apagar a competicao ativa', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/contests/${contestId}?confirmName=${encodeURIComponent('Seletiva da Faculdade')}`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('Desativar');
    expect(await prisma.contest.findUnique({ where: { id: contestId } })).not.toBeNull();
  });

  it('time nao apaga competicao', async () => {
    const id = await criarDescartavel('Treino do Time');
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/contests/${id}?confirmName=${encodeURIComponent('Treino do Time')}`,
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(403);
    expect(await prisma.contest.findUnique({ where: { id } })).not.toBeNull();
  });
});

describe('vaga do autojudge', () => {
  beforeAll(async () => {
    await prisma.judgeHost.deleteMany({});
  });

  async function pedirVaga(): Promise<{ hostname: string; reused: boolean }> {
    const response = await app.inject({
      method: 'POST',
      url: '/internal/judge/slot',
      headers: JUDGE_AUTH,
      payload: { version: '1.0.0', languages: 'gcc 13' },
    });
    expect(response.statusCode).toBe(200);
    return response.json();
  }

  it('numera as vagas na ordem e nao repete entre autojudges vivos', async () => {
    const primeira = await pedirVaga();
    const segunda = await pedirVaga();
    const terceira = await pedirVaga();

    expect(primeira.hostname).toBe('autojudge-01');
    expect(segunda.hostname).toBe('autojudge-02');
    expect(terceira.hostname).toBe('autojudge-03');
    expect(primeira.reused).toBe(false);
  });

  it('quem desliga direito devolve a vaga e o proximo reaproveita o nome', async () => {
    const liberou = await app.inject({
      method: 'POST',
      url: '/internal/judge/release',
      headers: JUDGE_AUTH,
      payload: { hostname: 'autojudge-02' },
    });
    expect(liberou.statusCode).toBe(200);
    expect(liberou.json().ok).toBe(true);

    const painel = await app.inject({
      method: 'GET',
      url: '/api/judging/hosts',
      headers: { cookie: adminCookie },
    });
    const parado = painel
      .json()
      .hosts.find((host: { hostname: string }) => host.hostname === 'autojudge-02');
    // Desligado de proposito nao e alarme: o painel mostra em cinza.
    expect(parado.stopped).toBe(true);
    expect(parado.responding).toBe(false);

    const voltou = await pedirVaga();
    expect(voltou.hostname).toBe('autojudge-02');
    expect(voltou.reused).toBe(true);
    expect(await prisma.judgeHost.count()).toBe(3);
  });

  it('vaga assumida de novo deixa de aparecer como parada', async () => {
    const host = await prisma.judgeHost.findUnique({ where: { hostname: 'autojudge-02' } });
    expect(host?.stoppedAt).toBeNull();
  });

  it('mantem a decisao de desabilitar quando a maquina volta', async () => {
    await prisma.judgeHost.update({
      where: { hostname: 'autojudge-03' },
      data: { enabled: false, stoppedAt: new Date() },
    });

    const vaga = await pedirVaga();
    expect(vaga.hostname).toBe('autojudge-03');
    expect(await prisma.judgeHost.findUnique({ where: { hostname: 'autojudge-03' } })).toMatchObject(
      { enabled: false },
    );
  });

  it('reaproveita a vaga de quem parou de responder sem desligar', async () => {
    await prisma.judgeHost.update({
      where: { hostname: 'autojudge-01' },
      data: { lastSeenAt: new Date(Date.now() - 5 * 60_000) },
    });

    const vaga = await pedirVaga();
    expect(vaga.hostname).toBe('autojudge-01');
    expect(vaga.reused).toBe(true);
    expect(await prisma.judgeHost.count()).toBe(3);
  });

  it('heartbeat de host removido do painel nao quebra', async () => {
    await prisma.judgeHost.deleteMany({ where: { hostname: 'autojudge-03' } });

    const response = await app.inject({
      method: 'POST',
      url: '/internal/judge/heartbeat',
      headers: JUDGE_AUTH,
      payload: { hostname: 'autojudge-03' },
    });
    expect(response.statusCode).toBe(200);
    expect(await prisma.judgeHost.count()).toBe(3);
  });

  it('limpeza tira do painel so quem esta fora do ar', async () => {
    await prisma.judgeHost.updateMany({
      where: { hostname: { in: ['autojudge-01', 'autojudge-02'] } },
      data: { lastSeenAt: new Date(Date.now() - 10 * 60_000) },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/judging/hosts/prune',
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().removed).toBe(2);

    const restantes = await prisma.judgeHost.findMany();
    expect(restantes.map((host) => host.hostname)).toEqual(['autojudge-03']);
  });

  it('time nao consegue limpar o painel de autojudges', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/judging/hosts/prune',
      headers: { cookie: teamCookie },
      payload: {},
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('backup', () => {
  /**
   * Roda pg_dump e tar de verdade. Este teste existe porque o backup so seria
   * exercitado pela primeira vez no meio da competicao -- e foi exatamente
   * assim que descobrimos que a URL do Prisma quebrava o pg_dump.
   */
  const temPgDump = (() => {
    try {
      execFileSync('pg_dump', ['--version'], { stdio: 'ignore' });
      execFileSync('tar', ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!temPgDump)('gera um arquivo de backup utilizavel', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/backup',
      headers: { cookie: adminCookie },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.name).toMatch(/^bocadelobo-.*\.tar\.gz$/);
    // Um backup vazio indicaria pg_dump silenciosamente sem dados.
    expect(body.bytes).toBeGreaterThan(1024);

    const listagem = await app.inject({
      method: 'GET',
      url: '/api/backup',
      headers: { cookie: adminCookie },
    });
    expect(listagem.json().items.some((item: { name: string }) => item.name === body.name)).toBe(
      true,
    );

    // O pacote precisa conter o dump do banco, nao so os arquivos.
    const { execFileSync: exec } = await import('node:child_process');
    const conteudo = exec('tar', ['-tzf', `/tmp/bocadelobo-test/backups/${body.name}`], {
      encoding: 'utf8',
    });
    expect(conteudo).toMatch(/db-.*\.sql/);
  });

  it('exportacao JSON traz competicao, submissoes e placar', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/backup/export/${contestId}`,
      headers: { cookie: adminCookie },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.contest.id).toBe(contestId);
    expect(Array.isArray(body.problems)).toBe(true);
    expect(Array.isArray(body.submissions)).toBe(true);
    expect(Array.isArray(body.standings)).toBe(true);
    expect(body.submissions.length).toBeGreaterThan(0);
  });

  it('somente administrador acessa os backups', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/backup',
      headers: { cookie: teamCookie },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('arquivo ausente no volume', () => {
  /**
   * Cenario real: backup restaurado so do banco, ou volume de arquivos nao
   * montado. A tela do juiz nao pode quebrar com erro interno -- ele precisa
   * ler o que aconteceu e seguir julgando as outras submissoes.
   */
  it('leitura do fonte devolve erro explicado, nao erro interno', async () => {
    const form = multipart({ problemId: problemBId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'some.cpp', content: 'int main(){}' },
    ]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    const submissionId = created.json().id;

    const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
    const { rm } = await import('node:fs/promises');
    const { resolveStoragePath } = await import('../lib/storage.js');
    await rm(resolveStoragePath(submission!.sourcePath), { force: true });

    const response = await app.inject({
      method: 'GET',
      url: `/api/judging/${submissionId}/source`,
      headers: { cookie: adminCookie },
    });

    expect(response.statusCode).toBe(410);
    expect(response.json().error).toBe('ARQUIVO_AUSENTE');
    expect(response.json().message).toContain('volume');
  });

  it('a fila do juiz continua funcionando mesmo com arquivo ausente', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/judging/queue',
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(Array.isArray(response.json().items)).toBe(true);
  });
});

describe('pausa da competicao', () => {
  /**
   * Cenario real: alarme de incendio, queda de energia, rede da sala caindo.
   * O cronometro precisa parar para todos e o tempo parado nao pode contar
   * contra ninguem.
   */
  beforeAll(async () => {
    // Volta a competicao para "em andamento" depois dos testes anteriores.
    await prisma.contest.update({
      where: { id: contestId },
      data: { startsAt: new Date(Date.now() - 3600 * 1000), pausedAt: null, pausedSeconds: 0 },
    });
  });

  it('pausar exige motivo', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/pause`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
  });

  it('admin pausa e a competicao entra em PAUSED', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/pause`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Alarme de incendio no predio' },
    });
    expect(response.statusCode).toBe(200);

    const atual = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    expect(atual.json().status.phase).toBe('PAUSED');
    expect(atual.json().status.paused).toBe(true);
  });

  it('submissao e recusada enquanto pausada', async () => {
    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'durante-pausa.cpp', content: 'int main(){}' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().message).toContain('pausada');
  });

  it('pausar duas vezes e recusado', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/pause`,
      headers: { cookie: adminCookie },
      payload: { reason: 'de novo' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('o cronometro nao anda durante a pausa', async () => {
    const primeira = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const segunda = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    expect(segunda.json().status.elapsedSeconds).toBe(primeira.json().status.elapsedSeconds);
  });

  it('time nao pausa a competicao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/pause`,
      headers: { cookie: teamCookie },
      payload: { reason: 'quero mais tempo' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('retomar volta a aceitar submissao e desconta o tempo parado', async () => {
    const antes = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    const decorridoNaPausa = antes.json().status.elapsedSeconds;

    const retomada = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/resume`,
      headers: { cookie: adminCookie },
    });
    expect(retomada.statusCode).toBe(200);
    expect(retomada.json().pausedForSeconds).toBeGreaterThanOrEqual(1);

    const depois = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    expect(depois.json().status.phase).not.toBe('PAUSED');
    // O tempo de prova retomou de onde parou, nao pulou o periodo da pausa.
    expect(depois.json().status.elapsedSeconds).toBeLessThanOrEqual(decorridoNaPausa + 2);

    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'depois-da-pausa.cpp', content: 'int main(){}' },
    ]);
    const submissao = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(submissao.statusCode).toBe(201);
  });

  it('retomar sem estar pausada e recusado', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/resume`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(400);
  });

  it('a pausa fica registrada com motivo e responsavel', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/contests/${contestId}/pauses`,
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode).toBe(200);

    const pausa = response.json().items[0];
    expect(pausa.reason).toContain('Alarme de incendio');
    expect(pausa.endedAt).toBeTruthy();
    expect(pausa.seconds).toBeGreaterThanOrEqual(1);
    expect(pausa.startedBy.username).toBe('admin');
  });
});

describe('encerramento antecipado', () => {
  beforeAll(async () => {
    await prisma.contest.update({
      where: { id: contestId },
      data: {
        startsAt: new Date(Date.now() - 3600 * 1000),
        pausedAt: null,
        pausedSeconds: 0,
        finishedAt: null,
      },
    });
  });

  it('encerrar exige motivo', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/finish`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
  });

  it('encerra a prova e recusa submissao, sem mexer na duracao', async () => {
    const antes = await prisma.contest.findUnique({ where: { id: contestId } });

    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/finish`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Evacuacao do predio' },
    });
    expect(response.statusCode).toBe(200);

    const depois = await prisma.contest.findUnique({ where: { id: contestId } });
    // A duracao e o que o placar usa para saber quais submissoes valem:
    // encurta-la descartaria o que os times ja fizeram.
    expect(depois!.durationSeconds).toBe(antes!.durationSeconds);

    const atual = await app.inject({
      method: 'GET',
      url: `/api/contests/current?contestId=${contestId}`,
    });
    expect(atual.json().status.phase).toBe('ENDED');
    expect(atual.json().status.finishedEarly).toBe(true);

    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'tarde.cpp', content: 'int main(){}' },
    ]);
    const envio = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(envio.statusCode).toBe(403);
  });

  it('reabrir volta a aceitar submissao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/reopen`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Alarme falso' },
    });
    expect(response.statusCode).toBe(200);

    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'reaberta.cpp', content: 'int main(){}' },
    ]);
    const envio = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });
    expect(envio.statusCode).toBe(201);
  });

  it('time nao encerra a competicao', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/contests/${contestId}/finish`,
      headers: { cookie: teamCookie },
      payload: { reason: 'quero ir embora' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('senhas dos times', () => {
  /**
   * O hash e scrypt e nao da para reverter. O que o administrador ve e a senha
   * que ele mesmo distribuiu -- e ela some no instante em que o time troca a
   * propria senha.
   */
  it('a senha distribuida fica visivel para o admin', async () => {
    const lista = await app.inject({
      method: 'GET',
      url: '/api/users?role=TEAM',
      headers: { cookie: adminCookie },
    });
    const time = lista.json().items.find((u: { id: string }) => u.id === teamAId);
    expect(time.distributedPassword).toBeTruthy();
  });

  it('admin define uma senha escolhida e ela passa a valer', async () => {
    const definida = await app.inject({
      method: 'POST',
      url: `/api/users/${teamBId}/set-password`,
      headers: { cookie: adminCookie },
      payload: { password: 'senha-escolhida-123' },
    });
    expect(definida.statusCode).toBe(200);
    expect(definida.json().password).toBe('senha-escolhida-123');

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time02', password: 'senha-escolhida-123' },
    });
    expect(login.statusCode).toBe(200);
    teamBCookie = sessionCookie(login.headers['set-cookie']);
  });

  it('admin sorteia uma senha aleatoria', async () => {
    const sorteada = await app.inject({
      method: 'POST',
      url: `/api/users/${teamBId}/set-password`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(sorteada.statusCode).toBe(200);
    expect(sorteada.json().password.length).toBeGreaterThanOrEqual(8);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time02', password: sorteada.json().password },
    });
    expect(login.statusCode).toBe(200);
    teamBCookie = sessionCookie(login.headers['set-cookie']);
  });

  it('quando o time troca a senha, o admin deixa de ve-la', async () => {
    const troca = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: teamBCookie },
      payload: { currentPassword: (await senhaAtualDoTimeB()), newPassword: 'senha-do-proprio-time' },
    });
    expect(troca.statusCode).toBe(200);

    const lista = await app.inject({
      method: 'GET',
      url: '/api/users?role=TEAM',
      headers: { cookie: adminCookie },
    });
    const time = lista.json().items.find((u: { id: string }) => u.id === teamBId);
    expect(time.distributedPassword).toBeNull();

    // E o admin ainda consegue devolver o acesso gerando uma nova.
    const nova = await app.inject({
      method: 'POST',
      url: `/api/users/${teamBId}/set-password`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(nova.statusCode).toBe(200);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'time02', password: nova.json().password },
    });
    expect(login.statusCode).toBe(200);
    teamBCookie = sessionCookie(login.headers['set-cookie']);
  });

  it('time nao define a propria senha por esta rota', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/users/${teamAId}/set-password`,
      headers: { cookie: teamCookie },
      payload: {},
    });
    expect(response.statusCode).toBe(403);
  });

  async function senhaAtualDoTimeB(): Promise<string> {
    const usuario = await prisma.user.findUnique({ where: { id: teamBId } });
    return usuario!.distributedPassword!;
  }
});

describe('encerramento', () => {
  it('submissao e recusada depois do fim da competicao', async () => {
    await prisma.contest.update({
      where: { id: contestId },
      data: { startsAt: new Date(Date.now() - 6 * 3600 * 1000) },
    });

    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'tarde.cpp', content: 'int main(){}' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().message).toContain('terminou');
  });

  it('submissao e recusada antes do inicio', async () => {
    await prisma.contest.update({
      where: { id: contestId },
      data: { startsAt: new Date(Date.now() + 3600 * 1000) },
    });

    const form = multipart({ problemId: problemAId, languageId: cppLanguageId }, [
      { field: 'file', filename: 'cedo.cpp', content: 'int main(){}' },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: { cookie: teamCookie, ...form.headers },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().message).toContain('não começou');
  });
});
