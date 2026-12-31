import { contestMinute } from './contest-time.js';
import { isFinalVerdict, type Verdict } from './verdicts.js';

/**
 * Motor de pontuacao no formato ICPC / Maratona de Programacao.
 *
 * Regras implementadas:
 *  - Um problema conta como resolvido no primeiro veredito ACCEPTED.
 *  - A penalidade do problema resolvido e o minuto (truncado) do ACCEPTED
 *    somado a `penaltyMinutesPerWrongAnswer` por submissao incorreta ANTERIOR
 *    ao acerto. Tentativas depois do acerto nao contam.
 *  - Problemas nao resolvidos nao geram penalidade alguma.
 *  - Classificacao: mais problemas resolvidos; empate -> menor penalidade;
 *    empate -> menor tempo do ultimo acerto; empate persistente -> os times
 *    dividem a mesma colocacao (ICPC nao desempata alem disso).
 *  - Congelamento: submissoes feitas a partir de `freezeAtSeconds` nao alteram
 *    o placar publico; aparecem como pendentes.
 *
 * Este modulo e puro (sem I/O, sem data corrente implicita) de proposito: ele
 * e a peca mais critica do sistema e precisa ser testavel exaustivamente.
 */

export interface ScoreboardOptions {
  /** Penalidade em minutos por submissao incorreta anterior ao acerto. Padrao ICPC: 20. */
  penaltyMinutesPerWrongAnswer: number;
  /**
   * Erro de compilacao conta como tentativa incorreta?
   * O regulamento oficial do ICPC conta; varios seletivos locais nao contam.
   */
  penalizeCompilationError: boolean;
  /**
   * Segundo de competicao a partir do qual o placar congela.
   * `null` = sem congelamento (visao do juiz / placar final).
   */
  freezeAtSeconds: number | null;
  /**
   * Segundo de competicao em que a competicao termina. Submissoes depois disso
   * sao ignoradas (protege contra relogio errado ou reabertura acidental).
   */
  durationSeconds: number;
}

export const DEFAULT_SCOREBOARD_OPTIONS: ScoreboardOptions = {
  penaltyMinutesPerWrongAnswer: 20,
  penalizeCompilationError: true,
  freezeAtSeconds: null,
  durationSeconds: 18000,
};

export interface ScoreboardSubmission {
  id: string;
  teamId: string;
  problemId: string;
  /** Segundos desde o inicio da competicao. */
  contestSeconds: number;
  /**
   * Numero sequencial da submissao na competicao.
   *
   * E o desempate quando duas submissoes caem no mesmo segundo -- situacao
   * real: o time envia a correcao logo depois de perceber o erro, e as duas
   * podem registrar o mesmo segundo. Ordenar por identificador seria
   * arbitrario e poderia cobrar 20 minutos de penalidade indevidamente.
   */
  sequence: number;
  /** Veredito ja liberado para o time. Use 'PENDING' para o que ainda nao saiu. */
  verdict: Verdict;
}

export interface ScoreboardTeamInput {
  id: string;
  name: string;
  institution?: string | null;
  siteId?: string | null;
  siteName?: string | null;
  /** Times "fora de competicao" (convidados, staff) aparecem sem colocacao. */
  unofficial?: boolean;
}

export interface ScoreboardProblemInput {
  id: string;
  letter: string;
  name: string;
  colorName?: string | null;
  colorHex?: string | null;
}

export type CellState =
  | 'UNTRIED'
  | 'PENDING'
  | 'SOLVED'
  | 'SOLVED_FIRST'
  | 'FAILED';

export interface ScoreboardCell {
  problemId: string;
  state: CellState;
  /** Tentativas que contaram (nao inclui a pendente nem as posteriores ao acerto). */
  attempts: number;
  /** Submissoes ainda sem veredito publico (congeladas ou na fila). */
  pending: number;
  /** Segundo do acerto, quando resolvido. */
  solvedAtSeconds: number | null;
  /** Minuto exibido no placar, quando resolvido. */
  solvedAtMinute: number | null;
  /** Penalidade total gerada por este problema. */
  penalty: number;
}

export interface ScoreboardRow {
  rank: number | null;
  team: ScoreboardTeamInput;
  solved: number;
  penalty: number;
  /** Segundo do ultimo acerto (criterio de desempate). */
  lastSolvedAtSeconds: number | null;
  cells: Record<string, ScoreboardCell>;
}

