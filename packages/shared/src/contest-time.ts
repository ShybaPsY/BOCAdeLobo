/**
 * Tempo de competicao.
 *
 * Toda a regra do ICPC e expressa em "segundos desde o inicio da competicao".
 * Guardamos o instante absoluto de cada submissao no banco, mas a pontuacao
 * sempre trabalha com o tempo relativo, para que mudar o horario de inicio
 * (algo que acontece de verdade no dia da prova) recalcule tudo de forma
 * consistente.
 */

export interface ContestWindow {
  /** Inicio oficial da competicao. */
  startsAt: Date;
  /** Duracao total em segundos (tipicamente 5h = 18000s). */
  durationSeconds: number;
  /**
   * Quantos segundos antes do fim o placar publico congela.
   * 0 (ou null) desliga o congelamento.
   */
  freezeDurationSeconds: number;
  /**
   * Quantos segundos antes do fim os times deixam de ver os proprios
   * vereditos ("blind"). 0 desliga. No formato ICPC classico isso fica
   * desligado; alguns seletivos usam.
   */
  blindDurationSeconds: number;
  /**
   * Instante em que a prova foi pausada; null enquanto ela corre. Pausada, o
   * cronometro para para todos e nenhuma submissao e aceita.
   */
  pausedAt: Date | null;
  /** Segundos ja acumulados em pausas encerradas. */
  pausedSeconds: number;
  /**
   * Encerramento antecipado. A prova acaba neste instante mesmo que ainda
   * houvesse tempo, sem mexer na duracao -- que continua sendo o que o placar
   * usa para saber quais submissoes valem.
   */
  finishedAt: Date | null;
}

export type ContestPhase = 'BEFORE' | 'RUNNING' | 'FROZEN' | 'PAUSED' | 'ENDED';

/**
 * Tempo de prova decorrido num instante. Pausada, o relogio congela no instante
 * da pausa; o tempo ja acumulado em pausas anteriores e sempre descontado.
 */
export function contestSecondsAt(window: ContestWindow, at: Date): number {
  let referencia = at;
  if (window.pausedAt !== null && window.pausedAt.getTime() < at.getTime()) {
    referencia = window.pausedAt;
  }
  const decorrido = Math.floor((referencia.getTime() - window.startsAt.getTime()) / 1000);
  return decorrido - window.pausedSeconds;
}

/**
 * Instante em que a prova termina no relogio de parede.
 * Cada segundo de pausa empurra o fim para frente.
 */
export function contestEndsAt(window: ContestWindow, at: Date = new Date()): Date {
  let pausaCorrente = 0;
  if (window.pausedAt !== null) {
    pausaCorrente = Math.max(0, Math.floor((at.getTime() - window.pausedAt.getTime()) / 1000));
  }
  return new Date(
    window.startsAt.getTime() +
      (window.durationSeconds + window.pausedSeconds + pausaCorrente) * 1000,
  );
}

/** Momento (em segundos de competicao) em que o placar publico congela. */
export function freezeAtSeconds(window: ContestWindow): number | null {
  if (window.freezeDurationSeconds <= 0) return null;
  return Math.max(0, window.durationSeconds - window.freezeDurationSeconds);
}

/** Momento (em segundos de competicao) em que os times ficam "cegos". */
export function blindAtSeconds(window: ContestWindow): number | null {
  if (window.blindDurationSeconds <= 0) return null;
  return Math.max(0, window.durationSeconds - window.blindDurationSeconds);
}

export function contestPhase(window: ContestWindow, at: Date): ContestPhase {
  // Encerramento antecipado vence tudo, inclusive a pausa.
  if (window.finishedAt !== null && at.getTime() >= window.finishedAt.getTime()) return 'ENDED';
  const elapsed = contestSecondsAt(window, at);
  if (elapsed < 0) return 'BEFORE';
  if (elapsed >= window.durationSeconds) return 'ENDED';
  // Pausa vem antes do congelamento: e o estado que muda o que da para fazer.
  if (window.pausedAt !== null) return 'PAUSED';
  const freeze = freezeAtSeconds(window);
  if (freeze !== null && elapsed >= freeze) return 'FROZEN';
  return 'RUNNING';
}

/** Aceita submissao? Prova pausada nao aceita. */
export function isContestRunning(window: ContestWindow, at: Date): boolean {
  if (window.finishedAt !== null && at.getTime() >= window.finishedAt.getTime()) return false;
  if (window.pausedAt !== null) return false;
  const elapsed = contestSecondsAt(window, at);
  return elapsed >= 0 && elapsed < window.durationSeconds;
}

/** O placar continua congelado durante a pausa, se ja estava. */
export function isScoreboardFrozen(window: ContestWindow, at: Date): boolean {
  const freeze = freezeAtSeconds(window);
  if (freeze === null) return false;
  const elapsed = contestSecondsAt(window, at);
  return elapsed >= freeze && elapsed < window.durationSeconds;
}

/**
 * Formata o tempo de competicao como HH:MM:SS. Usado no cronometro e nas
 * telas de submissao. Nunca devolve valor negativo (antes do inicio, 00:00:00).
 */
export function formatContestClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, '0')).join(':');
}

/** Minuto de competicao usado na penalidade ICPC (truncado, nao arredondado). */
export function contestMinute(seconds: number): number {
  return Math.floor(Math.max(0, seconds) / 60);
}
