import { join } from 'node:path';
import type { Contest } from '@prisma/client';
import {
  contestPhase,
  contestSecondsAt,
  freezeAtSeconds,
  blindAtSeconds,
  isContestRunning,
  type ContestPhase,
  type ContestWindow,
} from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { forbidden, notFound } from '../lib/errors.js';
import { problemFolder, removeStoredPath } from '../lib/storage.js';

export function toWindow(contest: Contest): ContestWindow {
  return {
    startsAt: contest.startsAt,
    durationSeconds: contest.durationSeconds,
    freezeDurationSeconds: contest.freezeDurationSeconds,
    blindDurationSeconds: contest.blindDurationSeconds,
    pausedAt: contest.pausedAt,
    pausedSeconds: contest.pausedSeconds,
    finishedAt: contest.finishedAt,
  };
}

export async function getActiveContest(): Promise<Contest | null> {
  return prisma.contest.findFirst({ where: { active: true }, orderBy: { startsAt: 'desc' } });
}

export async function requireActiveContest(): Promise<Contest> {
  const contest = await getActiveContest();
  if (!contest) throw notFound('Nenhuma competição ativa no momento.');
  return contest;
}

export async function requireContest(id: string): Promise<Contest> {
  const contest = await prisma.contest.findUnique({ where: { id } });
  if (!contest) throw notFound('Competição não encontrada.');
  return contest;
}

/**
 * Resolve a competicao de trabalho: a informada por parametro ou, na ausencia
 * dela, a ativa. As telas dos times sempre usam a ativa.
 */
export async function resolveContest(contestId?: string | null): Promise<Contest> {
  return contestId ? requireContest(contestId) : requireActiveContest();
}

export interface ContestStatus {
  phase: ContestPhase;
  elapsedSeconds: number;
  remainingSeconds: number;
  freezeAtSeconds: number | null;
  blindAtSeconds: number | null;
  running: boolean;
  /** Competicao pausada pela organizacao. */
  paused: boolean;
  /** Encerrada antes da hora pela organizacao. */
  finishedEarly: boolean;
  /** Ha quantos segundos esta pausada (relogio de parede). */
  pausedForSeconds: number;
  /** Total ja acumulado em pausas, em segundos. */
  pausedSeconds: number;
  /** Placar publico esta congelado agora? */
  scoreboardFrozen: boolean;
  /** Times deixaram de ver os proprios vereditos? */
  blind: boolean;
  serverTime: string;
}

export function contestStatus(contest: Contest, at = new Date()): ContestStatus {
  const window = toWindow(contest);
  const elapsed = contestSecondsAt(window, at);
  const freeze = freezeAtSeconds(window);
  const blind = blindAtSeconds(window);
  const phase = contestPhase(window, at);

  return {
    phase,
    elapsedSeconds: elapsed,
    remainingSeconds: Math.max(0, contest.durationSeconds - Math.max(0, elapsed)),
    freezeAtSeconds: freeze,
    blindAtSeconds: blind,
    running: isContestRunning(window, at),
    paused: contest.pausedAt !== null && phase !== 'ENDED',
    finishedEarly: contest.finishedAt !== null,
    pausedForSeconds: contest.pausedAt
      ? Math.max(0, Math.floor((at.getTime() - contest.pausedAt.getTime()) / 1000))
      : 0,
    pausedSeconds: contest.pausedSeconds,
    scoreboardFrozen: freeze !== null && elapsed >= freeze && phase !== 'ENDED',
    blind: blind !== null && elapsed >= blind && phase !== 'ENDED',
    serverTime: at.toISOString(),
  };
}

/**
 * Regra de submissao: so durante a prova. Nunca aceitar submissao fora da
 * janela evita um problema classico -- time submete depois do fim e o placar
 * final muda quando alguem rejulga.
 */
export function assertSubmissionAllowed(contest: Contest, at = new Date()): void {
  const status = contestStatus(contest, at);
  if (status.phase === 'BEFORE') {
    throw forbidden('A competição ainda não começou.');
  }
  if (status.phase === 'ENDED') {
    throw forbidden('A competição já terminou. Submissões estão encerradas.');
  }
  if (status.phase === 'PAUSED') {
    throw forbidden('A competição está pausada pela organização. Aguarde a retomada.');
  }
}

/**
 * O time enxerga o veredito desta submissao?
 * Durante o "blind" (usado por alguns seletivos) os times param de receber
 * respostas, mas as submissoes continuam sendo julgadas normalmente.
 */
export function teamCanSeeVerdict(contest: Contest, contestSeconds: number, at = new Date()): boolean {
  const blind = blindAtSeconds(toWindow(contest));
  if (blind === null) return true;
  const status = contestStatus(contest, at);
  if (status.phase === 'ENDED') return true;
  return contestSeconds < blind;
}

export interface ContestDeletionSummary {
  problems: number;
  submissions: number;
  teams: number;
  balloons: number;
  clarifications: number;
  printJobs: number;
}

/**
 * Apaga uma competicao inteira, com os arquivos que ela deixou em disco.
 *
 * As tabelas caem por cascata do Postgres, mas enunciados, casos de teste,
 * codigos-fonte e impressoes ficam em disco fora do banco -- sem esta limpeza
 * o servidor da prova junta gigabytes de lixo de edicoes anteriores.
 *
 * Os caminhos sao lidos antes do delete, senao as linhas ja teriam sumido.
 */
export async function deleteContestCompletely(
  contestId: string,
): Promise<ContestDeletionSummary> {
  const [problems, submissions, printJobs, teams, balloons, clarifications] = await Promise.all([
    prisma.problem.findMany({ where: { contestId }, select: { id: true } }),
    prisma.submission.findMany({ where: { contestId }, select: { id: true } }),
    prisma.printJob.findMany({ where: { contestId }, select: { id: true } }),
    prisma.contestTeam.count({ where: { contestId } }),
    prisma.balloon.count({ where: { contestId } }),
    prisma.clarification.count({ where: { contestId } }),
  ]);

  await prisma.contest.delete({ where: { id: contestId } });

  // Depois do banco: se a remocao dos arquivos falhar no meio, sobra arquivo
  // orfao (inofensivo) em vez de linha apontando para arquivo que nao existe.
  for (const problem of problems) await removeStoredPath(problemFolder(problem.id));
  for (const submission of submissions) await removeStoredPath(join('submissions', submission.id));
  for (const job of printJobs) await removeStoredPath(join('prints', job.id));

  return {
    problems: problems.length,
    submissions: submissions.length,
    teams,
    balloons,
    clarifications,
    printJobs: printJobs.length,
  };
}
