import type { FastifyPluginAsync } from 'fastify';
import { changePasswordSchema, loginSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { audit } from '../lib/audit.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { clientIp } from '../plugins/auth.js';
import {
  SESSION_COOKIE,
  authenticate,
  createSession,
  revokeAllSessionsOfUser,
  revokeSession,
  toAuthUser,
} from '../services/auth.service.js';
import { contestStatus, getActiveContest } from '../services/contest.service.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    '/login',
    {
      config: {
        // Freio contra tentativa de forca bruta na senha dos times.
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const body = loginSchema.parse(request.body);
      const ip = clientIp(request);
      const user = await authenticate(body.username, body.password, ip);

      const { token, expiresAt } = await createSession(
        user.id,
        ip,
        request.headers['user-agent'] ?? null,
      );

      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date(), lastLoginIp: ip },
      });
      await audit({
        actorId: user.id,
        action: 'LOGIN',
        entityType: 'User',
        entityId: user.id,
        ip,
      });

      reply.setCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.COOKIE_SECURE,
        path: '/',
        expires: expiresAt,
      });

      return { user: toAuthUser(user) };
    },
  );

  app.post('/logout', async (request, reply) => {
    if (request.sessionId) {
      await revokeSession(request.sessionId);
      await audit({
        actorId: request.currentUser?.id ?? null,
        action: 'LOGOUT',
        entityType: 'User',
        entityId: request.currentUser?.id ?? null,
        ip: clientIp(request),
      });
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  /** Estado da sessao + relogio do servidor (o cronometro do time segue este). */
  app.get('/me', async (request) => {
    const contest = await getActiveContest();
    return {
      user: request.currentUser,
      contest: contest
        ? {
            id: contest.id,
            name: contest.name,
            startsAt: contest.startsAt.toISOString(),
            durationSeconds: contest.durationSeconds,
            // O cliente conta o tempo de pausa a partir daqui, ao vivo, em
            // vez de esperar a proxima leitura da sessao.
            pausedAt: contest.pausedAt?.toISOString() ?? null,
            judgingMode: contest.judgingMode,
            allowClarifications: contest.allowClarifications,
            allowPrinting: contest.allowPrinting,
            scoreboardPublic: contest.scoreboardPublic,
            status: contestStatus(contest),
          }
        : null,
      serverTime: new Date().toISOString(),
    };
  });

  app.post('/change-password', { onRequest: [app.requireAuth] }, async (request) => {
    const body = changePasswordSchema.parse(request.body);
    const current = request.currentUser!;

    const user = await prisma.user.findUnique({ where: { id: current.id } });
    if (!user) throw unauthorized();

    const ok = await verifyPassword(body.currentPassword, user.passwordHash);
    if (!ok) throw badRequest('A senha atual está incorreta.');
    if (body.currentPassword === body.newPassword) {
      throw badRequest('A nova senha precisa ser diferente da atual.');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(body.newPassword),
        mustChangePassword: false,
        // A senha passa a ser do usuario: a organizacao deixa de ve-la e so
        // pode gerar uma nova se ele perder.
        distributedPassword: null,
      },
    });

    // Derruba as outras sessoes: se a senha vazou, o acesso antigo morre aqui.
    await revokeAllSessionsOfUser(user.id);
    await audit({
      actorId: user.id,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
      ip: clientIp(request),
    });

    return { ok: true, message: 'Senha alterada. Entre novamente.' };
  });
};
