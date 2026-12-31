import type { Contest, Prisma, Verdict } from '@prisma/client';
import { prisma } from '../db.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { cancelBalloonForSubmission, createBalloonForAcceptedSubmission } from './balloon.service.js';
import { invalidateScoreboard } from './scoreboard.service.js';
import { enqueue } from './queue.service.js';
import { realtime, now } from './events.js';

/**
 * Aloca o numero sequencial da submissao dentro da competicao (o "run id"
 * que a equipe cita ao pedir revisao). Feito com advisory lock por competicao
 * para dois times submetendo no mesmo instante nao colidirem.
 */
async function nextSubmissionNumber(tx: Prisma.TransactionClient, contestId: string): Promise<number> {
  // hashtext e estavel dentro da mesma versao do Postgres, o que basta: o lock
  // so precisa ser consistente durante esta transacao.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`submission:${contestId}`}))`;
  const last = await tx.submission.findFirst({
    where: { contestId },
    orderBy: { number: 'desc' },
    select: { number: true },
  });
  return (last?.number ?? 0) + 1;
}

export interface CreateSubmissionInput {
  contest: Contest;
  teamId: string;
  problemId: string;
  languageId: string;
  contestSeconds: number;
  sourceFileName: string;
  sourcePath: string;
  sourceHash: string;
  sourceBytes: number;
  ip: string | null;
}

export async function createSubmission(input: CreateSubmissionInput) {
  const submission = await prisma.$transaction(async (tx) => {
    const number = await nextSubmissionNumber(tx, input.contest.id);
    return tx.submission.create({
      data: {
        contestId: input.contest.id,
        teamId: input.teamId,
        problemId: input.problemId,
        languageId: input.languageId,
        number,
        contestSeconds: input.contestSeconds,
        sourcePath: input.sourcePath,
        sourceFileName: input.sourceFileName,
        sourceHash: input.sourceHash,
        sourceBytes: input.sourceBytes,
        ip: input.ip,
        verdict: 'PENDING',
      },
      include: { problem: true, language: true },
    });
  });

  await enqueue(submission.id);
  invalidateScoreboard(input.contest.id);

  realtime.publish({
    type: 'SUBMISSION_CREATED',
    contestId: input.contest.id,
    submissionId: submission.id,
    teamId: input.teamId,
    problemId: input.problemId,
    at: now(),
  });

  return submission;
}

export interface AutoJudgeResult {
  verdict: Verdict;
  executionTimeMs: number | null;
  cpuTimeMs: number | null;
  memoryKb: number | null;
  failedTestIndex: number | null;
  totalTests: number;
  passedTests: number;
  compileOutput: string | null;
  judgeMessage: string | null;
  judgeHost: string;
  testResults: Array<{
    testIndex: number;
    verdict: Verdict;
    executionTimeMs: number;
    cpuTimeMs: number;
    memoryKb: number;
    exitCode: number | null;
    signal: number | null;
    message: string | null;
  }>;
}

/**
 * Grava o resultado do autojudge.
 *
 * No modo REVIEW (padrao para prova oficial) o veredito fica retido: o time
 * continua vendo "aguardando julgamento" ate um juiz confirmar. No modo AUTO
 * a resposta e liberada na hora.
 */
export async function applyAutoJudgeResult(
  submissionId: string,
  result: AutoJudgeResult,
): Promise<void> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: { contest: true },
  });
  if (!submission) throw notFound('Submissão não encontrada.');

  const autoRelease = submission.contest.judgingMode === 'AUTO' && result.verdict !== 'JUDGING_ERROR';

  await prisma.$transaction(async (tx) => {
    await tx.testResult.deleteMany({ where: { submissionId } });
    if (result.testResults.length > 0) {
      await tx.testResult.createMany({
        data: result.testResults.map((test) => ({ ...test, submissionId })),
      });
    }

    await tx.submission.update({
      where: { id: submissionId },
      data: {
        autoVerdict: result.verdict,
        verdict: autoRelease ? result.verdict : submission.verdict,
        released: autoRelease ? true : submission.released,
        releasedAt: autoRelease ? new Date() : submission.releasedAt,
        executionTimeMs: result.executionTimeMs,
        cpuTimeMs: result.cpuTimeMs,
        memoryKb: result.memoryKb,
        failedTestIndex: result.failedTestIndex,
        totalTests: result.totalTests,
        passedTests: result.passedTests,
        compileOutput: truncate(result.compileOutput, 20000),
        judgeMessage: truncate(result.judgeMessage, 4000),
        judgeHost: result.judgeHost,
      },
    });
  });

  if (autoRelease && result.verdict === 'ACCEPTED') {
    await createBalloonForAcceptedSubmission(submission);
  }

  invalidateScoreboard(submission.contestId);
  realtime.publish({
    type: 'SUBMISSION_UPDATED',
    contestId: submission.contestId,
    submissionId,
    teamId: submission.teamId,
    problemId: submission.problemId,
    verdict: autoRelease ? result.verdict : 'PENDING',
    released: autoRelease,
    at: now(),
  });
  if (autoRelease) {
    realtime.publish({ type: 'SCOREBOARD_UPDATED', contestId: submission.contestId, at: now() });
  }
}

