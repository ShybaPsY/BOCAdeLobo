import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { languageInputSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest } from '../lib/errors.js';
import { clientIp } from '../plugins/auth.js';

export const languageRoutes: FastifyPluginAsync = async (app) => {
  const requireAdmin = app.requireRole('ADMIN');

  /** Lista para a tela de submissao (times veem so as habilitadas). */
  app.get('/', { onRequest: [app.requireAuth] }, async (request) => {
    const admin = request.currentUser!.role === 'ADMIN';
    const languages = await prisma.language.findMany({
      where: admin ? {} : { enabled: true },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });

    return {
      items: languages.map((language) => ({
        id: language.id,
        code: language.code,
        name: language.name,
        extensions: language.extensions,
        detectedVersion: language.detectedVersion,
        enabled: language.enabled,
        order: language.order,
        ...(admin
          ? {
              sourceFileName: language.sourceFileName,
              compileCommand: language.compileCommand,
              runCommand: language.runCommand,
              compileTimeLimitSeconds: language.compileTimeLimitSeconds,
              timeLimitMultiplier: language.timeLimitMultiplier,
              memoryOverheadMb: language.memoryOverheadMb,
              applyAddressSpaceLimit: language.applyAddressSpaceLimit,
              mainClassDetection: language.mainClassDetection,
            }
          : {}),
      })),
    };
  });

  app.post('/', { onRequest: [requireAdmin] }, async (request, reply) => {
    const body = languageInputSchema.parse(request.body);
    const language = await prisma.language.create({
      data: { ...body, extensions: body.extensions.map((value) => value.toLowerCase()) },
    });
    await audit({
      actorId: request.currentUser!.id,
      action: 'LANGUAGE_CREATED',
      entityType: 'Language',
      entityId: language.id,
      detail: { code: language.code },
      ip: clientIp(request),
    });
    return reply.code(201).send(language);
  });

  app.put('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = languageInputSchema.partial().parse(request.body);

    const language = await prisma.language.update({
      where: { id },
      data: {
        ...body,
        ...(body.extensions
          ? { extensions: body.extensions.map((value) => value.toLowerCase()) }
          : {}),
      },
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'LANGUAGE_UPDATED',
      entityType: 'Language',
      entityId: id,
      detail: { code: language.code, enabled: language.enabled },
      ip: clientIp(request),
    });

    return language;
  });

  app.delete('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const submissions = await prisma.submission.count({ where: { languageId: id } });
    if (submissions > 0) {
      throw badRequest('Já existem submissões nesta linguagem. Desabilite-a em vez de apagar.');
    }
    await prisma.language.delete({ where: { id } });
    return { ok: true };
  });
};
