import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { judgeDecisionSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { booleanQuery, paginacao, paginationQuery } from '../lib/query.js';
import { readStoredFile } from '../lib/storage.js';
import { clientIp } from '../plugins/auth.js';
import { resolveContest } from '../services/contest.service.js';
import { SILENCIO_MS, pruneJudgeHosts } from '../services/judge-host.service.js';
import { queueStats } from '../services/queue.service.js';
import { applyJudgeDecision, rejudge } from '../services/submission.service.js';

/**
 * Rotas do juiz humano: fila de revisao, leitura do fonte, veredito e
 * rejulgamento. No modo REVIEW, nada chega ao time sem passar por aqui.
 */
export const judgingRoutes: FastifyPluginAsync = async (app) => {
  const requireJudge = app.requireRole('ADMIN', 'JUDGE');

  /** Fila de julgamento: o que o autojudge respondeu e aguarda confirmacao. */
  app.get('/queue', { onRequest: [requireJudge] }, async (request) => {
    const query = z
      .object({
        contestId: z.string().uuid().optional(),
        includeReleased: booleanQuery.default(false),
        ...paginationQuery,
      })
      .parse(request.query);

    const contest = await resolveContest(query.contestId);

    const where = {
      contestId: contest.id,
      ...(query.includeReleased ? {} : { released: false }),
    };

    const total = await prisma.submission.count({ where });
    const submissions = await prisma.submission.findMany({
      where,
      orderBy: [{ released: 'asc' as const }, { number: 'asc' as const }],
      ...paginacao(query),
      include: {
        problem: { select: { letter: true, name: true, colorHex: true, colorName: true } },
        language: { select: { name: true, code: true } },
        team: { select: { id: true, teamName: true, fullName: true, institution: true } },
        tasks: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });

    return {
      contestId: contest.id,
      total,
      page: query.page,
      pageSize: query.pageSize,
      stats: await queueStats(),
      items: submissions.map((submission) => ({
        id: submission.id,
        number: submission.number,
        contestSeconds: submission.contestSeconds,
        submittedAt: submission.submittedAt.toISOString(),
        team: {
          id: submission.team.id,
          name: submission.team.teamName ?? submission.team.fullName,
          institution: submission.team.institution,
        },
        problem: submission.problem,
        language: submission.language,
        verdict: submission.verdict,
        autoVerdict: submission.autoVerdict,
        released: submission.released,
        executionTimeMs: submission.executionTimeMs,
        memoryKb: submission.memoryKb,
        passedTests: submission.passedTests,
        totalTests: submission.totalTests,
        failedTestIndex: submission.failedTestIndex,
        judgeHost: submission.judgeHost,
        judgeMessage: submission.judgeMessage,
        taskState: submission.tasks[0]?.state ?? null,
      })),
    };
  });

  /** Fonte da submissao, para o juiz ler antes de decidir. */
  app.get('/:id/source', { onRequest: [requireJudge] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const submission = await prisma.submission.findUnique({
      where: { id },
      include: { language: true },
    });
    if (!submission) throw notFound('Submissão não encontrada.');

    const content = await readStoredFile(submission.sourcePath);
    return {
      fileName: submission.sourceFileName,
      language: submission.language.code,
      bytes: submission.sourceBytes,
      content: content.toString('utf8'),
    };
  });

  /** Veredito manual (confirma o do autojudge ou substitui). */
  app.post('/:id/decision', { onRequest: [requireJudge] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = judgeDecisionSchema.parse(request.body);

    await applyJudgeDecision({
      submissionId: id,
      verdict: body.verdict,
      judgeComment: body.judgeComment ?? null,
      release: body.release,
      judgeId: request.currentUser!.id,
      ip: clientIp(request),
    });

    return { ok: true };
  });

  /**
   * Confirmacao em lote: libera todas as submissoes cujo veredito do autojudge
   * o juiz aceita como esta. Existe porque uma prova gera centenas de runs e
   * clicar uma a uma nao e viavel na pratica.
   */
  app.post('/release-batch', { onRequest: [requireJudge] }, async (request) => {
    const body = z
      .object({ submissionIds: z.array(z.string().uuid()).min(1).max(500) })
      .parse(request.body);

    const submissions = await prisma.submission.findMany({
      where: { id: { in: body.submissionIds }, released: false, autoVerdict: { not: null } },
      select: { id: true, autoVerdict: true },
    });

    let released = 0;
    for (const submission of submissions) {
      if (!submission.autoVerdict || submission.autoVerdict === 'JUDGING_ERROR') continue;
      await applyJudgeDecision({
        submissionId: submission.id,
        verdict: submission.autoVerdict,
        judgeComment: null,
        release: true,
        judgeId: request.currentUser!.id,
        ip: clientIp(request),
      });
      released += 1;
    }

    return { ok: true, released, skipped: body.submissionIds.length - released };
  });

  /** Rejulgamento (caso de teste corrigido, limite ajustado, etc.). */
  app.post('/rejudge', { onRequest: [requireJudge] }, async (request) => {
    const body = z
      .object({
        submissionIds: z.array(z.string().uuid()).max(5000).optional(),
        problemId: z.string().uuid().optional(),
        contestId: z.string().uuid().optional(),
        reason: z.string().trim().min(3).max(500),
        keepCurrentVerdict: z.boolean().default(true),
      })
      .parse(request.body);

    let ids = body.submissionIds ?? [];
    if (ids.length === 0 && body.problemId) {
      const rows = await prisma.submission.findMany({
        where: { problemId: body.problemId },
        select: { id: true },
      });
      ids = rows.map((row) => row.id);
    }

    const count = await rejudge({
      submissionIds: ids,
      actorId: request.currentUser!.id,
      ip: clientIp(request),
      reason: body.reason,
      keepCurrentVerdict: body.keepCurrentVerdict,
    });

    return { ok: true, requeued: count };
  });

  /** Estado dos autojudges: quem esta vivo e ha quanto tempo. */
  app.get('/hosts', { onRequest: [requireJudge] }, async () => {
    const hosts = await prisma.judgeHost.findMany({ orderBy: { hostname: 'asc' } });
    const nowMs = Date.now();
    return {
      hosts: hosts.map((host) => {
        // Tres coisas diferentes que o painel nao pode misturar: um autojudge
        // desabilitado continua mandando heartbeat, e um desligado de proposito
        // nao e o mesmo que um que caiu -- vermelho tem que significar problema.
        const parado = host.stoppedAt !== null;
        const respondendo = !parado && nowMs - host.lastSeenAt.getTime() < SILENCIO_MS;
        return {
          hostname: host.hostname,
          enabled: host.enabled,
          lastSeenSecondsAgo: Math.floor((nowMs - host.lastSeenAt.getTime()) / 1000),
          responding: respondendo,
          stopped: parado,
          /** So julga quem esta respondendo E habilitado. */
          working: respondendo && host.enabled,
          totalJudged: host.totalJudged,
          version: host.version,
          languages: host.languages,
        };
      }),
      queue: await queueStats(),
    };
  });

  /**
   * Remove o registro de um autojudge.
   *
   * Nao desliga o servico -- ele se registra de novo se voltar. Serve para
   * tirar do painel a maquina que foi desativada, para o operador nao ficar
   * olhando para uma linha vermelha que nao significa mais nada.
   */
  app.delete('/hosts/:hostname', { onRequest: [app.requireRole('ADMIN')] }, async (request) => {
    const { hostname } = z.object({ hostname: z.string().min(1).max(120) }).parse(request.params);

    const host = await prisma.judgeHost.findUnique({ where: { hostname } });
    if (!host) throw notFound('Autojudge não encontrado.');

    const vivo = host.stoppedAt === null && Date.now() - host.lastSeenAt.getTime() < SILENCIO_MS;
    if (vivo) {
      throw badRequest(
        'Este autojudge respondeu nos últimos 60 segundos. Pare o serviço antes de remover, ' +
          'senão ele se registra de novo sozinho.',
      );
    }

    await prisma.judgeHost.delete({ where: { hostname } });
    return { ok: true };
  });

  /**
   * Limpa de uma vez os autojudges que nao respondem.
   *
   * Existe porque quem testou o sistema antes da prova acumula linhas de
   * containers antigos, e nenhuma delas diz mais nada sobre o dia de hoje.
   */
  app.post('/hosts/prune', { onRequest: [app.requireRole('ADMIN')] }, async () => {
    const removed = await pruneJudgeHosts();
    return { ok: true, removed };
  });

  app.post('/hosts/:hostname/enabled', { onRequest: [app.requireRole('ADMIN')] }, async (request) => {
    const { hostname } = z.object({ hostname: z.string().min(1).max(120) }).parse(request.params);
    const body = z.object({ enabled: z.boolean() }).parse(request.body);
    await prisma.judgeHost.update({ where: { hostname }, data: { enabled: body.enabled } });
    return { ok: true };
  });
};