/** Decisao de um juiz humano sobre uma submissao. */
export async function applyJudgeDecision(input: {
  submissionId: string;
  verdict: Verdict;
  judgeComment: string | null;
  release: boolean;
  judgeId: string;
  ip: string | null;
}): Promise<void> {
  const submission = await prisma.submission.findUnique({
    where: { id: input.submissionId },
    include: { contest: true },
  });
  if (!submission) throw notFound('Submissão não encontrada.');

  const wasAcceptedAndReleased = submission.released && submission.verdict === 'ACCEPTED';

  await prisma.submission.update({
    where: { id: input.submissionId },
    data: {
      verdict: input.verdict,
      released: input.release,
      releasedAt: input.release ? (submission.releasedAt ?? new Date()) : null,
      judgedById: input.judgeId,
      judgedAt: new Date(),
      judgeComment: truncate(input.judgeComment, 4000),
    },
  });

  const isAcceptedAndReleased = input.release && input.verdict === 'ACCEPTED';
  if (isAcceptedAndReleased) {
    await createBalloonForAcceptedSubmission(submission);
  } else if (wasAcceptedAndReleased) {
    await cancelBalloonForSubmission(submission.teamId, submission.problemId, submission.contestId);
  }

  await audit({
    actorId: input.judgeId,
    action: 'SUBMISSION_JUDGED',
    entityType: 'Submission',
    entityId: input.submissionId,
    detail: {
      number: submission.number,
      from: submission.verdict,
      to: input.verdict,
      autoVerdict: submission.autoVerdict,
      released: input.release,
    },
    ip: input.ip,
  });

  invalidateScoreboard(submission.contestId);
  realtime.publish({
    type: 'SUBMISSION_UPDATED',
    contestId: submission.contestId,
    submissionId: input.submissionId,
    teamId: submission.teamId,
    problemId: submission.problemId,
    verdict: input.release ? input.verdict : 'PENDING',
    released: input.release,
    at: now(),
  });
  realtime.publish({ type: 'SCOREBOARD_UPDATED', contestId: submission.contestId, at: now() });
}

/**
 * Recoloca submissoes na fila. Usado quando um caso de teste estava errado --
 * o cenario em que rejulgar rapido e a diferenca entre corrigir e anular.
 */
export async function rejudge(input: {
  submissionIds: string[];
  actorId: string;
  ip: string | null;
  reason: string;
  /** Manter o veredito atual visivel ate o novo sair (evita placar piscando). */
  keepCurrentVerdict: boolean;
}): Promise<number> {
  if (input.submissionIds.length === 0) return 0;

  const submissions = await prisma.submission.findMany({
    where: { id: { in: input.submissionIds } },
    select: { id: true, contestId: true, teamId: true, problemId: true },
  });
  if (submissions.length === 0) return 0;

  await prisma.$transaction(async (tx) => {
    if (!input.keepCurrentVerdict) {
      await tx.submission.updateMany({
        where: { id: { in: submissions.map((s) => s.id) } },
        data: { verdict: 'PENDING', released: false, releasedAt: null },
      });
    }
    await tx.submission.updateMany({
      where: { id: { in: submissions.map((s) => s.id) } },
      data: { autoVerdict: null, judgeMessage: null },
    });
    await tx.judgingTask.createMany({
      data: submissions.map((s) => ({ submissionId: s.id, priority: 50 })),
    });
  });

  await audit({
    actorId: input.actorId,
    action: 'SUBMISSION_REJUDGE',
    entityType: 'Submission',
    entityId: null,
    detail: { count: submissions.length, reason: input.reason, ids: input.submissionIds.slice(0, 200) },
    ip: input.ip,
  });

  const contestIds = new Set(submissions.map((s) => s.contestId));
  for (const contestId of contestIds) {
    invalidateScoreboard(contestId);
    realtime.publish({ type: 'SCOREBOARD_UPDATED', contestId, at: now() });
  }

  return submissions.length;
}

/** Confere se o time realmente participa da competicao antes de aceitar envio. */
export async function assertTeamInContest(contestId: string, teamId: string): Promise<void> {
  const membership = await prisma.contestTeam.findUnique({
    where: { contestId_userId: { contestId, userId: teamId } },
  });
  if (!membership) {
    throw forbidden('Seu usuário não está inscrito nesta competição.');
  }
}

/** Anti-flood: limita submissoes por minuto de um mesmo time. */
export async function assertSubmissionRate(
  contestId: string,
  teamId: string,
  maxPerMinute: number,
): Promise<void> {
  const since = new Date(Date.now() - 60_000);
  const recent = await prisma.submission.count({
    where: { contestId, teamId, submittedAt: { gte: since } },
  });
  if (recent >= maxPerMinute) {
    throw conflict('Muitas submissões em pouco tempo. Aguarde alguns segundos e tente de novo.');
  }
}

function truncate(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  return value.length <= max ? value : `${value.slice(0, max)}\n[...saida truncada...]`;
}
