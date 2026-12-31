import { describe, expect, it } from 'vitest';
import {
  computeScoreboard,
  countsAsAttempt,
  DEFAULT_SCOREBOARD_OPTIONS,
  type ScoreboardOptions,
  type ScoreboardProblemInput,
  type ScoreboardSubmission,
  type ScoreboardTeamInput,
} from '../scoreboard.js';
import type { Verdict } from '../verdicts.js';

const teams: ScoreboardTeamInput[] = [
  { id: 't1', name: 'Alpha' },
  { id: 't2', name: 'Beta' },
  { id: 't3', name: 'Gama' },
];

const problems: ScoreboardProblemInput[] = [
  { id: 'pA', letter: 'A', name: 'Problema A' },
  { id: 'pB', letter: 'B', name: 'Problema B' },
];

let counter = 0;
function sub(
  teamId: string,
  problemId: string,
  minutes: number,
  verdict: Verdict,
  seconds = 0,
): ScoreboardSubmission {
  counter += 1;
  return {
    id: `s${String(counter).padStart(4, '0')}`,
    teamId,
    problemId,
    contestSeconds: minutes * 60 + seconds,
    sequence: counter,
    verdict,
  };
}

function options(overrides: Partial<ScoreboardOptions> = {}): ScoreboardOptions {
  return { ...DEFAULT_SCOREBOARD_OPTIONS, ...overrides };
}

describe('penalidade ICPC', () => {
  it('soma o minuto do acerto e 20 min por erro anterior', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        sub('t1', 'pA', 10, 'WRONG_ANSWER'),
        sub('t1', 'pA', 25, 'TIME_LIMIT_EXCEEDED'),
        sub('t1', 'pA', 47, 'ACCEPTED'),
      ],
      options(),
    );
    const row = result.rows.find((r) => r.team.id === 't1')!;
    expect(row.solved).toBe(1);
    // 47 + 2 * 20 = 87
    expect(row.penalty).toBe(87);
    expect(row.cells.pA!.attempts).toBe(2);
    expect(row.cells.pA!.solvedAtMinute).toBe(47);
  });

  it('nao penaliza erros posteriores ao acerto', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        sub('t1', 'pA', 30, 'ACCEPTED'),
        sub('t1', 'pA', 40, 'WRONG_ANSWER'),
        sub('t1', 'pA', 50, 'WRONG_ANSWER'),
      ],
      options(),
    );
    const row = result.rows.find((r) => r.team.id === 't1')!;
    expect(row.penalty).toBe(30);
    expect(row.cells.pA!.attempts).toBe(0);
  });

  it('nao gera penalidade em problema nao resolvido', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 10, 'WRONG_ANSWER'), sub('t1', 'pA', 20, 'WRONG_ANSWER')],
      options(),
    );
    const row = result.rows.find((r) => r.team.id === 't1')!;
    expect(row.solved).toBe(0);
    expect(row.penalty).toBe(0);
    expect(row.cells.pA!.state).toBe('FAILED');
  });

  it('trunca o minuto do acerto (nao arredonda)', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 10, 'ACCEPTED', 59)],
      options(),
    );
    expect(result.rows.find((r) => r.team.id === 't1')!.penalty).toBe(10);
  });

  it('respeita a penalidade configurada', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 10, 'WRONG_ANSWER'), sub('t1', 'pA', 20, 'ACCEPTED')],
      options({ penaltyMinutesPerWrongAnswer: 5 }),
    );
    expect(result.rows.find((r) => r.team.id === 't1')!.penalty).toBe(25);
  });
});

describe('quais vereditos contam como tentativa', () => {
  it('erro de compilacao segue a configuracao', () => {
    expect(countsAsAttempt('COMPILATION_ERROR', options({ penalizeCompilationError: true }))).toBe(
      true,
    );
    expect(countsAsAttempt('COMPILATION_ERROR', options({ penalizeCompilationError: false }))).toBe(
      false,
    );
  });

  it('pendentes, contact staff e falha interna nunca penalizam', () => {
    for (const verdict of ['PENDING', 'JUDGING', 'CONTACT_STAFF', 'JUDGING_ERROR'] as Verdict[]) {
      expect(countsAsAttempt(verdict, options())).toBe(false);
    }
  });

  it('acerto nao conta como tentativa incorreta', () => {
    expect(countsAsAttempt('ACCEPTED', options())).toBe(false);
  });

  it('contact staff nao entra na penalidade do problema resolvido', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 5, 'CONTACT_STAFF'), sub('t1', 'pA', 30, 'ACCEPTED')],
      options(),
    );
    expect(result.rows.find((r) => r.team.id === 't1')!.penalty).toBe(30);
  });
});

