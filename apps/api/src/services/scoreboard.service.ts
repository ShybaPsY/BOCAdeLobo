import type { Contest } from '@prisma/client';
import {
  computeScoreboard,
  freezeAtSeconds,
  type ScoreboardOptions,
  type ScoreboardProblemInput,
  type ScoreboardResult,
  type ScoreboardSubmission,
  type ScoreboardTeamInput,
} from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { contestStatus, toWindow } from './contest.service.js';

/**
 * Monta o placar a partir do banco, em duas visoes: a publica respeita o
 * congelamento, a completa (juiz/admin) mostra tudo.
 *
 * O cache curto em memoria evita recomputar a cada F5 de 200 times; ele e
 * invalidado por evento sempre que um veredito muda.
 */

interface CacheEntry {
  key: string;
  computedAt: number;
  result: ScoreboardResult;
}

const CACHE_TTL_MS = 2000;
const cache = new Map<string, CacheEntry>();

export function invalidateScoreboard(contestId?: string): void {
  if (!contestId) {
    cache.clear();
    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${contestId}:`)) cache.delete(key);
  }
}

export interface ScoreboardView {
  contest: {
    id: string;
    name: string;
    startsAt: string;
    durationSeconds: number;
    penaltyMinutesPerWrongAnswer: number;
  };
  status: ReturnType<typeof contestStatus>;
  frozen: boolean;
  scoreboard: ScoreboardResult;
  generatedAt: string;
}

export async function buildScoreboard(
  contest: Contest,
  options: { revealAll: boolean; at?: Date } = { revealAll: false },
): Promise<ScoreboardView> {
  const at = options.at ?? new Date();
  const status = contestStatus(contest, at);
  const cacheKey = `${contest.id}:${options.revealAll ? 'full' : 'public'}`;

  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.computedAt < CACHE_TTL_MS) {
    return wrap(contest, status, cached.result, cacheKey);
  }

  const [teamRows, problemRows, submissionRows] = await Promise.all([
    prisma.contestTeam.findMany({
      where: { contestId: contest.id, user: { role: 'TEAM' } },
      include: { user: { include: { site: true } } },
      orderBy: { user: { teamName: 'asc' } },
    }),
    prisma.problem.findMany({
      where: { contestId: contest.id, visible: true },
      orderBy: [{ order: 'asc' }, { letter: 'asc' }],
    }),
    prisma.submission.findMany({
      where: { contestId: contest.id },
      select: {
        id: true,
        teamId: true,
        problemId: true,
        contestSeconds: true,
        number: true,
        verdict: true,
        released: true,
      },
      orderBy: [{ contestSeconds: 'asc' }, { number: 'asc' }],
    }),
  ]);

  const teams: ScoreboardTeamInput[] = teamRows.map((row) => ({
    id: row.user.id,
    name: row.user.teamName ?? row.user.fullName,
    institution: row.user.institution,
    siteId: row.user.siteId,
    siteName: row.user.site?.name ?? null,
    unofficial: row.user.unofficial,
  }));

  const problems: ScoreboardProblemInput[] = problemRows.map((problem) => ({
    id: problem.id,
    letter: problem.letter,
    name: problem.name,
    colorName: problem.colorName,
    colorHex: problem.colorHex,
  }));

  // Submissao ainda nao liberada aparece como pendente no placar, mesmo para
  // o juiz -- o placar mostra o que ja e oficial, e a fila mostra o resto.
  const submissions: ScoreboardSubmission[] = submissionRows.map((submission) => ({
    id: submission.id,
    teamId: submission.teamId,
    problemId: submission.problemId,
    contestSeconds: submission.contestSeconds,
    sequence: submission.number,
    verdict: submission.released ? submission.verdict : 'PENDING',
  }));

  const scoreOptions: ScoreboardOptions = {
    penaltyMinutesPerWrongAnswer: contest.penaltyMinutesPerWrongAnswer,
    penalizeCompilationError: contest.penalizeCompilationError,
    freezeAtSeconds: options.revealAll ? null : effectiveFreeze(contest, status),
    durationSeconds: contest.durationSeconds,
  };

  const result = computeScoreboard(teams, problems, submissions, scoreOptions);
  cache.set(cacheKey, { key: cacheKey, computedAt: Date.now(), result });
  return wrap(contest, status, result, cacheKey);
}

/**
 * O congelamento so vale enquanto a competicao nao acabou de ser revelada.
 * Terminada a prova, o placar publico continua congelado ate a organizacao
 * liberar (o "descongelamento" e uma acao explicita do admin), porque a
 * premiacao acontece com o resolver rodando em cima do placar congelado.
 */
function effectiveFreeze(
  contest: Contest,
  status: ReturnType<typeof contestStatus>,
): number | null {
  if (contest.freezeDurationSeconds <= 0) return null;
  const freeze = freezeAtSeconds(toWindow(contest));
  if (freeze === null) return null;
  return status.elapsedSeconds >= freeze ? freeze : null;
}

function wrap(
  contest: Contest,
  status: ReturnType<typeof contestStatus>,
  result: ScoreboardResult,
  cacheKey: string,
): ScoreboardView {
  return {
    contest: {
      id: contest.id,
      name: contest.name,
      startsAt: contest.startsAt.toISOString(),
      durationSeconds: contest.durationSeconds,
      penaltyMinutesPerWrongAnswer: contest.penaltyMinutesPerWrongAnswer,
    },
    status,
    frozen: cacheKey.endsWith(':public') && result.frozen,
    scoreboard: result,
    generatedAt: new Date().toISOString(),
  };
}
