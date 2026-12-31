import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { corsOrigins, env } from './env.js';
import { AppError } from './lib/errors.js';
import { authPlugin } from './plugins/auth.js';
import { authRoutes } from './routes/auth.js';
import { balloonRoutes } from './routes/balloons.js';
import { backupRoutes } from './routes/backup.js';
import { clarificationRoutes } from './routes/clarifications.js';
import { contestRoutes } from './routes/contests.js';
import { judgeAgentRoutes } from './routes/judge-agent.js';
import { judgingRoutes } from './routes/judging.js';
import { languageRoutes } from './routes/languages.js';
import { printingRoutes } from './routes/printing.js';
import { problemRoutes } from './routes/problems.js';
import { realtimeRoutes } from './routes/realtime.js';
import { scoreboardRoutes } from './routes/scoreboard.js';
import { siteRoutes } from './routes/sites.js';
import { submissionRoutes } from './routes/submissions.js';
import { userRoutes } from './routes/users.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization'],
    },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
    // O log de requisicao fica ligado de proposito: durante a prova ele e a
    // primeira fonte para responder "a submissao do time chegou?".
  });

  await app.register(cors, {
    origin: corsOrigins.includes('*') ? true : corsOrigins,
    credentials: true,
  });
  await app.register(cookie, { secret: env.SESSION_SECRET });
  await app.register(multipart, {
    limits: { fileSize: env.MAX_UPLOAD_BYTES, files: 200, fields: 40 },
  });
  await app.register(rateLimit, {
    global: false,
    max: 300,
    timeWindow: '1 minute',
  });
  await app.register(websocket, { options: { maxPayload: 1024 * 64 } });
  await app.register(authPlugin);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send({ error: error.code, message: error.message, details: error.details });
    }

    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Dados inválidos.',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        const target = Array.isArray(error.meta?.target)
          ? (error.meta.target as string[]).join(', ')
          : 'registro';
        return reply
          .code(409)
          .send({ error: 'CONFLICT', message: `Já existe um registro com este ${target}.` });
      }
      if (error.code === 'P2025') {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Recurso não encontrado.' });
      }
      if (error.code === 'P2003') {
        return reply.code(409).send({
          error: 'CONFLICT',
          message: 'Existem registros dependentes que impedem esta operação.',
        });
      }
    }

    const fallback = error as { statusCode?: number; code?: string; message?: string };
    const statusCode = typeof fallback.statusCode === 'number' ? fallback.statusCode : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'erro não tratado');
      return reply
        .code(500)
        .send({ error: 'INTERNAL_ERROR', message: 'Erro interno. Avise a organização.' });
    }
    return reply.code(statusCode).send({
      error: fallback.code ?? 'ERROR',
      message: fallback.message ?? 'Requisição inválida.',
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: 'NOT_FOUND', message: 'Rota não encontrada.' });
  });

  app.get('/health', async () => ({ status: 'ok', time: new Date().toISOString() }));

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(contestRoutes, { prefix: '/api/contests' });
  await app.register(problemRoutes, { prefix: '/api/problems' });
  await app.register(languageRoutes, { prefix: '/api/languages' });
  await app.register(userRoutes, { prefix: '/api/users' });
  await app.register(siteRoutes, { prefix: '/api/sites' });
  await app.register(submissionRoutes, { prefix: '/api/submissions' });
  await app.register(judgingRoutes, { prefix: '/api/judging' });
  await app.register(scoreboardRoutes, { prefix: '/api/scoreboard' });
  await app.register(balloonRoutes, { prefix: '/api/balloons' });
  await app.register(clarificationRoutes, { prefix: '/api/clarifications' });
  await app.register(printingRoutes, { prefix: '/api/printing' });
  await app.register(backupRoutes, { prefix: '/api/backup' });
  await app.register(realtimeRoutes, { prefix: '/api/realtime' });
  await app.register(judgeAgentRoutes, { prefix: '/internal/judge' });

  return app;
}