describe('classificacao e desempate', () => {
  it('ordena por resolvidos, depois penalidade, depois ultimo acerto', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        // t1: 2 problemas, penalidade 10 + 20 = 30, ultimo acerto aos 20
        sub('t1', 'pA', 10, 'ACCEPTED'),
        sub('t1', 'pB', 20, 'ACCEPTED'),
        // t2: 2 problemas, penalidade 5 + 25 = 30, ultimo acerto aos 25
        sub('t2', 'pA', 5, 'ACCEPTED'),
        sub('t2', 'pB', 25, 'ACCEPTED'),
        // t3: 1 problema
        sub('t3', 'pA', 1, 'ACCEPTED'),
      ],
      options(),
    );
    expect(result.rows.map((r) => r.team.id)).toEqual(['t1', 't2', 't3']);
    expect(result.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('empate total compartilha a colocacao e a proxima pula', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        sub('t1', 'pA', 10, 'ACCEPTED'),
        sub('t2', 'pA', 10, 'ACCEPTED'),
        sub('t3', 'pA', 50, 'ACCEPTED'),
      ],
      options(),
    );
    const byTeam = Object.fromEntries(result.rows.map((r) => [r.team.id, r.rank]));
    expect(byTeam.t1).toBe(1);
    expect(byTeam.t2).toBe(1);
    expect(byTeam.t3).toBe(3);
  });

  it('time sem nenhum acerto fica atras de quem tem acerto', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t2', 'pA', 100, 'ACCEPTED')],
      options(),
    );
    expect(result.rows[0]!.team.id).toBe('t2');
  });

  it('times fora de competicao ficam no fim e sem colocacao', () => {
    const withGuest: ScoreboardTeamInput[] = [
      { id: 't1', name: 'Alpha' },
      { id: 'g1', name: 'Convidado', unofficial: true },
    ];
    const result = computeScoreboard(
      withGuest,
      problems,
      [sub('g1', 'pA', 1, 'ACCEPTED'), sub('t1', 'pA', 100, 'ACCEPTED')],
      options(),
    );
    expect(result.rows[0]!.team.id).toBe('t1');
    expect(result.rows[0]!.rank).toBe(1);
    expect(result.rows[1]!.rank).toBeNull();
  });
});

describe('congelamento do placar', () => {
  const freezeOptions = options({ freezeAtSeconds: 240 * 60, durationSeconds: 300 * 60 });

  it('esconde o resultado das submissoes feitas depois do congelamento', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 250, 'ACCEPTED')],
      freezeOptions,
    );
    const row = result.rows.find((r) => r.team.id === 't1')!;
    expect(row.solved).toBe(0);
    expect(row.cells.pA!.state).toBe('PENDING');
    expect(row.cells.pA!.pending).toBe(1);
  });

  it('mantem visiveis as submissoes anteriores ao congelamento', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 239, 'ACCEPTED'), sub('t1', 'pB', 241, 'ACCEPTED')],
      freezeOptions,
    );
    const row = result.rows.find((r) => r.team.id === 't1')!;
    expect(row.solved).toBe(1);
    expect(row.cells.pA!.state).not.toBe('PENDING');
    expect(row.cells.pB!.state).toBe('PENDING');
  });

  it('a submissao exatamente no minuto do congelamento ja fica congelada', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 240, 'ACCEPTED')],
      freezeOptions,
    );
    expect(result.rows.find((r) => r.team.id === 't1')!.cells.pA!.state).toBe('PENDING');
  });

  it('erros anteriores ao congelamento continuam contando quando o acerto e revelado', () => {
    const frozen = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 100, 'WRONG_ANSWER'), sub('t1', 'pA', 250, 'ACCEPTED')],
      freezeOptions,
    );
    expect(frozen.rows.find((r) => r.team.id === 't1')!.cells.pA!.pending).toBe(1);

    const revealed = computeScoreboard(
      teams,
      problems,
      [sub('t1', 'pA', 100, 'WRONG_ANSWER'), sub('t1', 'pA', 250, 'ACCEPTED')],
      options({ durationSeconds: 300 * 60 }),
    );
    expect(revealed.rows.find((r) => r.team.id === 't1')!.penalty).toBe(270);
  });
});

