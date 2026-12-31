import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { contestInputSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest } from '../lib/errors.js';
import { paginacao, paginationQuery } from '../lib/query.js';
import { clientIp } from '../plugins/auth.js';
import {
  contestStatus,
  deleteContestCompletely,
  requireContest,
  resolveContest,
} from '../services/contest.service.js';
import { invalidateScoreboard } from '../services/scoreboard.service.js';
import { realtime, now } from '../services/events.js';

export const contestRoutes: FastifyPluginAsync = async (app) => {
  const requireAdmin = app.requireRole('ADMIN');

  app.get('/', { onRequest: [app.requireAuth] }, async () => {
    const contests = await prisma.contest.findMany({
      orderBy: { startsAt: 'desc' },
      include: { _count: { select: { problems: true, submissions: true, memberships: true } } },
    });
    return {
      items: contests.map((contest) => ({
        ...contest,
        startsAt: contest.startsAt.toISOString(),
        status: contestStatus(contest),
      })),
    };
  });

  /** Competicao corrente (ou a informada) com contagem regressiva. */
  app.get('/current', async (request) => {
    const query = z.object({ contestId: z.string().uuid().optional() }).parse(request.query);
    const contest = await resolveContest(query.contestId);
    return {
      id: contest.id,
      name: contest.name,
      startsAt: contest.startsAt.toISOString(),
      durationSeconds: contest.durationSeconds,
      pausedAt: contest.pausedAt?.toISOString() ?? null,
      finishedAt: contest.finishedAt?.toISOString() ?? null,
      freezeDurationSeconds: contest.freezeDurationSeconds,
      penaltyMinutesPerWrongAnswer: contest.penaltyMinutesPerWrongAnswer,
      judgingMode: contest.judgingMode,
      allowClarifications: contest.allowClarifications,
      allowPrinting: contest.allowPrinting,
      scoreboardPublic: contest.scoreboardPublic,
      status: contestStatus(contest),
    };
  });

  app.post('/', { onRequest: [requireAdmin] }, async (request, reply) => {
    const body = contestInputSchema.parse(request.body);
    if (body.freezeDurationSeconds >= body.durationSeconds) {
      throw badRequest('O congelamento precisa ser menor que a duração da competição.');
    }

    const contest = await prisma.$transaction(async (tx) => {
      if (body.active) {
        await tx.contest.updateMany({ where: { active: true }, data: { active: false } });
      }
      return tx.contest.create({ data: body });
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_CREATED',
      entityType: 'Contest',
      entityId: contest.id,
      detail: { name: contest.name },
      ip: clientIp(request),
    });

    return reply.code(201).send(contest);
  });

  app.put('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = contestInputSchema.partial().parse(request.body);
    const before = await requireContest(id);

    const duration = body.durationSeconds ?? before.durationSeconds;
    const freeze = body.freezeDurationSeconds ?? before.freezeDurationSeconds;
    if (freeze >= duration) {
      throw badRequest('O congelamento precisa ser menor que a duração da competição.');
    }

    const contest = await prisma.$transaction(async (tx) => {
      if (body.active) {
        await tx.contest.updateMany({
          where: { active: true, id: { not: id } },
          data: { active: false },
        });
      }
      return tx.contest.update({ where: { id }, data: body });
    });

    // Mudar horario/duracao/penalidade muda o placar inteiro: registra em
    // auditoria com valores antes e depois, para justificar em recurso.
    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_UPDATED',
      entityType: 'Contest',
      entityId: id,
      detail: {
        before: {
          startsAt: before.startsAt.toISOString(),
          durationSeconds: before.durationSeconds,
          freezeDurationSeconds: before.freezeDurationSeconds,
          penaltyMinutesPerWrongAnswer: before.penaltyMinutesPerWrongAnswer,
          judgingMode: before.judgingMode,
        },
        after: {
          startsAt: contest.startsAt.toISOString(),
          durationSeconds: contest.durationSeconds,
          freezeDurationSeconds: contest.freezeDurationSeconds,
          penaltyMinutesPerWrongAnswer: contest.penaltyMinutesPerWrongAnswer,
          judgingMode: contest.judgingMode,
        },
      },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'CONTEST_UPDATED', contestId: id, at: now() });
    realtime.publish({ type: 'SCOREBOARD_UPDATED', contestId: id, at: now() });
    return contest;
  });

  /**
   * Recalcula `contestSeconds` de todas as submissoes a partir do horario de
   * inicio atual. Necessario quando a prova comeca atrasada e o admin corrige
   * o horario depois -- sem isso as submissoes ficariam com o tempo antigo.
   */
  app.post('/:id/recalculate-times', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const contest = await requireContest(id);

    const updated = await prisma.$executeRaw`
      UPDATE "Submission"
      SET "contestSeconds" = GREATEST(
            0,
            LEAST(
              ${contest.durationSeconds}::int - 1,
              FLOOR(EXTRACT(EPOCH FROM ("submittedAt" - ${contest.startsAt}::timestamptz)))::int
            )
          ),
          "updatedAt" = now()
      WHERE "contestId" = ${id};
    `;

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_TIMES_RECALCULATED',
      entityType: 'Contest',
      entityId: id,
      detail: { updated, startsAt: contest.startsAt.toISOString() },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'SCOREBOARD_UPDATED', contestId: id, at: now() });
    return { ok: true, updated };
  });

  /**
   * Pausa a competicao.
   *
   * O cronometro para para todo mundo e nenhuma submissao e aceita ate a
   * retomada. O fim da prova anda para frente pelo tempo pausado, entao
   * ninguem perde minutos por um problema que nao e dele.
   */
  app.post('/:id/pause', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ reason: z.string().trim().min(3).max(300) })
      .parse(request.body);

    const contest = await requireContest(id);
    if (contest.pausedAt) throw badRequest('Esta competição já está pausada.');

    const agora = new Date();
    const status = contestStatus(contest, agora);
    if (status.phase === 'ENDED') throw badRequest('A competição já terminou.');

    await prisma.$transaction(async (tx) => {
      await tx.contest.update({ where: { id }, data: { pausedAt: agora } });
      await tx.contestPause.create({
        data: {
          contestId: id,
          startedAt: agora,
          reason: body.reason,
          startedById: request.currentUser!.id,
        },
      });
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_PAUSED',
      entityType: 'Contest',
      entityId: id,
      detail: { reason: body.reason, elapsedSeconds: status.elapsedSeconds },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'CONTEST_UPDATED', contestId: id, at: now() });
    return { ok: true, pausedAt: agora.toISOString() };
  });

  /** Retoma a competicao, descontando o tempo que ficou parada. */
  app.post('/:id/resume', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const contest = await requireContest(id);
    if (!contest.pausedAt) throw badRequest('Esta competição não está pausada.');

    const agora = new Date();
    const duracao = Math.max(
      0,
      Math.floor((agora.getTime() - contest.pausedAt.getTime()) / 1000),
    );

    await prisma.$transaction(async (tx) => {
      await tx.contest.update({
        where: { id },
        data: { pausedAt: null, pausedSeconds: contest.pausedSeconds + duracao },
      });
      const aberta = await tx.contestPause.findFirst({
        where: { contestId: id, endedAt: null },
        orderBy: { startedAt: 'desc' },
      });
      if (aberta) {
        await tx.contestPause.update({ where: { id: aberta.id }, data: { endedAt: agora } });
      }
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_RESUMED',
      entityType: 'Contest',
      entityId: id,
      detail: { pausedForSeconds: duracao },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'CONTEST_UPDATED', contestId: id, at: now() });
    return { ok: true, pausedForSeconds: duracao };
  });

  /**
   * Encerra a competicao antes da hora.
   *
   * Nao mexe na duracao de proposito: ela e o que o placar usa para saber
   * quais submissoes valem, e encurta-la descartaria o que os times ja
   * fizeram. Aqui a prova apenas para de aceitar envio.
   */
  app.post('/:id/finish', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(request.body);

    const contest = await requireContest(id);
    if (contest.finishedAt) throw badRequest('Esta competição já foi encerrada.');

    const agora = new Date();
    const status = contestStatus(contest, agora);

    await prisma.$transaction(async (tx) => {
      // Encerrar durante uma pausa fecha a pausa em aberto: deixar pendurada
      // faria o historico mentir sobre quanto tempo a prova ficou parada.
      if (contest.pausedAt) {
        await tx.contestPause.updateMany({
          where: { contestId: id, endedAt: null },
          data: { endedAt: agora },
        });
      }
      await tx.contest.update({
        where: { id },
        data: {
          finishedAt: agora,
          pausedAt: null,
          pausedSeconds: contest.pausedAt
            ? contest.pausedSeconds +
              Math.max(0, Math.floor((agora.getTime() - contest.pausedAt.getTime()) / 1000))
            : contest.pausedSeconds,
        },
      });
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_FINISHED_EARLY',
      entityType: 'Contest',
      entityId: id,
      detail: {
        reason: body.reason,
        elapsedSeconds: status.elapsedSeconds,
        remainingSeconds: status.remainingSeconds,
      },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'CONTEST_UPDATED', contestId: id, at: now() });
    return { ok: true, finishedAt: agora.toISOString() };
  });

  /** Desfaz o encerramento antecipado, caso tenha sido engano. */
  app.post('/:id/reopen', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(request.body);

    const contest = await requireContest(id);
    if (!contest.finishedAt) throw badRequest('Esta competição não foi encerrada antes da hora.');

    await prisma.contest.update({ where: { id }, data: { finishedAt: null } });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_REOPENED',
      entityType: 'Contest',
      entityId: id,
      detail: { reason: body.reason, finishedAt: contest.finishedAt.toISOString() },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    realtime.publish({ type: 'CONTEST_UPDATED', contestId: id, at: now() });
    return { ok: true };
  });

  /** Historico de pausas, com motivo e responsavel. */
  app.get('/:id/pauses', { onRequest: [app.requireRole('ADMIN', 'JUDGE', 'SITE')] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const pausas = await prisma.contestPause.findMany({
      where: { contestId: id },
      orderBy: { startedAt: 'desc' },
      include: { startedBy: { select: { username: true, fullName: true } } },
    });

    return {
      items: pausas.map((pausa) => ({
        id: pausa.id,
        reason: pausa.reason,
        startedAt: pausa.startedAt.toISOString(),
        endedAt: pausa.endedAt?.toISOString() ?? null,
        seconds: pausa.endedAt
          ? Math.floor((pausa.endedAt.getTime() - pausa.startedAt.getTime()) / 1000)
          : null,
        startedBy: pausa.startedBy,
      })),
    };
  });

  /** Inscricao de times na competicao. */
  app.get('/:id/teams', { onRequest: [app.requireRole('ADMIN', 'JUDGE', 'SITE')] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const memberships = await prisma.contestTeam.findMany({
      where: { contestId: id },
      include: { user: { include: { site: true } } },
      orderBy: { user: { teamName: 'asc' } },
    });
    return {
      items: memberships.map((membership) => ({
        userId: membership.user.id,
        username: membership.user.username,
        teamName: membership.user.teamName ?? membership.user.fullName,
        institution: membership.user.institution,
        site: membership.user.site?.name ?? null,
        seat: membership.user.seat,
        room: membership.user.room,
        unofficial: membership.user.unofficial,
        enabled: membership.user.enabled,
      })),
    };
  });

  /**
   * Todos os times cadastrados, cada um com a marca de inscrito ou nao.
   *
   * `/:id/teams` responde "quem esta nesta competicao"; esta responde "quem eu
   * posso colocar nela". Filtrar no servidor mantem o contador certo: "so os
   * que faltam" tem que dizer quantos faltam, nao quantos faltam nesta pagina.
   */
  app.get('/:id/eligible-teams', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        search: z.string().max(120).optional(),
        situacao: z.enum(['todos', 'inscritos', 'fora']).default('todos'),
        ...paginationQuery,
      })
      .parse(request.query);

    await requireContest(id);

    const busca = query.search?.trim();
    const where = {
      role: 'TEAM' as const,
      ...(busca
        ? {
            OR: [
              { username: { contains: busca, mode: 'insensitive' as const } },
              { fullName: { contains: busca, mode: 'insensitive' as const } },
              { teamName: { contains: busca, mode: 'insensitive' as const } },
              { institution: { contains: busca, mode: 'insensitive' as const } },
            ],
          }
        : {}),
      ...(query.situacao === 'inscritos'
        ? { memberships: { some: { contestId: id } } }
        : query.situacao === 'fora'
          ? { memberships: { none: { contestId: id } } }
          : {}),
    };

    const [total, inscritos, times] = await Promise.all([
      prisma.user.count({ where }),
      // Contadores da competicao inteira, para os botoes de marcar em massa.
      prisma.contestTeam.count({ where: { contestId: id } }),
      prisma.user.findMany({
        where,
        orderBy: [{ teamName: 'asc' }, { username: 'asc' }],
        include: {
          site: { select: { name: true } },
          memberships: { where: { contestId: id }, select: { contestId: true } },
        },
        ...paginacao(query),
      }),
    ]);

    const totalDeTimes = await prisma.user.count({ where: { role: 'TEAM' } });

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      enrolledTotal: inscritos,
      teamsTotal: totalDeTimes,
      items: times.map((time) => ({
        userId: time.id,
        username: time.username,
        teamName: time.teamName ?? time.fullName,
        institution: time.institution,
        site: time.site?.name ?? null,
        room: time.room,
        seat: time.seat,
        enabled: time.enabled,
        unofficial: time.unofficial,
        enrolled: time.memberships.length > 0,
      })),
    };
  });

  app.post('/:id/teams', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        userIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
        /** Atalho usado no dia da prova: inscreve todos os times cadastrados. */
        allTeams: z.boolean().default(false),
      })
      .parse(request.body);

    await requireContest(id);

    let userIds = body.userIds ?? [];
    if (body.allTeams) {
      const teams = await prisma.user.findMany({
        where: { role: 'TEAM', enabled: true },
        select: { id: true },
      });
      userIds = teams.map((team) => team.id);
    }
    if (userIds.length === 0) throw badRequest('Informe ao menos um time.');

    const result = await prisma.contestTeam.createMany({
      data: userIds.map((userId) => ({ contestId: id, userId })),
      skipDuplicates: true,
    });

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_TEAMS_ADDED',
      entityType: 'Contest',
      entityId: id,
      detail: { added: result.count },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    return { ok: true, added: result.count };
  });

  /**
   * Remove varios times de uma vez.
   *
   * Devolve, time a time, o que nao deu para tirar. Um laco de DELETE no
   * navegador funcionaria, mas quem clicou em "remover 30 times" e viu 28
   * sairem precisa saber QUAIS dois ficaram e por que -- e nao descobrir isso
   * conferindo a lista na mao.
   */
  app.post('/:id/teams/remove', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ userIds: z.array(z.string().uuid()).min(1).max(2000) })
      .parse(request.body);

    await requireContest(id);

    // Quem ja submeteu nao sai: apagar a inscricao levaria junto o historico
    // do time no placar. Para esses o caminho e "fora de competicao".
    const comSubmissao = await prisma.submission.groupBy({
      by: ['teamId'],
      where: { contestId: id, teamId: { in: body.userIds } },
      _count: true,
    });
    const bloqueados = new Set(comSubmissao.map((linha) => linha.teamId));
    const removiveis = body.userIds.filter((userId) => !bloqueados.has(userId));

    const removidos = removiveis.length
      ? await prisma.contestTeam.deleteMany({
          where: { contestId: id, userId: { in: removiveis } },
        })
      : { count: 0 };

    const nomes = bloqueados.size
      ? await prisma.user.findMany({
          where: { id: { in: [...bloqueados] } },
          select: { id: true, teamName: true, fullName: true },
        })
      : [];

    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_TEAMS_REMOVED',
      entityType: 'Contest',
      entityId: id,
      detail: { removed: removidos.count, kept: bloqueados.size },
      ip: clientIp(request),
    });

    invalidateScoreboard(id);
    return {
      ok: true,
      removed: removidos.count,
      skipped: nomes.map((time) => ({
        userId: time.id,
        teamName: time.teamName ?? time.fullName,
        reason: 'já submeteu nesta competição',
      })),
    };
  });

  app.delete('/:id/teams/:userId', { onRequest: [requireAdmin] }, async (request) => {
    const params = z
      .object({ id: z.string().uuid(), userId: z.string().uuid() })
      .parse(request.params);

    const submissions = await prisma.submission.count({
      where: { contestId: params.id, teamId: params.userId },
    });
    if (submissions > 0) {
      throw badRequest(
        'Este time já submeteu nesta competição. Marque-o como fora de competição em vez de remover.',
      );
    }

    await prisma.contestTeam.deleteMany({
      where: { contestId: params.id, userId: params.userId },
    });
    invalidateScoreboard(params.id);
    return { ok: true };
  });

  /**
   * Apaga a competicao com tudo que pende dela.
   *
   * Nao ha desfazer: submissoes, problemas, baloes e duvidas caem por cascata,
   * e os arquivos saem do disco. Por isso sao duas travas -- a competicao
   * precisa estar desativada, e o administrador precisa digitar o nome dela.
   * A confirmacao vai na query porque nem todo cliente HTTP manda corpo em
   * DELETE.
   */
  app.delete('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({ confirmName: z.string().max(200).optional() })
      .parse(request.query ?? {});
    const contest = await requireContest(id);

    if (contest.active) {
      throw badRequest(
        'Esta é a competição ativa. Clique em "Desativar" antes de apagar, para não derrubar ' +
          'uma prova em andamento por engano.',
      );
    }

    // Comparacao tolerante a espaco e caixa: quem esta apagando ja passou pelo
    // aviso, nao precisa brigar com o teclado.
    const digitado = (query.confirmName ?? '').trim().toLocaleLowerCase('pt-BR');
    if (digitado !== contest.name.trim().toLocaleLowerCase('pt-BR')) {
      throw badRequest(
        `Para apagar, digite o nome exato da competição: "${contest.name}".`,
      );
    }

    const resumo = await deleteContestCompletely(id);
    await audit({
      actorId: request.currentUser!.id,
      action: 'CONTEST_DELETED',
      entityType: 'Contest',
      entityId: id,
      detail: { name: contest.name, ...resumo },
      ip: clientIp(request),
    });
    return { ok: true, ...resumo };
  });
};
