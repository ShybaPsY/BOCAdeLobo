import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { audit } from '../lib/audit.js';
import { badRequest, notFound } from '../lib/errors.js';
import { toNativePostgresUrl } from '../lib/postgres-url.js';
import { storageRoot, storeFile } from '../lib/storage.js';
import { clientIp } from '../plugins/auth.js';
import { requireContest } from '../services/contest.service.js';
import { buildScoreboard } from '../services/scoreboard.service.js';

/**
 * Backup do banco (pg_dump) mais os arquivos, num .tar.gz, e exportacao dos
 * resultados em JSON/CSV. O runbook manda rodar o backup a cada 10 minutos
 * durante a prova; sao estes os endpoints que o cron chama.
 */
export const backupRoutes: FastifyPluginAsync = async (app) => {
  const requireAdmin = app.requireRole('ADMIN');
  const backupDir = resolve(env.BACKUP_DIR);

  app.get('/', { onRequest: [requireAdmin] }, async () => {
    const files = await readdir(backupDir).catch(() => [] as string[]);
    const items = [] as Array<{ name: string; bytes: number; createdAt: string }>;

    for (const name of files) {
      if (!name.endsWith('.tar.gz')) continue;
      const info = await stat(join(backupDir, name)).catch(() => null);
      if (!info) continue;
      items.push({ name, bytes: info.size, createdAt: info.mtime.toISOString() });
    }

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items };
  });

  /** Gera um novo backup completo (banco + arquivos). */
  app.post('/', { onRequest: [requireAdmin] }, async (request) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dumpName = `bocadelobo-${stamp}.tar.gz`;
    const dumpPath = join(backupDir, dumpName);
    const sqlPath = join(backupDir, `db-${stamp}.sql`);

    // A URL do Prisma carrega parametros que o pg_dump rejeita (schema,
    // connection_limit...). A traducao acontece aqui, nao na configuracao,
    // porque a aplicacao precisa da URL original para o Prisma.
    const connection = toNativePostgresUrl(env.DATABASE_URL);
    await run('pg_dump', [
      '--no-owner',
      '--no-privileges',
      ...(connection.schema ? ['--schema', connection.schema] : []),
      '--file',
      sqlPath,
      connection.url,
    ]);
    await run('tar', [
      '-czf',
      dumpPath,
      '-C',
      backupDir,
      `db-${stamp}.sql`,
      '-C',
      resolve(storageRoot(), '..'),
      // Empacota o diretorio de arquivos pelo nome da ultima pasta.
      storageRoot().split('/').pop() ?? 'storage',
    ]);
    await unlink(sqlPath).catch(() => undefined);

    const info = await stat(dumpPath);
    await audit({
      actorId: request.currentUser!.id,
      action: 'BACKUP_CREATED',
      entityType: 'Backup',
      detail: { name: dumpName, bytes: info.size },
      ip: clientIp(request),
    });

    return { ok: true, name: dumpName, bytes: info.size };
  });

  app.get('/:name', { onRequest: [requireAdmin] }, async (request, reply) => {
    const { name } = z
      .object({ name: z.string().regex(/^bocadelobo-[\w.-]+\.tar\.gz$/) })
      .parse(request.params);

    const path = join(backupDir, name);
    const info = await stat(path).catch(() => null);
    if (!info) throw notFound('Backup não encontrado.');

    reply.header('Content-Type', 'application/gzip');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    return reply.send(createReadStream(path));
  });

  app.delete('/:name', { onRequest: [requireAdmin] }, async (request) => {
    const { name } = z
      .object({ name: z.string().regex(/^bocadelobo-[\w.-]+\.tar\.gz$/) })
      .parse(request.params);
    await unlink(join(backupDir, name)).catch(() => {
      throw notFound('Backup não encontrado.');
    });
    return { ok: true };
  });

  /**
   * Exportacao completa da competicao em JSON: placar final, todas as
   * submissoes com veredito e tempo, clarifications e baloes. E o documento
   * que sustenta o resultado oficial.
   */
  app.get('/export/:contestId', { onRequest: [app.requireRole('ADMIN', 'JUDGE')] }, async (request) => {
    const { contestId } = z.object({ contestId: z.string().uuid() }).parse(request.params);
    const contest = await requireContest(contestId);

    const [problems, teams, submissions, clarifications, balloons, view] = await Promise.all([
      prisma.problem.findMany({
        where: { contestId },
        orderBy: [{ order: 'asc' }, { letter: 'asc' }],
      }),
      prisma.contestTeam.findMany({
        where: { contestId },
        include: { user: { include: { site: true } } },
      }),
      prisma.submission.findMany({
        where: { contestId },
        orderBy: { number: 'asc' },
        include: {
          problem: { select: { letter: true } },
          language: { select: { code: true, name: true } },
          judgedBy: { select: { username: true } },
        },
      }),
      prisma.clarification.findMany({
        where: { contestId },
        orderBy: { createdAt: 'asc' },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
      }),
      prisma.balloon.findMany({
        where: { contestId },
        include: { problem: { select: { letter: true } } },
      }),
      buildScoreboard(contest, { revealAll: true }),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      contest: {
        ...contest,
        startsAt: contest.startsAt.toISOString(),
        createdAt: contest.createdAt.toISOString(),
        updatedAt: contest.updatedAt.toISOString(),
      },
      problems: problems.map((problem) => ({
        letter: problem.letter,
        name: problem.name,
        colorName: problem.colorName,
        colorHex: problem.colorHex,
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
      })),
      teams: teams.map((membership) => ({
        id: membership.user.id,
        username: membership.user.username,
        name: membership.user.teamName ?? membership.user.fullName,
        institution: membership.user.institution,
        site: membership.user.site?.name ?? null,
        unofficial: membership.user.unofficial,
      })),
      submissions: submissions.map((submission) => ({
        number: submission.number,
        teamId: submission.teamId,
        problem: submission.problem.letter,
        language: submission.language.code,
        contestSeconds: submission.contestSeconds,
        contestMinute: Math.floor(submission.contestSeconds / 60),
        submittedAt: submission.submittedAt.toISOString(),
        verdict: submission.verdict,
        autoVerdict: submission.autoVerdict,
        released: submission.released,
        executionTimeMs: submission.executionTimeMs,
        judgedBy: submission.judgedBy?.username ?? null,
      })),
      // A conversa inteira vai para a exportacao: se um time contestar o
      // resultado alegando que foi orientado errado, o registro esta aqui.
      clarifications: clarifications.map((clarification) => ({
        contestSeconds: clarification.contestSeconds,
        problemId: clarification.problemId,
        subject: clarification.subject,
        status: clarification.status,
        broadcast: clarification.broadcast,
        teamId: clarification.authorId,
        messages: clarification.messages.map((message) => ({
          fromStaff: message.fromStaff,
          body: message.body,
          contestSeconds: message.contestSeconds,
          createdAt: message.createdAt.toISOString(),
        })),
      })),
      balloons: balloons.map((balloon) => ({
        teamId: balloon.teamId,
        problem: balloon.problem.letter,
        status: balloon.status,
        firstToSolve: balloon.firstToSolve,
        createdAt: balloon.createdAt.toISOString(),
        deliveredAt: balloon.deliveredAt?.toISOString() ?? null,
      })),
      standings: view.scoreboard.rows.map((row) => ({
        rank: row.rank,
        teamId: row.team.id,
        team: row.team.name,
        solved: row.solved,
        penalty: row.penalty,
      })),
    };
  });

  /** Placar final em CSV, para colar na planilha da coordenacao. */
  app.get('/export/:contestId/csv', { onRequest: [app.requireRole('ADMIN', 'JUDGE')] }, async (request, reply) => {
    const { contestId } = z.object({ contestId: z.string().uuid() }).parse(request.params);
    const contest = await requireContest(contestId);
    const view = await buildScoreboard(contest, { revealAll: true });

    const header = [
      'colocacao',
      'time',
      'instituicao',
      'sede',
      'resolvidos',
      'penalidade',
      ...view.scoreboard.problems.map((problem) => problem.letter),
    ];

    const lines = [header.join(',')];
    for (const row of view.scoreboard.rows) {
      const cells = view.scoreboard.problems.map((problem) => {
        const cell = row.cells[problem.id]!;
        if (cell.state === 'SOLVED' || cell.state === 'SOLVED_FIRST') {
          return `${cell.solvedAtMinute}${cell.attempts > 0 ? `(+${cell.attempts})` : ''}`;
        }
        return cell.attempts > 0 ? `(-${cell.attempts})` : '';
      });
      lines.push(
        [
          row.rank ?? '',
          csvEscape(row.team.name),
          csvEscape(row.team.institution ?? ''),
          csvEscape(row.team.siteName ?? ''),
          row.solved,
          row.penalty,
          ...cells,
        ].join(','),
      );
    }

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="placar-${contestId}.csv"`);
    return reply.send(`﻿${lines.join('\n')}\n`);
  });

  /** Registro de um backup externo enviado pela organizacao. */
  app.post('/upload', { onRequest: [requireAdmin] }, async (request) => {
    const file = await request.file();
    if (!file) throw badRequest('Envie o arquivo de backup.');
    const buffer = await file.toBuffer();
    const stored = await storeFile(`tmp/${Date.now()}-${file.filename}`, buffer);
    return { ok: true, path: stored.relativePath, bytes: stored.bytes };
  });
};

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${command} falhou (código ${code}): ${stderr.slice(0, 2000)}`));
    });
  });
}
