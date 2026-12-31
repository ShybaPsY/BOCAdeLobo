import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Role } from '@prisma/client';
import { env } from '../env.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { SESSION_COOKIE, resolveSession, type AuthUser } from '../services/auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser: AuthUser | null;
    sessionId: string | null;
  }
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireRole: (
      ...roles: Role[]
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireJudgeToken: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export function clientIp(request: FastifyRequest): string | null {
  return request.ip ?? null;
}

const plugin: FastifyPluginAsync = async (app) => {
  app.decorateRequest('currentUser', null);
  app.decorateRequest('sessionId', null);

  // Resolve a sessao em toda requisicao, sem exigir autenticacao ainda.
  app.addHook('onRequest', async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const resolved = await resolveSession(token, clientIp(request));
    if (resolved) {
      request.currentUser = resolved.user;
      request.sessionId = resolved.sessionId;
    }
  });

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    if (!request.currentUser) throw unauthorized();
  });

  app.decorate(
    'requireRole',
    (...roles: Role[]) =>
      async (request: FastifyRequest) => {
        if (!request.currentUser) throw unauthorized();
        if (!roles.includes(request.currentUser.role)) throw forbidden();
      },
  );

  // Autenticacao dos autojudges: token compartilhado no cabecalho.
  app.decorate('requireJudgeToken', async (request: FastifyRequest) => {
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token.length !== env.JUDGE_TOKEN.length || token !== env.JUDGE_TOKEN) {
      throw unauthorized('Token de autojudge inválido.');
    }
  });
};

export const authPlugin = fp(plugin, { name: 'auth' });
