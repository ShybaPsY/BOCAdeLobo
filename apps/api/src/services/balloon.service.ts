import type { Submission } from '@prisma/client';
import { prisma } from '../db.js';
import { realtime, now } from './events.js';

/**
 * Baloes.
 *
 * Na Maratona, cada problema tem uma cor e o time recebe um balao daquela cor
 * ao acertar. O sistema cria o registro assim que o veredito ACCEPTED e
 * liberado; o painel do staff mostra a fila por sede/sala e permite marcar
 * "peguei" e "entreguei", para dois voluntarios nao sairem com o mesmo balao.
 */

export async function createBalloonForAcceptedSubmission(
  submission: Pick<Submission, 'id' | 'contestId' | 'teamId' | 'problemId'>,
): Promise<void> {
  const existing = await prisma.balloon.findUnique({
    where: { teamId_problemId: { teamId: submission.teamId, problemId: submission.problemId } },
  });
  if (existing) return;

  const team = await prisma.user.findUnique({
    where: { id: submission.teamId },
    select: { unofficial: true },
  });

  // Primeiro a resolver: nenhum outro time oficial tem balao deste problema.
  const previousOfficial = await prisma.balloon.count({
    where: {
      problemId: submission.problemId,
      status: { not: 'CANCELLED' },
      team: { unofficial: false },
    },
  });

  // Quantos problemas o time ja tinha resolvido (contando este).
  const solvedCount = await prisma.submission.groupBy({
    by: ['problemId'],
    where: {
      contestId: submission.contestId,
      teamId: submission.teamId,
      verdict: 'ACCEPTED',
      released: true,
    },
  });

  const balloon = await prisma.balloon.create({
    data: {
      contestId: submission.contestId,
      teamId: submission.teamId,
      problemId: submission.problemId,
      submissionId: submission.id,
      firstToSolve: !team?.unofficial && previousOfficial === 0,
      solvedCount: solvedCount.length,
    },
  });

  realtime.publish({
    type: 'BALLOON_CREATED',
    contestId: submission.contestId,
    balloonId: balloon.id,
    teamId: submission.teamId,
    problemId: submission.problemId,
    firstToSolve: balloon.firstToSolve,
    at: now(),
  });
}

/**
 * Cancela o balao quando um juiz reverte um ACCEPTED (acontece: rejulgamento
 * apos correcao de caso de teste). Preferimos CANCELLED a apagar o registro
 * para o staff enxergar que o balao foi cancelado, caso ja tenha saido.
 */
export async function cancelBalloonForSubmission(
  teamId: string,
  problemId: string,
  contestId: string,
): Promise<void> {
  const balloon = await prisma.balloon.findUnique({
    where: { teamId_problemId: { teamId, problemId } },
  });
  if (!balloon || balloon.status === 'CANCELLED') return;

  // Se o time ainda tem outro ACCEPTED liberado nesse problema, mantem o balao.
  const stillAccepted = await prisma.submission.count({
    where: { teamId, problemId, verdict: 'ACCEPTED', released: true },
  });
  if (stillAccepted > 0) return;

  await prisma.balloon.update({
    where: { id: balloon.id },
    data: { status: 'CANCELLED' },
  });

  realtime.publish({
    type: 'BALLOON_UPDATED',
    contestId,
    balloonId: balloon.id,
    status: 'CANCELLED',
    at: now(),
  });
}
