import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { canSeeUnfrozenScoreboard } from '@bocadelobo/shared';
import { forbidden } from '../lib/errors.js';
import { booleanQuery } from '../lib/query.js';
import { resolveContest } from '../services/contest.service.js';
import { buildScoreboard } from '../services/scoreboard.service.js';

export const scoreboardRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Placar. Sem sessao so e servido se a competicao estiver marcada como
   * publica -- em seletiva interna a organizacao costuma querer o placar
   * fechado.
   */
  app.get('/', async (request) => {
    const query = z
      .object({
        contestId: z.string().uuid().optional(),
        /** Placar real, ignorando o congelamento (somente juiz/admin). */
        full: booleanQuery.default(false),
      })
      .parse(request.query);

    const contest = await resolveContest(query.contestId);
    const user = request.currentUser;

    if (!contest.scoreboardPublic && !user) {
      throw forbidden('O placar desta competição não é público.');
    }

    const revealAll = query.full && !!user && canSeeUnfrozenScoreboard(user.role);
    if (query.full && !revealAll) {
      throw forbidden('Apenas a organização pode ver o placar sem congelamento.');
    }

    return buildScoreboard(contest, { revealAll });
  });

  /**
   * Exportacao do placar final em JSON, no formato consumido pelo ICPC
   * Resolver (times, problemas e submissoes com tempo e veredito). Serve para
   * rodar a premiacao com o placar congelado e para arquivar o resultado.
   */
  app.get('/export', { onRequest: [app.requireRole('ADMIN', 'JUDGE', 'SITE')] }, async (request) => {
    const query = z.object({ contestId: z.string().uuid().optional() }).parse(request.query);
    const contest = await resolveContest(query.contestId);
    const view = await buildScoreboard(contest, { revealAll: true });

    return {
      contest: {
        id: contest.id,
        name: contest.name,
        startsAt: contest.startsAt.toISOString(),
        durationSeconds: contest.durationSeconds,
        freezeDurationSeconds: contest.freezeDurationSeconds,
        penaltyMinutesPerWrongAnswer: contest.penaltyMinutesPerWrongAnswer,
      },
      problems: view.scoreboard.problems,
      standings: view.scoreboard.rows.map((row) => ({
        rank: row.rank,
        teamId: row.team.id,
        team: row.team.name,
        institution: row.team.institution ?? null,
        site: row.team.siteName ?? null,
        unofficial: Boolean(row.team.unofficial),
        solved: row.solved,
        penalty: row.penalty,
        problems: view.scoreboard.problems.map((problem) => {
          const cell = row.cells[problem.id]!;
          return {
            letter: problem.letter,
            solved: cell.state === 'SOLVED' || cell.state === 'SOLVED_FIRST',
            firstToSolve: cell.state === 'SOLVED_FIRST',
            attempts: cell.attempts,
            pending: cell.pending,
            timeMinutes: cell.solvedAtMinute,
          };
        }),
      })),
      generatedAt: new Date().toISOString(),
    };
  });
};
