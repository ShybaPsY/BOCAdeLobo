import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { siteInputSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';

/**
 * Sedes. Uma regional da Maratona roda em varias sedes ao mesmo tempo; o
 * placar e o painel de baloes filtram por sede para cada local enxergar o que
 * lhe diz respeito.
 */
export const siteRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { onRequest: [app.requireAuth] }, async () => {
    const sites = await prisma.site.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { users: true } } },
    });
    return {
      items: sites.map((site) => ({
        id: site.id,
        name: site.name,
        active: site.active,
        userCount: site._count.users,
      })),
    };
  });

  app.post('/', { onRequest: [app.requireRole('ADMIN')] }, async (request, reply) => {
    const body = siteInputSchema.parse(request.body);
    const site = await prisma.site.create({ data: body });
    return reply.code(201).send(site);
  });

  app.put('/:id', { onRequest: [app.requireRole('ADMIN')] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = siteInputSchema.partial().parse(request.body);
    return prisma.site.update({ where: { id }, data: body });
  });

  app.delete('/:id', { onRequest: [app.requireRole('ADMIN')] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const users = await prisma.user.count({ where: { siteId: id } });
    if (users > 0) throw badRequest(`Esta sede tem ${users} usuários vinculados.`);
    await prisma.site.delete({ where: { id } });
    return { ok: true };
  });
};
