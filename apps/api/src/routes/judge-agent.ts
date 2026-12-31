import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { VERDICTS } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { notFound } from '../lib/errors.js';
import { readStoredFile, requireStoredFile, streamStoredFile } from '../lib/storage.js';
import {
  claimNextTask,
  completeTask,
  extendLease,
  failTask,
  releaseTask,
} from '../services/queue.service.js';
import { allocateJudgeSlot, releaseJudgeSlot } from '../services/judge-host.service.js';
import { applyAutoJudgeResult } from '../services/submission.service.js';
import { realtime, now } from '../services/events.js';

/**
 * API interna consumida pelos autojudges.
 *
 * Autenticada por token compartilhado, nunca por sessao de usuario. Os
 * autojudges nao acessam o banco: pedem trabalho, baixam os arquivos de que
 * precisam e devolvem o resultado. Isso permite rodar autojudge em outra
 * maquina da sala sem expor o Postgres na rede.
 */
export const judgeAgentRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('onRequest', app.requireJudgeToken);

  /**
   * Pede uma vaga fixa (autojudge-01, autojudge-02, ...).
   *
   * Usado pelo autojudge que nao tem JUDGE_HOSTNAME definido -- o caso do
   * container, cujo nome de host e o id do container e muda a cada subida.
   */
  app.post('/slot', async (request) => {
    const body = z
      .object({
        version: z.string().max(60).optional(),
        languages: z.string().max(2000).optional(),
      })
      .parse(request.body ?? {});

    const vaga = await allocateJudgeSlot(body);
    realtime.publish({ type: 'JUDGE_HOST_UPDATED', hostname: vaga.hostname, at: now() });
    return vaga;
  });

  /** Devolve a vaga no desligamento limpo, para o proximo reaproveitar. */
  app.post('/release', async (request) => {
    const body = z.object({ hostname: z.string().min(1).max(120) }).parse(request.body);
    const liberada = await releaseJudgeSlot(body.hostname);
    if (liberada) {
      realtime.publish({ type: 'JUDGE_HOST_UPDATED', hostname: body.hostname, at: now() });
    }
    return { ok: liberada };
  });

  /** Registro/heartbeat do autojudge. */
  app.post('/register', async (request) => {
    const body = z
      .object({
        hostname: z.string().min(1).max(120),
        version: z.string().max(60).optional(),
        languages: z.string().max(2000).optional(),
      })
      .parse(request.body);

    const host = await prisma.judgeHost.upsert({
      where: { hostname: body.hostname },
      create: {
        hostname: body.hostname,
        version: body.version ?? null,
        languages: body.languages ?? null,
      },
      update: {
        lastSeenAt: new Date(),
        // Voltou a dar sinal: deixa de ser uma vaga parada.
        stoppedAt: null,
        version: body.version ?? null,
        languages: body.languages ?? null,
      },
    });

    realtime.publish({ type: 'JUDGE_HOST_UPDATED', hostname: host.hostname, at: now() });
    return { ok: true, enabled: host.enabled };
  });

  /**
   * Reivindica a proxima submissao e devolve tudo que o autojudge precisa:
   * fonte, configuracao da linguagem, limites e a lista de casos de teste.
   */
  app.post('/claim', async (request) => {
    const body = z.object({ hostname: z.string().min(1).max(120) }).parse(request.body);

    const host = await prisma.judgeHost.upsert({
      where: { hostname: body.hostname },
      create: { hostname: body.hostname },
      update: { lastSeenAt: new Date(), stoppedAt: null },
    });
    if (!host.enabled) return { task: null, reason: 'Autojudge desabilitado pela organização.' };

    const task = await claimNextTask(body.hostname);
    if (!task) return { task: null };

    const submission = await prisma.submission.findUnique({
      where: { id: task.submissionId },
      include: {
        language: true,
        problem: { include: { testCases: { orderBy: { index: 'asc' } } } },
      },
    });

    if (!submission) {
      await failTask(task.id, 'Submissão removida antes do julgamento.');
      return { task: null };
    }

    await prisma.judgeHost.update({
      where: { hostname: body.hostname },
      data: { activeTaskId: task.id },
    });

    const source = await readStoredFile(submission.sourcePath);

    return {
      task: {
        id: task.id,
        attempts: task.attempts,
        submission: {
          id: submission.id,
          number: submission.number,
          sourceFileName: submission.sourceFileName,
          sourceHash: submission.sourceHash,
          // O fonte vem inline: sao poucos KB e evita um round-trip a mais.
          source: source.toString('base64'),
        },
        language: {
          code: submission.language.code,
          name: submission.language.name,
          sourceFileName: submission.language.sourceFileName,
          compileCommand: submission.language.compileCommand,
          runCommand: submission.language.runCommand,
          compileTimeLimitSeconds: submission.language.compileTimeLimitSeconds,
          timeLimitMultiplier: submission.language.timeLimitMultiplier,
          memoryOverheadMb: submission.language.memoryOverheadMb,
          applyAddressSpaceLimit: submission.language.applyAddressSpaceLimit,
          mainClassDetection: submission.language.mainClassDetection,
        },
        problem: {
          id: submission.problem.id,
          letter: submission.problem.letter,
          timeLimitMs: submission.problem.timeLimitMs,
          memoryLimitMb: submission.problem.memoryLimitMb,
          outputLimitKb: submission.problem.outputLimitKb,
          comparisonMode: submission.problem.comparisonMode,
          floatAbsoluteTolerance: submission.problem.floatAbsoluteTolerance,
          floatRelativeTolerance: submission.problem.floatRelativeTolerance,
          reportPresentationError: submission.problem.reportPresentationError,
          caseSensitive: submission.problem.caseSensitive,
          checkerSource: submission.problem.checkerSource,
        },
        testCases: submission.problem.testCases.map((test) => ({
          id: test.id,
          index: test.index,
          inputHash: test.inputHash,
          expectedHash: test.expectedHash,
          inputBytes: test.inputBytes,
          expectedBytes: test.expectedBytes,
        })),
      },
    };
  });

  /** Renova o lease de uma tarefa demorada. */
  app.post('/heartbeat', async (request) => {
    const body = z
      .object({ hostname: z.string().min(1).max(120), taskId: z.string().uuid().optional() })
      .parse(request.body);

    // Upsert e nao update: se o operador removeu esta linha do painel enquanto
    // a maquina ainda estava viva, o heartbeat nao pode passar a dar erro.
    await prisma.judgeHost.upsert({
      where: { hostname: body.hostname },
      create: { hostname: body.hostname },
      update: { lastSeenAt: new Date(), stoppedAt: null },
    });

    if (body.taskId) {
      const extended = await extendLease(body.taskId, body.hostname);
      // Lease perdido significa que outro autojudge assumiu: abortar o trabalho.
      return { ok: true, keepGoing: extended };
    }
    return { ok: true, keepGoing: true };
  });

  app.get('/testcase/:id/input', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const test = await prisma.testCase.findUnique({ where: { id } });
    if (!test) throw notFound('Caso de teste não encontrado.');
    await requireStoredFile(test.inputPath);
    reply.header('Content-Type', 'application/octet-stream');
    return reply.send(streamStoredFile(test.inputPath));
  });

  app.get('/testcase/:id/expected', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const test = await prisma.testCase.findUnique({ where: { id } });
    if (!test) throw notFound('Caso de teste não encontrado.');
    await requireStoredFile(test.expectedPath);
    reply.header('Content-Type', 'application/octet-stream');
    return reply.send(streamStoredFile(test.expectedPath));
  });

  const resultSchema = z.object({
    hostname: z.string().min(1).max(120),
    taskId: z.string().uuid(),
    submissionId: z.string().uuid(),
    verdict: z.enum(VERDICTS),
    executionTimeMs: z.number().int().min(0).nullable(),
    cpuTimeMs: z.number().int().min(0).nullable(),
    memoryKb: z.number().int().min(0).nullable(),
    failedTestIndex: z.number().int().min(0).nullable(),
    totalTests: z.number().int().min(0),
    passedTests: z.number().int().min(0),
    compileOutput: z.string().max(200000).nullable(),
    judgeMessage: z.string().max(8000).nullable(),
    testResults: z
      .array(
        z.object({
          testIndex: z.number().int().min(0),
          verdict: z.enum(VERDICTS),
          executionTimeMs: z.number().int().min(0),
          cpuTimeMs: z.number().int().min(0),
          memoryKb: z.number().int().min(0),
          exitCode: z.number().int().nullable(),
          signal: z.number().int().nullable(),
          message: z.string().max(2000).nullable(),
        }),
      )
      .max(2000)
      .default([]),
  });

  /** Resultado final de uma tarefa. */
  app.post('/result', async (request) => {
    const body = resultSchema.parse(request.body);

    await applyAutoJudgeResult(body.submissionId, {
      verdict: body.verdict,
      executionTimeMs: body.executionTimeMs,
      cpuTimeMs: body.cpuTimeMs,
      memoryKb: body.memoryKb,
      failedTestIndex: body.failedTestIndex,
      totalTests: body.totalTests,
      passedTests: body.passedTests,
      compileOutput: body.compileOutput,
      judgeMessage: body.judgeMessage,
      judgeHost: body.hostname,
      testResults: body.testResults,
    });

    await completeTask(body.taskId);
    await prisma.judgeHost.update({
      where: { hostname: body.hostname },
      data: { lastSeenAt: new Date(), activeTaskId: null, totalJudged: { increment: 1 } },
    });

    return { ok: true };
  });

  /**
   * Falha transitoria (docker indisponivel, disco cheio): devolve a tarefa
   * para a fila em vez de reprovar o time por um problema de infraestrutura.
   */
  app.post('/abandon', async (request) => {
    const body = z
      .object({
        hostname: z.string().min(1).max(120),
        taskId: z.string().uuid(),
        error: z.string().max(2000),
        permanent: z.boolean().default(false),
      })
      .parse(request.body);

    if (body.permanent) await failTask(body.taskId, body.error);
    else await releaseTask(body.taskId, body.error);

    await prisma.judgeHost.update({
      where: { hostname: body.hostname },
      data: { lastSeenAt: new Date(), activeTaskId: null },
    });

    return { ok: true };
  });
};
