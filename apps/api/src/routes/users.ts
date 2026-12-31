import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { roleSchema, userInputSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest, notFound } from '../lib/errors.js';
import { generateReadablePassword, hashPassword } from '../lib/password.js';
import { paginacao, paginationQuery } from '../lib/query.js';
import { clientIp } from '../plugins/auth.js';
import { revokeAllSessionsOfUser } from '../services/auth.service.js';
import { invalidateScoreboard } from '../services/scoreboard.service.js';

const idParam = z.object({ id: z.string().uuid() });

export const userRoutes: FastifyPluginAsync = async (app) => {
  const requireAdmin = app.requireRole('ADMIN');

  app.get('/', { onRequest: [requireAdmin] }, async (request) => {
    const query = z
      .object({
        role: z.string().optional(),
        /**
         * Varios papeis de uma vez ("ADMIN,JUDGE,STAFF").
         *
         * O painel lista times e organizacao em blocos separados, e cada bloco
         * pagina por conta propria -- juntar tudo numa consulta so e depois
         * separar no navegador e o que a paginacao veio justamente resolver.
         */
        roles: z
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
          .pipe(z.array(roleSchema).min(1).max(8).optional()),
        search: z.string().max(120).optional(),
        siteId: z.string().uuid().optional(),
        ...paginationQuery,
      })
      .parse(request.query);

    const papeis = query.roles ?? (query.role ? [query.role as never] : undefined);
    const where = {
      ...(papeis ? { role: { in: papeis as never } } : {}),
      ...(query.siteId ? { siteId: query.siteId } : {}),
      ...(query.search
        ? {
            OR: [
              { username: { contains: query.search, mode: 'insensitive' as const } },
              { fullName: { contains: query.search, mode: 'insensitive' as const } },
              { teamName: { contains: query.search, mode: 'insensitive' as const } },
              { institution: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: [{ role: 'asc' }, { username: 'asc' }],
        include: { site: { select: { id: true, name: true } } },
        ...paginacao(query),
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: users.map((user) => ({
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: user.fullName,
        teamName: user.teamName,
        institution: user.institution,
        site: user.site,
        seat: user.seat,
        room: user.room,
        enabled: user.enabled,
        unofficial: user.unofficial,
        allowedIp: user.allowedIp,
        mustChangePassword: user.mustChangePassword,
        // Vazio quando o time ja trocou a propria senha: dali em diante nem o
        // administrador ve, so pode gerar uma nova.
        distributedPassword: user.distributedPassword,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        lastLoginIp: user.lastLoginIp,
      })),
    };
  });

  app.post('/', { onRequest: [requireAdmin] }, async (request, reply) => {
    const body = userInputSchema.parse(request.body);
    const password = body.password ?? generateReadablePassword();

    const user = await prisma.user.create({
      data: {
        username: body.username,
        passwordHash: await hashPassword(password),
        role: body.role,
        fullName: body.fullName,
        teamName: body.teamName ?? null,
        institution: body.institution ?? null,
        siteId: body.siteId ?? null,
        seat: body.seat ?? null,
        room: body.room ?? null,
        enabled: body.enabled,
        unofficial: body.unofficial,
        allowedIp: body.allowedIp ?? null,
        mustChangePassword: !body.password,
        distributedPassword: password,
      },
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      detail: { username: user.username, role: user.role },
      ip: clientIp(request),
    });

    // A senha gerada so aparece nesta resposta -- e o que vai no envelope do time.
    return reply.code(201).send({
      id: user.id,
      username: user.username,
      generatedPassword: body.password ? undefined : password,
    });
  });

  /**
   * Criacao em lote de times a partir de uma lista.
   * Usado na vespera da prova: cola a planilha de inscritos e sai a lista de
   * usuarios e senhas para imprimir.
   */
  app.post('/bulk-teams', { onRequest: [requireAdmin] }, async (request) => {
    const body = z
      .object({
        contestId: z.string().uuid().optional(),
        teams: z
          .array(
            z.object({
              username: z
                .string()
                .trim()
                .min(2)
                .max(64)
                .regex(/^[a-zA-Z0-9._-]+$/),
              teamName: z.string().trim().min(1).max(160),
              institution: z.string().trim().max(160).optional(),
              siteId: z.string().uuid().optional(),
              seat: z.string().trim().max(40).optional(),
              room: z.string().trim().max(80).optional(),
              unofficial: z.boolean().default(false),
            }),
          )
          .min(1)
          .max(1000),
      })
      .parse(request.body);

    const duplicates = body.teams
      .map((team) => team.username.toLowerCase())
      .filter((username, index, list) => list.indexOf(username) !== index);
    if (duplicates.length > 0) {
      throw badRequest(`Usuários repetidos na lista: ${[...new Set(duplicates)].join(', ')}.`);
    }

    const created: Array<{ username: string; teamName: string; password: string }> = [];
    const skipped: Array<{ username: string; reason: string }> = [];

    for (const team of body.teams) {
      const exists = await prisma.user.findUnique({ where: { username: team.username } });
      if (exists) {
        skipped.push({ username: team.username, reason: 'usuário já existe' });
        continue;
      }

      const password = generateReadablePassword();
      const user = await prisma.user.create({
        data: {
          username: team.username,
          passwordHash: await hashPassword(password),
          role: 'TEAM',
          fullName: team.teamName,
          teamName: team.teamName,
          institution: team.institution ?? null,
          siteId: team.siteId ?? null,
          seat: team.seat ?? null,
          room: team.room ?? null,
          unofficial: team.unofficial,
          mustChangePassword: false,
          distributedPassword: password,
        },
      });

      if (body.contestId) {
        await prisma.contestTeam.create({
          data: { contestId: body.contestId, userId: user.id },
        });
      }

      created.push({ username: team.username, teamName: team.teamName, password });
    }

    await audit({
      actorId: request.currentUser!.id,
      action: 'USERS_BULK_CREATED',
      entityType: 'User',
      detail: { created: created.length, skipped: skipped.length },
      ip: clientIp(request),
    });

    if (body.contestId) invalidateScoreboard(body.contestId);
    return { created, skipped };
  });

  app.put('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const body = userInputSchema.partial().parse(request.body);
    const before = await prisma.user.findUnique({ where: { id } });
    if (!before) throw notFound('Usuário não encontrado.');

    const user = await prisma.user.update({
      where: { id },
      data: {
        ...(body.username !== undefined ? { username: body.username } : {}),
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
        ...(body.teamName !== undefined ? { teamName: body.teamName } : {}),
        ...(body.institution !== undefined ? { institution: body.institution } : {}),
        ...(body.siteId !== undefined ? { siteId: body.siteId } : {}),
        ...(body.seat !== undefined ? { seat: body.seat } : {}),
        ...(body.room !== undefined ? { room: body.room } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.unofficial !== undefined ? { unofficial: body.unofficial } : {}),
        ...(body.allowedIp !== undefined ? { allowedIp: body.allowedIp } : {}),
        ...(body.password
          ? {
              passwordHash: await hashPassword(body.password),
              distributedPassword: body.password,
            }
          : {}),
      },
    });

    // Desativar ou trocar senha precisa derrubar as sessoes abertas na hora.
    if (body.password || body.enabled === false) {
      await revokeAllSessionsOfUser(id);
    }

    await audit({
      actorId: request.currentUser!.id,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: id,
      detail: {
        username: user.username,
        passwordChanged: Boolean(body.password),
        enabled: user.enabled,
        unofficial: user.unofficial,
      },
      ip: clientIp(request),
    });

    invalidateScoreboard();
    return { ok: true };
  });

  /** Gera nova senha (time perdeu o envelope no meio da prova). */
  app.post('/:id/reset-password', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound('Usuário não encontrado.');

    const password = generateReadablePassword();
    await prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(password),
        mustChangePassword: false,
        distributedPassword: password,
      },
    });
    await revokeAllSessionsOfUser(id);

    await audit({
      actorId: request.currentUser!.id,
      action: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: id,
      detail: { username: user.username },
      ip: clientIp(request),
    });

    return { username: user.username, password };
  });

  /**
   * Define a senha de um time: a que o administrador escolher, ou uma
   * aleatoria. Devolve a senha para ser impressa e entregue.
   */
  app.post('/:id/set-password', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const body = z
      .object({ password: z.string().min(4).max(256).optional() })
      .parse(request.body ?? {});

    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound('Usuário não encontrado.');

    const senha = body.password ?? generateReadablePassword();
    await prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(senha),
        mustChangePassword: false,
        distributedPassword: senha,
      },
    });
    // A sessao aberta cai: quem estava usando a senha antiga precisa entrar
    // de novo, senao ficaria logado com uma credencial que nao existe mais.
    await revokeAllSessionsOfUser(id);

    await audit({
      actorId: request.currentUser!.id,
      action: 'USER_PASSWORD_SET',
      entityType: 'User',
      entityId: id,
      detail: { username: user.username, escolhida: Boolean(body.password) },
      ip: clientIp(request),
    });

    return { username: user.username, password: senha };
  });

  /**
   * Gera senha nova para todos os times de uma vez e devolve a lista pronta
   * para imprimir. Usado na vespera, e no dia em que alguem descobre que a
   * lista impressa se perdeu.
   */
  app.post('/reset-all-team-passwords', { onRequest: [requireAdmin] }, async (request) => {
    const body = z
      .object({ contestId: z.string().uuid().optional() })
      .parse(request.body ?? {});

    const times = await prisma.user.findMany({
      where: {
        role: 'TEAM',
        ...(body.contestId ? { memberships: { some: { contestId: body.contestId } } } : {}),
      },
      orderBy: { username: 'asc' },
    });

    const geradas: Array<{ username: string; teamName: string; password: string }> = [];
    for (const time of times) {
      const senha = generateReadablePassword();
      await prisma.user.update({
        where: { id: time.id },
        data: {
          passwordHash: await hashPassword(senha),
          mustChangePassword: false,
          distributedPassword: senha,
        },
      });
      await revokeAllSessionsOfUser(time.id);
      geradas.push({
        username: time.username,
        teamName: time.teamName ?? time.fullName,
        password: senha,
      });
    }

    await audit({
      actorId: request.currentUser!.id,
      action: 'USERS_PASSWORDS_RESET_ALL',
      entityType: 'User',
      detail: { count: geradas.length, contestId: body.contestId ?? null },
      ip: clientIp(request),
    });

    return { teams: geradas };
  });

  app.delete('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    if (id === request.currentUser!.id) throw badRequest('Você não pode apagar o próprio usuário.');

    const submissions = await prisma.submission.count({ where: { teamId: id } });
    if (submissions > 0) {
      throw badRequest('Este usuário tem submissões. Desative-o em vez de apagar.');
    }

    const user = await prisma.user.delete({ where: { id } });
    await audit({
      actorId: request.currentUser!.id,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: id,
      detail: { username: user.username },
      ip: clientIp(request),
    });
    invalidateScoreboard();
    return { ok: true };
  });

  /** Sessoes abertas de um usuario, com opcao de derrubar. */
  app.get('/:id/sessions', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const sessions = await prisma.session.findMany({
      where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, createdAt: true, expiresAt: true },
    });
    return { items: sessions };
  });

  app.delete('/:id/sessions', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    await revokeAllSessionsOfUser(id);
    return { ok: true };
  });

  /** Trilha de auditoria. */
  app.get('/audit/log', { onRequest: [requireAdmin] }, async (request) => {
    const query = z
      .object({
        action: z.string().max(80).optional(),
        ...paginationQuery,
      })
      .parse(request.query);

    const where = query.action ? { action: query.action } : {};
    const total = await prisma.auditLog.count({ where });
    const entries = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...paginacao(query),
      include: { actor: { select: { username: true, fullName: true, role: true } } },
    });

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: entries.map((entry) => ({
        id: entry.id,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        detail: entry.detail,
        ip: entry.ip,
        createdAt: entry.createdAt.toISOString(),
        actor: entry.actor,
      })),
    };
  });
};