describe('primeiro a resolver', () => {
  it('marca apenas o time que acertou primeiro', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        sub('t2', 'pA', 12, 'ACCEPTED'),
        sub('t1', 'pA', 30, 'ACCEPTED'),
        sub('t3', 'pA', 40, 'ACCEPTED'),
      ],
      options(),
    );
    expect(result.firstToSolve.pA).toBe('t2');
    expect(result.rows.find((r) => r.team.id === 't2')!.cells.pA!.state).toBe('SOLVED_FIRST');
    expect(result.rows.find((r) => r.team.id === 't1')!.cells.pA!.state).toBe('SOLVED');
  });

  it('time fora de competicao nao rouba o primeiro a resolver', () => {
    const withGuest: ScoreboardTeamInput[] = [
      { id: 't1', name: 'Alpha' },
      { id: 'g1', name: 'Convidado', unofficial: true },
    ];
    const result = computeScoreboard(
      withGuest,
      problems,
      [sub('g1', 'pA', 1, 'ACCEPTED'), sub('t1', 'pA', 30, 'ACCEPTED')],
      options(),
    );
    expect(result.firstToSolve.pA).toBe('t1');
  });

  it('problema sem acerto fica sem primeiro a resolver', () => {
    const result = computeScoreboard(teams, problems, [], options());
    expect(result.firstToSolve.pA).toBeNull();
    expect(result.problemStats.pA!.solved).toBe(0);
  });
});

describe('robustez', () => {
  it('ignora submissoes fora da janela da competicao', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        {
          id: 'x1',
          teamId: 't1',
          problemId: 'pA',
          contestSeconds: -30,
          sequence: 1,
          verdict: 'ACCEPTED',
        },
        {
          id: 'x2',
          teamId: 't1',
          problemId: 'pB',
          contestSeconds: 999999,
          sequence: 2,
          verdict: 'ACCEPTED',
        },
      ],
      options(),
    );
    expect(result.rows.find((r) => r.team.id === 't1')!.solved).toBe(0);
  });

  it('ignora submissoes de times ou problemas inexistentes', () => {
    const result = computeScoreboard(
      teams,
      problems,
      [
        sub('fantasma', 'pA', 10, 'ACCEPTED'),
        sub('t1', 'problema-removido', 10, 'ACCEPTED'),
      ],
      options(),
    );
    expect(result.rows.every((r) => r.solved === 0)).toBe(true);
  });

  it('e deterministico independentemente da ordem de entrada', () => {
    const submissions = [
      sub('t1', 'pA', 10, 'WRONG_ANSWER'),
      sub('t1', 'pA', 20, 'ACCEPTED'),
      sub('t2', 'pB', 15, 'ACCEPTED'),
      sub('t3', 'pA', 5, 'ACCEPTED'),
    ];
    const forward = computeScoreboard(teams, problems, submissions, options());
    const backward = computeScoreboard(teams, problems, [...submissions].reverse(), options());
    expect(backward.rows.map((r) => [r.team.id, r.solved, r.penalty])).toEqual(
      forward.rows.map((r) => [r.team.id, r.solved, r.penalty]),
    );
  });

  it('no mesmo segundo, a ordem de chegada decide o que conta como tentativa', () => {
    // Cenario real: o time percebe o erro e reenvia no mesmo segundo.
    const erroPrimeiro: ScoreboardSubmission = {
      id: 'zzz',
      teamId: 't1',
      problemId: 'pA',
      contestSeconds: 600,
      sequence: 10,
      verdict: 'WRONG_ANSWER',
    };
    const acertoDepois: ScoreboardSubmission = {
      id: 'aaa',
      teamId: 't1',
      problemId: 'pA',
      contestSeconds: 600,
      sequence: 11,
      verdict: 'ACCEPTED',
    };

    // O identificador do acerto vem antes alfabeticamente; o que decide e a
    // sequencia, entao o erro anterior precisa continuar contando.
    const result = computeScoreboard(teams, problems, [acertoDepois, erroPrimeiro], options());
    expect(result.rows.find((r) => r.team.id === 't1')!.penalty).toBe(30);
  });

  it('acerto antes do erro no mesmo segundo nao cobra penalidade', () => {
    const acertoPrimeiro: ScoreboardSubmission = {
      id: 'zzz',
      teamId: 't1',
      problemId: 'pA',
      contestSeconds: 600,
      sequence: 10,
      verdict: 'ACCEPTED',
    };
    const erroDepois: ScoreboardSubmission = {
      id: 'aaa',
      teamId: 't1',
      problemId: 'pA',
      contestSeconds: 600,
      sequence: 11,
      verdict: 'WRONG_ANSWER',
    };

    const result = computeScoreboard(teams, problems, [erroDepois, acertoPrimeiro], options());
    expect(result.rows.find((r) => r.team.id === 't1')!.penalty).toBe(10);
  });

  it('placar vazio nao quebra', () => {
    const result = computeScoreboard([], [], [], options());
    expect(result.rows).toEqual([]);
  });
});
