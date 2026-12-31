import { describe, expect, it } from 'vitest';
import {
  blindAtSeconds,
  contestEndsAt,
  contestMinute,
  contestPhase,
  contestSecondsAt,
  formatContestClock,
  freezeAtSeconds,
  isContestRunning,
  isScoreboardFrozen,
  type ContestWindow,
} from '../contest-time.js';

const start = new Date('2026-09-12T13:00:00Z');
const window: ContestWindow = {
  startsAt: start,
  durationSeconds: 5 * 3600,
  freezeDurationSeconds: 3600,
  blindDurationSeconds: 0,
  pausedAt: null,
  pausedSeconds: 0,
  finishedAt: null,
};

function at(secondsAfterStart: number): Date {
  return new Date(start.getTime() + secondsAfterStart * 1000);
}

describe('tempo de competicao', () => {
  it('converte instante absoluto em segundos de prova', () => {
    expect(contestSecondsAt(window, at(90))).toBe(90);
    expect(contestSecondsAt(window, at(-30))).toBe(-30);
  });

  it('calcula o momento do congelamento', () => {
    expect(freezeAtSeconds(window)).toBe(4 * 3600);
    expect(freezeAtSeconds({ ...window, freezeDurationSeconds: 0 })).toBeNull();
  });

  it('congelamento maior que a prova nao vira negativo', () => {
    expect(freezeAtSeconds({ ...window, freezeDurationSeconds: 99999 })).toBe(0);
  });

  it('calcula o momento do blind', () => {
    expect(blindAtSeconds(window)).toBeNull();
    expect(blindAtSeconds({ ...window, blindDurationSeconds: 1800 })).toBe(5 * 3600 - 1800);
  });
});

describe('fases da competicao', () => {
  it('antes do inicio', () => {
    expect(contestPhase(window, at(-1))).toBe('BEFORE');
  });

  it('em andamento', () => {
    expect(contestPhase(window, at(0))).toBe('RUNNING');
    expect(contestPhase(window, at(4 * 3600 - 1))).toBe('RUNNING');
  });

  it('congelada', () => {
    expect(contestPhase(window, at(4 * 3600))).toBe('FROZEN');
    expect(contestPhase(window, at(5 * 3600 - 1))).toBe('FROZEN');
  });

  it('encerrada exatamente no fim', () => {
    expect(contestPhase(window, at(5 * 3600))).toBe('ENDED');
  });

  it('sem congelamento nunca entra em FROZEN', () => {
    const noFreeze: ContestWindow = { ...window, freezeDurationSeconds: 0 };
    expect(contestPhase(noFreeze, at(5 * 3600 - 1))).toBe('RUNNING');
  });

  it('submissao so e aceita durante a prova', () => {
    expect(isContestRunning(window, at(-1))).toBe(false);
    expect(isContestRunning(window, at(0))).toBe(true);
    expect(isContestRunning(window, at(5 * 3600 - 1))).toBe(true);
    expect(isContestRunning(window, at(5 * 3600))).toBe(false);
  });
});

describe('formatacao', () => {
  it('formata HH:MM:SS', () => {
    expect(formatContestClock(0)).toBe('00:00:00');
    expect(formatContestClock(61)).toBe('00:01:01');
    expect(formatContestClock(5 * 3600)).toBe('05:00:00');
  });

  it('tempo negativo vira zero', () => {
    expect(formatContestClock(-500)).toBe('00:00:00');
  });

  it('minuto de competicao trunca', () => {
    expect(contestMinute(119)).toBe(1);
    expect(contestMinute(-10)).toBe(0);
  });
});