export interface ScoreboardResult {
  problems: ScoreboardProblemInput[];
  rows: ScoreboardRow[];
  /** Mapa problema -> id do time que resolveu primeiro (entre os vereditos visiveis). */
  firstToSolve: Record<string, string | null>;
  /** Estatisticas por problema, usadas na barra de resumo da interface. */
  problemStats: Record<
    string,
    { solved: number; attempts: number; pending: number; firstSolvedAtSeconds: number | null }
  >;
  frozen: boolean;
}

/**
 * Ordem de chegada das submissoes: segundo da prova, depois o numero
 * sequencial que a API atribui na ordem de entrada. O id so entra como
 * ultimo criterio para a ordenacao ser estavel entre execucoes.
 */
function compararPorChegada(a: ScoreboardSubmission, b: ScoreboardSubmission): number {
  if (a.contestSeconds !== b.contestSeconds) return a.contestSeconds - b.contestSeconds;
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function emptyCell(problemId: string): ScoreboardCell {
  return {
    problemId,
    state: 'UNTRIED',
    attempts: 0,
    pending: 0,
    solvedAtSeconds: null,
    solvedAtMinute: null,
    penalty: 0,
  };
}

/**
 * Uma submissao conta como tentativa incorreta para fins de penalidade?
 *
 * Nao contam: pendentes/em julgamento (ainda sem resposta), "procure a equipe
 * de apoio" (situacao administrativa, nao erro do time) e falhas internas do
 * julgamento. Erro de compilacao depende da configuracao.
 */
export function countsAsAttempt(verdict: Verdict, options: ScoreboardOptions): boolean {
  if (!isFinalVerdict(verdict)) return false;
  if (verdict === 'ACCEPTED') return false;
  if (verdict === 'CONTACT_STAFF' || verdict === 'JUDGING_ERROR') return false;
  if (verdict === 'COMPILATION_ERROR') return options.penalizeCompilationError;
  return true;
}

/**
 * Uma submissao e "visivel" no placar sendo calculado?
 * Depois do congelamento a submissao existe, mas o resultado nao entra na conta.
 */
function isRevealed(submission: ScoreboardSubmission, options: ScoreboardOptions): boolean {
  if (!isFinalVerdict(submission.verdict)) return false;
  if (options.freezeAtSeconds === null) return true;
  return submission.contestSeconds < options.freezeAtSeconds;
}

export function computeScoreboard(
  teams: ScoreboardTeamInput[],
  problems: ScoreboardProblemInput[],
  submissions: ScoreboardSubmission[],
  options: ScoreboardOptions = DEFAULT_SCOREBOARD_OPTIONS,
): ScoreboardResult {
  const problemIds = new Set(problems.map((p) => p.id));
  const teamIds = new Set(teams.map((t) => t.id));

  // Descarta o que nao pertence a este placar: submissao de time/problema
  // removido, tempo negativo (antes do inicio) ou depois do fim da competicao.
  const relevant = submissions
    .filter(
      (s) =>
        teamIds.has(s.teamId) &&
        problemIds.has(s.problemId) &&
        s.contestSeconds >= 0 &&
        s.contestSeconds < options.durationSeconds,
    )
    .sort(compararPorChegada);

  const byTeam = new Map<string, ScoreboardSubmission[]>();
  for (const team of teams) byTeam.set(team.id, []);
  for (const submission of relevant) {
    byTeam.get(submission.teamId)!.push(submission);
  }

  const rows: ScoreboardRow[] = teams.map((team) => {
    const cells: Record<string, ScoreboardCell> = {};
    for (const problem of problems) cells[problem.id] = emptyCell(problem.id);

    const perProblem = new Map<string, ScoreboardSubmission[]>();
    for (const submission of byTeam.get(team.id) ?? []) {
      const list = perProblem.get(submission.problemId);
      if (list) list.push(submission);
      else perProblem.set(submission.problemId, [submission]);
    }

    let solved = 0;
    let penalty = 0;
    let lastSolvedAtSeconds: number | null = null;

    for (const [problemId, list] of perProblem) {
      const cell = cells[problemId]!;
      let attemptsBeforeAccept = 0;
      let accepted: ScoreboardSubmission | null = null;

      for (const submission of list) {
        if (accepted) break; // tudo depois do acerto e irrelevante
        if (!isRevealed(submission, options)) {
          cell.pending += 1;
          continue;
        }
        if (submission.verdict === 'ACCEPTED') {
          accepted = submission;
          break;
        }
        if (countsAsAttempt(submission.verdict, options)) {
          attemptsBeforeAccept += 1;
        }
      }

      cell.attempts = attemptsBeforeAccept;

      if (accepted) {
        cell.state = 'SOLVED';
        cell.solvedAtSeconds = accepted.contestSeconds;
        cell.solvedAtMinute = contestMinute(accepted.contestSeconds);
        cell.penalty =
          cell.solvedAtMinute + attemptsBeforeAccept * options.penaltyMinutesPerWrongAnswer;
        cell.pending = 0; // submissoes anteriores pendentes deixam de importar
        solved += 1;
        penalty += cell.penalty;
        if (lastSolvedAtSeconds === null || accepted.contestSeconds > lastSolvedAtSeconds) {
          lastSolvedAtSeconds = accepted.contestSeconds;
        }
      } else if (cell.pending > 0) {
        cell.state = 'PENDING';
      } else if (attemptsBeforeAccept > 0) {
        cell.state = 'FAILED';
      } else {
        // So houve submissoes que nao contam (ex.: contact staff). Marca como
        // tentado sem penalidade para o time enxergar que mexeu no problema.
        cell.state = list.length > 0 ? 'FAILED' : 'UNTRIED';
      }
    }

    return {
      rank: null,
      team,
      solved,
      penalty,
      lastSolvedAtSeconds,
      cells,
    };
  });

  rankRows(rows);

  // Primeiro a resolver (balao dourado). Considera apenas times oficiais e
  // apenas vereditos ja revelados neste recorte do placar.
  const firstToSolve: Record<string, string | null> = {};
  const problemStats: ScoreboardResult['problemStats'] = {};
  for (const problem of problems) {
    firstToSolve[problem.id] = null;
    problemStats[problem.id] = {
      solved: 0,
      attempts: 0,
      pending: 0,
      firstSolvedAtSeconds: null,
    };
  }

  for (const row of rows) {
    for (const problem of problems) {
      const cell = row.cells[problem.id]!;
      const stats = problemStats[problem.id]!;
      stats.attempts += cell.attempts;
      stats.pending += cell.pending;
      if (cell.solvedAtSeconds === null) continue;
      stats.solved += 1;
      if (row.team.unofficial) continue;
      if (
        stats.firstSolvedAtSeconds === null ||
        cell.solvedAtSeconds < stats.firstSolvedAtSeconds
      ) {
        stats.firstSolvedAtSeconds = cell.solvedAtSeconds;
        firstToSolve[problem.id] = row.team.id;
      }
    }
  }

  for (const row of rows) {
    for (const problem of problems) {
      const cell = row.cells[problem.id]!;
      if (cell.state === 'SOLVED' && firstToSolve[problem.id] === row.team.id) {
        cell.state = 'SOLVED_FIRST';
      }
    }
  }

  return {
    problems,
    rows,
    firstToSolve,
    problemStats,
    frozen: options.freezeAtSeconds !== null,
  };
}

/**
 * Ordena e numera as colocacoes. Times empatados em (resolvidos, penalidade,
 * ultimo acerto) recebem a MESMA colocacao, e a proxima colocacao pula os
 * empatados -- e assim que o ICPC apresenta o placar.
 * Times fora de competicao ficam no fim, sem colocacao.
 */
export function rankRows(rows: ScoreboardRow[]): void {
  rows.sort(compareRows);

  let lastRank = 0;
  let index = 0;
  let previous: ScoreboardRow | null = null;

  for (const row of rows) {
    if (row.team.unofficial) {
      row.rank = null;
      continue;
    }
    index += 1;
    if (previous && isTied(previous, row)) {
      row.rank = lastRank;
    } else {
      row.rank = index;
      lastRank = index;
    }
    previous = row;
  }
}

function isTied(a: ScoreboardRow, b: ScoreboardRow): boolean {
  return (
    a.solved === b.solved &&
    a.penalty === b.penalty &&
    a.lastSolvedAtSeconds === b.lastSolvedAtSeconds
  );
}

export function compareRows(a: ScoreboardRow, b: ScoreboardRow): number {
  // Times fora de competicao sempre no fim.
  if (Boolean(a.team.unofficial) !== Boolean(b.team.unofficial)) {
    return a.team.unofficial ? 1 : -1;
  }
  if (a.solved !== b.solved) return b.solved - a.solved;
  if (a.penalty !== b.penalty) return a.penalty - b.penalty;

  const aLast = a.lastSolvedAtSeconds;
  const bLast = b.lastSolvedAtSeconds;
  if (aLast !== bLast) {
    if (aLast === null) return 1;
    if (bLast === null) return -1;
    return aLast - bLast;
  }
  // Empate real: ordena por nome so para a tabela nao "dancar" entre requisicoes.
  return a.team.name.localeCompare(b.team.name, 'pt-BR');
}
