import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { balloonStatusSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { forbidden, notFound } from '../lib/errors.js';
import { booleanQuery, paginacao, paginationQuery } from '../lib/query.js';
import { resolveContest } from '../services/contest.service.js';
import { realtime, now } from '../services/events.js';

/**
 * Painel de baloes.
 *
 * O fluxo pensado para o voluntario com o carrinho de baloes:
 *  PENDENTE -> "peguei" (EM ROTA) -> "entreguei" (ENTREGUE).
 * O estado intermediario evita dois voluntarios saindo com o mesmo balao, que
 * e o erro classico em competicao grande.
 */
export const balloonRoutes: FastifyPluginAsync = async (app) => {
  const requireStaff = app.requireRole('ADMIN', 'STAFF', 'SITE', 'JUDGE');

  app.get('/', { onRequest: [requireStaff] }, async (request) => {
    const query = z
      .object({
        contestId: z.string().uuid().optional(),
        status: balloonStatusSchema.optional(),
        /**
         * Varios estados de uma vez, separados por virgula.
         *
         * O quadro pede duas listas com naturezas opostas: a fila de trabalho
         * (a entregar + em rota) tem que vir INTEIRA, senao um balao some da
         * vista; a de entregues cresce a centenas e so faz sentido paginada.
         */
        statuses: z
          .string()
          .max(120)
          .optional()
          .transform((valor) =>
            valor
              ? valor
                  .split(',')
                  .map((parte) => parte.trim().toUpperCase())
                  .filter(Boolean)
              : undefined,
          )
          .pipe(z.array(balloonStatusSchema).min(1).max(4).optional()),
        siteId: z.string().uuid().optional(),
        /** Mais recentes primeiro: util para "entregues", onde interessa o fim. */
        newestFirst: booleanQuery.default(false),
        ...paginationQuery,
      })
      .parse(request.query);

    const contest = await resolveContest(query.contestId);
    const user = request.currentUser!;

    // Coordenador de sede so enxerga os baloes da propria sede.
    const siteFilter =
      user.role === 'SITE' && user.siteId ? user.siteId : (query.siteId ?? undefined);

    const estados = query.statuses ?? (query.status ? [query.status] : undefined);
    const where = {
      contestId: contest.id,
      ...(estados ? { status: { in: estados } } : {}),
      ...(siteFilter ? { team: { siteId: siteFilter } } : {}),
    };

    const total = await prisma.balloon.count({ where });
    const balloons = await prisma.balloon.findMany({
      where,
      orderBy: query.newestFirst
        ? [{ createdAt: 'desc' as const }]
        : [{ status: 'asc' as const }, { createdAt: 'asc' as const }],
      ...paginacao(query),
      include: {
        team: {
          select: {
            id: true,
            teamName: true,
            fullName: true,
            institution: true,
            seat: true,
            room: true,
            site: { select: { id: true, name: true } },
          },
        },
        problem: { select: { letter: true, name: true, colorName: true, colorHex: true } },
        handledBy: { select: { username: true, fullName: true } },
      },
    });

    const counts = await prisma.balloon.groupBy({
      by: ['status'],
      where: { contestId: contest.id, ...(siteFilter ? { team: { siteId: siteFilter } } : {}) },
      _count: true,
    });

    return {
      contestId: contest.id,
      total,
      page: query.page,
      pageSize: query.pageSize,
      // O resumo conta a competicao inteira, nao a pagina: o numero no topo do
      // quadro nao pode encolher porque o operador foi para a segunda pagina.
      summary: Object.fromEntries(counts.map((row) => [row.status, row._count])),
      items: balloons.map((balloon) => ({
        id: balloon.id,
        status: balloon.status,
        firstToSolve: balloon.firstToSolve,
        solvedCount: balloon.solvedCount,
        createdAt: balloon.createdAt.toISOString(),
        pickedUpAt: balloon.pickedUpAt?.toISOString() ?? null,
        deliveredAt: balloon.deliveredAt?.toISOString() ?? null,
        waitingSeconds: Math.floor((Date.now() - balloon.createdAt.getTime()) / 1000),
        team: {
          id: balloon.team.id,
          name: balloon.team.teamName ?? balloon.team.fullName,
          institution: balloon.team.institution,
          seat: balloon.team.seat,
          room: balloon.team.room,
          site: balloon.team.site,
        },
        problem: balloon.problem,
        handledBy: balloon.handledBy,
      })),
    };
  });

  app.post('/:id/status', { onRequest: [requireStaff] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ status: balloonStatusSchema }).parse(request.body);

    const balloon = await prisma.balloon.findUnique({ where: { id }, include: { team: true } });
    if (!balloon) throw notFound('Balão não encontrado.');

    const user = request.currentUser!;
    if (user.role === 'SITE' && user.siteId && balloon.team.siteId !== user.siteId) {
      throw forbidden('Este balão pertence a outra sede.');
    }

    const updated = await prisma.balloon.update({
      where: { id },
      data: {
        status: body.status,
        handledById: user.id,
        pickedUpAt:
          body.status === 'IN_TRANSIT' ? (balloon.pickedUpAt ?? new Date()) : balloon.pickedUpAt,
        deliveredAt: body.status === 'DELIVERED' ? new Date() : null,
      },
    });

    realtime.publish({
      type: 'BALLOON_UPDATED',
      contestId: balloon.contestId,
      balloonId: id,
      status: updated.status,
      at: now(),
    });

    return { ok: true, status: updated.status };
  });

  /**
   * Baloes do proprio time, para a tela do time mostrar quantos ja recebeu.
   * Serve de conferencia: se o placar diz 4 resolvidos e chegaram 3 baloes, o
   * time sabe cobrar.
   */
  app.get('/mine', { onRequest: [app.requireAuth] }, async (request) => {
    const user = request.currentUser!;
    if (user.role !== 'TEAM') throw forbidden('Apenas times têm balões.');
    const contest = await resolveContest();

    const balloons = await prisma.balloon.findMany({
      where: { contestId: contest.id, teamId: user.id, status: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'asc' },
      include: { problem: { select: { letter: true, colorName: true, colorHex: true } } },
    });

    return {
      items: balloons.map((balloon) => ({
        id: balloon.id,
        status: balloon.status,
        firstToSolve: balloon.firstToSolve,
        problem: balloon.problem,
        createdAt: balloon.createdAt.toISOString(),
      })),
    };
  });
};
