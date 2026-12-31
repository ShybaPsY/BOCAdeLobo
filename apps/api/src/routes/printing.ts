import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { paginacao, paginationQuery } from '../lib/query.js';
import {
  printJobPath,
  requireStoredFile,
  safeFileName,
  storeFile,
  streamStoredFile,
} from '../lib/storage.js';
import { contestStatus, resolveContest } from '../services/contest.service.js';
import { realtime, now } from '../services/events.js';

/**
 * Impressao.
 *
 * Como no BOCA, o time nao imprime direto: envia o arquivo, a organizacao ve
 * a fila, imprime e marca como entregue. O arquivo fica guardado, entao da
 * para reimprimir se a folha se perder no caminho.
 */
const MAX_PRINT_BYTES = 512 * 1024;

export const printingRoutes: FastifyPluginAsync = async (app) => {
  const requireStaff = app.requireRole('ADMIN', 'STAFF', 'SITE', 'JUDGE');

  app.post(
    '/',
    { onRequest: [app.requireAuth], config: { rateLimit: { max: 20, timeWindow: '5 minutes' } } },
    async (request, reply) => {
      const user = request.currentUser!;
      if (user.role !== 'TEAM') throw forbidden('Apenas times enviam impressões.');

      const contest = await resolveContest();
      if (!contest.allowPrinting) throw forbidden('A impressão está desativada nesta competição.');

      const status = contestStatus(contest);
      if (status.phase === 'BEFORE') throw forbidden('A competição ainda não começou.');
      if (status.phase === 'ENDED') throw forbidden('A competição já terminou.');

      const file = await request.file({ limits: { fileSize: MAX_PRINT_BYTES } });
      if (!file) throw badRequest('Envie o arquivo a imprimir.');

      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw badRequest(`Arquivo maior que ${MAX_PRINT_BYTES / 1024} KB.`);
      }
      if (buffer.byteLength === 0) throw badRequest('O arquivo está vazio.');

      const fileName = safeFileName(file.filename, 'impressao.txt');
      const jobId = randomId();
      const stored = await storeFile(printJobPath(jobId, fileName), buffer);

      const job = await prisma.printJob.create({
        data: {
          id: jobId,
          contestId: contest.id,
          teamId: user.id,
          fileName,
          filePath: stored.relativePath,
          bytes: stored.bytes,
        },
      });

      realtime.publish({
        type: 'PRINT_JOB_CREATED',
        contestId: contest.id,
        printJobId: job.id,
        teamId: user.id,
        at: now(),
      });

      return reply.code(201).send({ id: job.id, fileName, bytes: stored.bytes });
    },
  );

  app.get('/', { onRequest: [app.requireAuth] }, async (request) => {
    const user = request.currentUser!;
    const query = z
      .object({
        contestId: z.string().uuid().optional(),
        status: z.enum(['PENDING', 'PRINTING', 'DELIVERED', 'CANCELLED']).optional(),
        ...paginationQuery,
      })
      .parse(request.query);

    const contest = await resolveContest(query.contestId);
    const staff = ['ADMIN', 'STAFF', 'SITE', 'JUDGE'].includes(user.role);

    const where = {
      contestId: contest.id,
      ...(staff ? {} : { teamId: user.id }),
      ...(query.status ? { status: query.status } : {}),
      ...(user.role === 'SITE' && user.siteId ? { team: { siteId: user.siteId } } : {}),
    };

    const total = await prisma.printJob.count({ where });
    const jobs = await prisma.printJob.findMany({
      where,
      orderBy: [{ status: 'asc' as const }, { createdAt: 'asc' as const }],
      ...paginacao(query),
      include: {
        team: {
          select: {
            teamName: true,
            fullName: true,
            seat: true,
            room: true,
            site: { select: { name: true } },
          },
        },
      },
    });

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: jobs.map((job) => ({
        id: job.id,
        fileName: job.fileName,
        bytes: job.bytes,
        status: job.status,
        createdAt: job.createdAt.toISOString(),
        team: staff
          ? {
              name: job.team.teamName ?? job.team.fullName,
              seat: job.team.seat,
              room: job.team.room,
              site: job.team.site?.name ?? null,
            }
          : undefined,
      })),
    };
  });

  app.get('/:id/file', { onRequest: [requireStaff] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const job = await prisma.printJob.findUnique({ where: { id } });
    if (!job) throw notFound('Impressão não encontrada.');

    await requireStoredFile(job.filePath);
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    reply.header('Content-Disposition', `inline; filename="${job.fileName.replace(/"/g, '')}"`);
    return reply.send(streamStoredFile(job.filePath));
  });

  app.post('/:id/status', { onRequest: [requireStaff] }, async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = z
      .object({ status: z.enum(['PENDING', 'PRINTING', 'DELIVERED', 'CANCELLED']) })
      .parse(request.body);

    const job = await prisma.printJob.update({
      where: { id },
      data: {
        status: body.status,
        handledAt: body.status === 'PRINTING' ? new Date() : undefined,
        deliveredAt: body.status === 'DELIVERED' ? new Date() : null,
      },
    });

    realtime.publish({
      type: 'PRINT_JOB_UPDATED',
      contestId: job.contestId,
      printJobId: id,
      status: job.status,
      at: now(),
    });

    return { ok: true };
  });
};

function randomId(): string {
  return globalThis.crypto.randomUUID();
}
