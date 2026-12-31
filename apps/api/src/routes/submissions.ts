import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { canJudge, canSeeUnfrozenScoreboard } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { booleanQuery } from '../lib/query.js';
import {
  safeFileName,
  sha256,
  storeFile,
  requireStoredFile,
  streamStoredFile,
  submissionPath,
} from '../lib/storage.js';
import { clientIp } from '../plugins/auth.js';
import {
  assertSubmissionAllowed,
  contestStatus,
  requireActiveContest,
  resolveContest,
  teamCanSeeVerdict,
} from '../services/contest.service.js';
import {
  assertSubmissionRate,
  assertTeamInContest,
  createSubmission,
} from '../services/submission.service.js';

const listQuerySchema = z.object({
  contestId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  problemId: z.string().uuid().optional(),
  verdict: z.string().optional(),
  onlyPending: booleanQuery.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const submissionRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Envio de solucao pelo time.
   *
   * O fluxo e deliberadamente rigoroso: valida janela da competicao,
   * inscricao do time, linguagem habilitada, extensao do arquivo, tamanho e
   * ritmo de envio antes de gravar qualquer coisa.
   */
  app.post(
    '/',
    {
      onRequest: [app.requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const user = request.currentUser!;
      if (user.role !== 'TEAM') {
        throw forbidden('Apenas times podem submeter soluções.');
      }

      const contest = await requireActiveContest();
      assertSubmissionAllowed(contest);
      await assertTeamInContest(contest.id, user.id);
      await assertSubmissionRate(contest.id, user.id, env.SUBMISSION_RATE_PER_MINUTE);

      const uploaded = await request.file({ limits: { fileSize: contest.maxSourceSizeBytes } });
      if (!uploaded) throw badRequest('Envie o arquivo com o código-fonte.');

      const fields = uploaded.fields as Record<string, { value?: unknown } | undefined>;
      const problemId = String(fields.problemId?.value ?? '');
      const languageId = String(fields.languageId?.value ?? '');
      if (!problemId || !languageId) {
        throw badRequest('Informe o problema e a linguagem.');
      }

      const buffer = await uploaded.toBuffer().catch(() => {
        throw badRequest(
          `Arquivo maior que o limite de ${Math.floor(contest.maxSourceSizeBytes / 1024)} KB.`,
        );
      });
      if (uploaded.file.truncated) {
        throw badRequest(
          `Arquivo maior que o limite de ${Math.floor(contest.maxSourceSizeBytes / 1024)} KB.`,
        );
      }
      if (buffer.byteLength === 0) throw badRequest('O arquivo enviado está vazio.');

      const [problem, language] = await Promise.all([
        prisma.problem.findUnique({ where: { id: problemId } }),
        prisma.language.findUnique({ where: { id: languageId } }),
      ]);

      if (!problem || problem.contestId !== contest.id || !problem.visible) {
        throw notFound('Problema não encontrado nesta competição.');
      }
      if (!language || !language.enabled) {
        throw badRequest('Linguagem indisponível.');
      }

      const originalName = safeFileName(uploaded.filename, 'solucao');
      const extension = originalName.includes('.')
        ? originalName.split('.').pop()!.toLowerCase()
        : '';
      if (!language.extensions.map((value) => value.toLowerCase()).includes(extension)) {
        throw badRequest(
          `A extensão ".${extension}" não corresponde a ${language.name}. Esperado: ${language.extensions
            .map((value) => `.${value}`)
            .join(', ')}.`,
        );
      }

      // Recalcula o tempo de prova no servidor: o relogio do time nao importa.
      const status = contestStatus(contest);
      const contestSeconds = Math.max(0, Math.min(status.elapsedSeconds, contest.durationSeconds - 1));

      const submissionId = crypto.randomUUID();
      const relativePath = submissionPath(submissionId, originalName);
      await storeFile(relativePath, buffer);

      const submission = await createSubmission({
        contest,
        teamId: user.id,
        problemId,
        languageId,
        contestSeconds,
        sourceFileName: originalName,
        sourcePath: relativePath,
        sourceHash: sha256(buffer),
        sourceBytes: buffer.byteLength,
        ip: clientIp(request),
      });

      return reply.code(201).send({
        id: submission.id,
        number: submission.number,
        problem: { letter: submission.problem.letter, name: submission.problem.name },
        language: submission.language.name,
        contestSeconds: submission.contestSeconds,
        submittedAt: submission.submittedAt.toISOString(),
        verdict: 'PENDING',
      });
    },
  );

  /** Lista de submissoes. O time so enxerga as proprias. */
  app.get('/', { onRequest: [app.requireAuth] }, async (request) => {
    const user = request.currentUser!;
    const query = listQuerySchema.parse(request.query);
    const contest = await resolveContest(query.contestId);
    const privileged = canSeeUnfrozenScoreboard(user.role) || user.role === 'STAFF';

    const teamId = privileged ? query.teamId : user.id;
    if (!privileged && user.role !== 'TEAM') {
      throw forbidden('Perfil sem acesso a lista de submissões.');
    }

    const where = {
      contestId: contest.id,
      ...(teamId ? { teamId } : {}),
      ...(query.problemId ? { problemId: query.problemId } : {}),
      ...(query.onlyPending ? { released: false } : {}),
      ...(query.verdict ? { verdict: query.verdict as never } : {}),
    };

    const [total, submissions] = await Promise.all([
      prisma.submission.count({ where }),
      prisma.submission.findMany({
        where,
        orderBy: { number: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          problem: { select: { letter: true, name: true, colorHex: true, colorName: true } },
          language: { select: { name: true, code: true } },
          team: { select: { id: true, teamName: true, fullName: true, institution: true } },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: submissions.map((submission) => {
        const visible =
          privileged || teamCanSeeVerdict(contest, submission.contestSeconds);
        return {
          id: submission.id,
          number: submission.number,
          contestSeconds: submission.contestSeconds,
          submittedAt: submission.submittedAt.toISOString(),
          problem: submission.problem,
          language: submission.language,
          team: privileged
            ? {
                id: submission.team.id,
                name: submission.team.teamName ?? submission.team.fullName,
                institution: submission.team.institution,
              }
            : undefined,
          // Enquanto nao liberado (ou durante o blind), o time ve PENDING.
          verdict: submission.released && visible ? submission.verdict : 'PENDING',
          released: submission.released && visible,
          autoVerdict: privileged ? submission.autoVerdict : undefined,
          executionTimeMs: privileged || submission.released ? submission.executionTimeMs : null,
          judgeComment: submission.released ? submission.judgeComment : null,
          // O time so ve a saida do compilador depois da resposta liberada --
          // antes disso seria um canal de informacao sobre os casos de teste.
          compileOutput:
            privileged || (submission.released && submission.verdict === 'COMPILATION_ERROR')
              ? submission.compileOutput
              : null,
        };
      }),
    };
  });

  app.get('/:id', { onRequest: [app.requireAuth] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const user = request.currentUser!;

    const submission = await prisma.submission.findUnique({
      where: { id },
      include: {
        problem: true,
        language: true,
        team: { select: { id: true, teamName: true, fullName: true, institution: true } },
        contest: true,
        results: { orderBy: { testIndex: 'asc' } },
        judgedBy: { select: { username: true, fullName: true } },
      },
    });
    if (!submission) throw notFound('Submissão não encontrada.');

    const privileged = canJudge(user.role) || user.role === 'SITE';
    if (!privileged && submission.teamId !== user.id) {
      throw forbidden('Esta submissão não é sua.');
    }

    const visible =
      privileged || teamCanSeeVerdict(submission.contest, submission.contestSeconds);
    const released = submission.released && visible;

    return {
      id: submission.id,
      number: submission.number,
      contestSeconds: submission.contestSeconds,
      submittedAt: submission.submittedAt.toISOString(),
      problem: {
        id: submission.problem.id,
        letter: submission.problem.letter,
        name: submission.problem.name,
        colorHex: submission.problem.colorHex,
        colorName: submission.problem.colorName,
        timeLimitMs: submission.problem.timeLimitMs,
        memoryLimitMb: submission.problem.memoryLimitMb,
      },
      language: { id: submission.language.id, name: submission.language.name },
      team: privileged
        ? {
            id: submission.team.id,
            name: submission.team.teamName ?? submission.team.fullName,
            institution: submission.team.institution,
          }
        : undefined,
      verdict: released ? submission.verdict : 'PENDING',
      released,
      sourceFileName: submission.sourceFileName,
      sourceBytes: submission.sourceBytes,
      judgeComment: released ? submission.judgeComment : null,
      executionTimeMs: privileged || released ? submission.executionTimeMs : null,
      memoryKb: privileged ? submission.memoryKb : null,
      compileOutput:
        privileged || (released && submission.verdict === 'COMPILATION_ERROR')
          ? submission.compileOutput
          : null,
      // Detalhes por caso de teste sao informacao de juiz: entregar ao time
      // durante a prova revelaria os testes.
      autoVerdict: privileged ? submission.autoVerdict : undefined,
      judgeMessage: privileged ? submission.judgeMessage : undefined,
      judgeHost: privileged ? submission.judgeHost : undefined,
      judgedBy: privileged ? submission.judgedBy : undefined,
      totalTests: privileged ? submission.totalTests : undefined,
      passedTests: privileged ? submission.passedTests : undefined,
      failedTestIndex: privileged ? submission.failedTestIndex : undefined,
      results: privileged ? submission.results : undefined,
    };
  });

  /** Download do fonte: o proprio time ou a organizacao. */
  app.get('/:id/source', { onRequest: [app.requireAuth] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const user = request.currentUser!;

    const submission = await prisma.submission.findUnique({ where: { id } });
    if (!submission) throw notFound('Submissão não encontrada.');

    const privileged = canJudge(user.role) || user.role === 'SITE';
    if (!privileged && submission.teamId !== user.id) {
      throw forbidden('Esta submissão não é sua.');
    }

    await requireStoredFile(submission.sourcePath);
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${submission.sourceFileName.replace(/"/g, '')}"`,
    );
    return reply.send(streamStoredFile(submission.sourcePath));
  });
};