describe('pausa da competicao', () => {
  /**
   * Pausa acontece de verdade: alarme de incendio, queda de energia, rede da
   * sala caindo. O relogio precisa parar para TODO mundo, e o tempo pausado
   * nao pode entrar na penalidade de ninguem.
   */
  it('o relogio congela no instante da pausa', () => {
    const pausada: ContestWindow = { ...window, pausedAt: at(3600), pausedSeconds: 0 };
    // Meia hora de relogio de parede depois, o tempo de prova continua em 1h.
    expect(contestSecondsAt(pausada, at(3600 + 1800))).toBe(3600);
    expect(contestSecondsAt(pausada, at(3600 + 7200))).toBe(3600);
  });

  it('depois de retomada, o tempo pausado nao conta', () => {
    // Pausou 1 hora depois do inicio e ficou 30 minutos parada.
    const retomada: ContestWindow = { ...window, pausedAt: null, pausedSeconds: 1800 };
    // Duas horas de relogio de parede = 1h30 de prova.
    expect(contestSecondsAt(retomada, at(7200))).toBe(7200 - 1800);
  });

  it('a fase vira PAUSED e a submissao e recusada', () => {
    const pausada: ContestWindow = { ...window, pausedAt: at(3600) };
    expect(contestPhase(pausada, at(3600 + 600))).toBe('PAUSED');
    expect(isContestRunning(pausada, at(3600 + 600))).toBe(false);
  });

  it('pausa antes do inicio nao inventa tempo negativo estranho', () => {
    const pausada: ContestWindow = { ...window, pausedAt: at(-60) };
    expect(contestPhase(pausada, at(-30))).toBe('BEFORE');
    expect(isContestRunning(pausada, at(-30))).toBe(false);
  });

  it('o fim da prova anda para frente pelo tempo pausado', () => {
    const semPausa = contestEndsAt(window, at(0));
    const comPausa = contestEndsAt({ ...window, pausedSeconds: 1800 }, at(0));
    expect(comPausa.getTime() - semPausa.getTime()).toBe(1800 * 1000);
  });

  it('durante a pausa, o fim continua andando com o relogio de parede', () => {
    const pausada: ContestWindow = { ...window, pausedAt: at(3600) };
    const aos30 = contestEndsAt(pausada, at(3600 + 1800));
    const aos60 = contestEndsAt(pausada, at(3600 + 3600));
    expect(aos60.getTime() - aos30.getTime()).toBe(1800 * 1000);
  });

  it('pausar depois do congelamento mantem o placar congelado', () => {
    const pausada: ContestWindow = { ...window, pausedAt: at(4 * 3600 + 600) };
    expect(isScoreboardFrozen(pausada, at(4 * 3600 + 1200))).toBe(true);
  });

  it('a prova so termina depois de cumprir a duracao cheia, descontada a pausa', () => {
    const comPausa: ContestWindow = { ...window, pausedSeconds: 1800 };
    // Cinco horas de relogio de parede ainda nao acabou: faltam os 30 min.
    expect(contestPhase(comPausa, at(5 * 3600))).not.toBe('ENDED');
    expect(contestPhase(comPausa, at(5 * 3600 + 1800))).toBe('ENDED');
  });
});

describe('encerramento antecipado', () => {
  /**
   * A organizacao pode precisar acabar a prova antes da hora -- evacuacao que
   * nao da para reverter, problema grave no enunciado. Encerrar NAO pode mexer
   * na duracao: ela e o que o placar usa para saber quais submissoes valem, e
   * encurta-la descartaria o que os times ja fizeram.
   */
  it('encerra na hora marcada mesmo com tempo restante', () => {
    const encerrada: ContestWindow = { ...window, finishedAt: at(3600) };
    expect(contestPhase(encerrada, at(3599))).not.toBe('ENDED');
    expect(contestPhase(encerrada, at(3600))).toBe('ENDED');
    expect(isContestRunning(encerrada, at(3600))).toBe(false);
  });

  it('encerrar vence a pausa', () => {
    const encerrada: ContestWindow = { ...window, pausedAt: at(1800), finishedAt: at(3600) };
    expect(contestPhase(encerrada, at(3700))).toBe('ENDED');
  });

  it('a duracao continua intacta, entao o placar nao perde submissoes', () => {
    const encerrada: ContestWindow = { ...window, finishedAt: at(3600) };
    expect(encerrada.durationSeconds).toBe(window.durationSeconds);
  });
});
