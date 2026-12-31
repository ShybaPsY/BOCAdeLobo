import { prisma } from '../db.js';
import { env } from '../env.js';

/**
 * Fila de julgamento sobre o proprio PostgreSQL.
 *
 * `FOR UPDATE SKIP LOCKED` permite que varios autojudges peguem tarefas
 * diferentes em paralelo sem broker externo. Cada tarefa e entregue com um
 * "lease": se o autojudge morrer (queda de energia na sala, container morto),
 * o lease expira e a tarefa volta para a fila sozinha.
 */

export interface ClaimedTask {
  id: string;
  submissionId: string;
  attempts: number;
}

interface ClaimRow {
  id: string;
  submissionId: string;
  attempts: number;
}

export async function enqueue(submissionId: string, priority = 100): Promise<void> {
  await prisma.judgingTask.create({ data: { submissionId, priority } });
}

/**
 * Reivindica a proxima tarefa. Retorna null quando a fila esta vazia.
 * Tarefas cujo lease expirou sao reaproveitadas na mesma consulta.
 */
export async function claimNextTask(hostname: string): Promise<ClaimedTask | null> {
  const leaseSeconds = env.JUDGING_LEASE_SECONDS;
  const rows = await prisma.$queryRaw<ClaimRow[]>`
    UPDATE "JudgingTask" AS t
    SET "state" = 'CLAIMED',
        "claimedBy" = ${hostname},
        "claimedAt" = now(),
        "leaseUntil" = now() + make_interval(secs => ${leaseSeconds}::double precision),
        "attempts" = t."attempts" + 1,
        "updatedAt" = now()
    WHERE t."id" = (
      SELECT inner_task."id"
      FROM "JudgingTask" AS inner_task
      WHERE inner_task."state" = 'QUEUED'
         OR (inner_task."state" = 'CLAIMED' AND inner_task."leaseUntil" < now())
      ORDER BY inner_task."priority" ASC, inner_task."createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING t."id", t."submissionId", t."attempts";
  `;

  const row = rows[0];
  if (!row) return null;

  // Excedeu as tentativas: a submissao precisa de um humano.
  if (row.attempts > env.JUDGING_MAX_ATTEMPTS) {
    await failTask(row.id, `Excedeu ${env.JUDGING_MAX_ATTEMPTS} tentativas de julgamento.`);
    return null;
  }

  return { id: row.id, submissionId: row.submissionId, attempts: row.attempts };
}

/** Renova o lease de uma tarefa longa (problema com muitos casos de teste). */
export async function extendLease(taskId: string, hostname: string): Promise<boolean> {
  const result = await prisma.judgingTask.updateMany({
    where: { id: taskId, claimedBy: hostname, state: 'CLAIMED' },
    data: { leaseUntil: new Date(Date.now() + env.JUDGING_LEASE_SECONDS * 1000) },
  });
  return result.count > 0;
}

export async function completeTask(taskId: string): Promise<void> {
  await prisma.judgingTask.update({
    where: { id: taskId },
    data: { state: 'DONE', finishedAt: new Date(), leaseUntil: null },
  });
}

/** Devolve a tarefa para a fila (falha transitoria no autojudge). */
export async function releaseTask(taskId: string, error: string): Promise<void> {
  await prisma.judgingTask.update({
    where: { id: taskId },
    data: { state: 'QUEUED', claimedBy: null, claimedAt: null, leaseUntil: null, error },
  });
}

export async function failTask(taskId: string, error: string): Promise<void> {
  const task = await prisma.judgingTask.update({
    where: { id: taskId },
    data: { state: 'FAILED', finishedAt: new Date(), leaseUntil: null, error },
  });
  // Marca a submissao para o juiz ver que precisa de atencao manual.
  await prisma.submission.update({
    where: { id: task.submissionId },
    data: { autoVerdict: 'JUDGING_ERROR', judgeMessage: error },
  });
}

export interface QueueStats {
  queued: number;
  claimed: number;
  failed: number;
  oldestQueuedSeconds: number | null;
}

export async function queueStats(): Promise<QueueStats> {
  const [queued, claimed, failed, oldest] = await Promise.all([
    prisma.judgingTask.count({ where: { state: 'QUEUED' } }),
    prisma.judgingTask.count({ where: { state: 'CLAIMED' } }),
    prisma.judgingTask.count({ where: { state: 'FAILED' } }),
    prisma.judgingTask.findFirst({
      where: { state: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
  ]);

  return {
    queued,
    claimed,
    failed,
    oldestQueuedSeconds: oldest
      ? Math.floor((Date.now() - oldest.createdAt.getTime()) / 1000)
      : null,
  };
}

/**
 * Recoloca na fila tarefas com lease vencido. O claim ja faz isso sob demanda;
 * esta rotina existe para o painel do admin mostrar a fila correta mesmo
 * quando nao ha autojudge pedindo trabalho.
 */
export async function requeueExpired(): Promise<number> {
  const result = await prisma.judgingTask.updateMany({
    where: { state: 'CLAIMED', leaseUntil: { lt: new Date() } },
    data: { state: 'QUEUED', claimedBy: null, claimedAt: null, leaseUntil: null },
  });
  return result.count;
}
