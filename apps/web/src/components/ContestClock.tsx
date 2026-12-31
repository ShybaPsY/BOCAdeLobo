'use client';

import { useEffect, useState } from 'react';
import { clock } from '@/lib/format';
import { useSession } from '@/lib/session';

/**
 * Relogio da competicao.
 *
 * Conta pelo relogio do SERVIDOR: guardamos a diferenca em relacao ao
 * navegador e a aplicamos a cada segundo. A maquina da sala pode estar com a
 * hora errada, e ninguem pode ver um tempo diferente do oficial.
 */
function useContestSeconds(): {
  elapsed: number;
  remaining: number;
  duration: number;
  paused: boolean;
  pausedFor: number;
} | null {
  const { contest, clockSkewMs } = useSession();
  const [, forceRender] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => forceRender((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!contest) return null;

  // Durante a pausa o relogio para: o tempo decorrido fica travado no valor
  // que o servidor informou. Fora dela, contamos a partir dele, descontando
  // o que ja foi pausado antes.
  const serverNow = Date.now() + clockSkewMs;
  const elapsed = contest.status.paused
    ? contest.status.elapsedSeconds
    : Math.floor((serverNow - new Date(contest.startsAt).getTime()) / 1000) -
      contest.status.pausedSeconds;

  // Ha quanto tempo esta parada, contado a partir do instante da pausa.
  const pausedFor = contest.pausedAt
    ? Math.max(0, Math.floor((serverNow - new Date(contest.pausedAt).getTime()) / 1000))
    : 0;

  return {
    elapsed,
    remaining: contest.durationSeconds - elapsed,
    duration: contest.durationSeconds,
    paused: contest.status.paused,
    pausedFor,
  };
}

export function ContestClock() {
  const { contest } = useSession();
  const tempo = useContestSeconds();

  if (!contest || !tempo) {
    return <span className="eyebrow">Sem competição ativa</span>;
  }

  const congelado =
    contest.status.freezeAtSeconds !== null && tempo.elapsed >= contest.status.freezeAtSeconds;
  const antes = tempo.elapsed < 0;
  const acabou = tempo.remaining <= 0;
  // Ultimos 15 minutos: o numero muda de cor. Nao pisca -- numa sala com
  // dezenas de pessoas concentradas, piscar e agressivo.
  const reta = !acabou && !antes && tempo.remaining <= 900;

  // Pausada, o numero grande mostra ha quanto tempo esta parada: e a unica
  // informacao que muda, e e a que a organizacao acompanha para decidir quando
  // retomar.
  let rotulo = 'Restam';
  let segundos = tempo.remaining;
  if (tempo.paused) {
    rotulo = 'Pausada há';
    segundos = tempo.pausedFor;
  } else if (antes) {
    rotulo = 'Começa em';
    segundos = -tempo.elapsed;
  } else if (acabou) {
    rotulo = 'Encerrada';
    segundos = tempo.duration;
  }
  const valor = clock(segundos);

  let corDoNumero = 'text-base-100';
  if (tempo.paused || reta) corDoNumero = 'text-fail';
  else if (acabou) corDoNumero = 'text-base-400';

  return (
    <div className="flex items-center gap-4">
      {tempo.paused && (
        <span className="chip bg-fail/20 text-fail" title="O cronômetro está parado para todos">
          Pausada
        </span>
      )}
      {congelado && !acabou && !tempo.paused && (
        <span className="chip bg-accent/15 text-accent" title="O placar público parou de atualizar">
          Congelado
        </span>
      )}

      <div className="text-right leading-none">
        <div className="eyebrow mb-1">{rotulo}</div>
        <div
          className={`font-display text-[1.75rem] font-bold leading-none tabular ${corDoNumero}`}
        >
          {valor}
        </div>
      </div>
    </div>
  );
}

/**
 * Fita de tempo decorrido no topo da pagina.
 *
 * Vale mais do que parece: da para saber em que ponto da prova voce esta com
 * o canto do olho, sem ler numero nenhum. Fica ambar depois do congelamento e
 * vermelha nos ultimos 15 minutos.
 */
export function TimeBar() {
  const tempo = useContestSeconds();
  const { contest } = useSession();
  if (!contest || !tempo || tempo.elapsed < 0) return null;

  const progresso = Math.max(0, Math.min(1, tempo.elapsed / tempo.duration));
  const congelado =
    contest.status.freezeAtSeconds !== null && tempo.elapsed >= contest.status.freezeAtSeconds;
  const reta = tempo.remaining > 0 && tempo.remaining <= 900;

  let cor = 'bg-base-600';
  if (tempo.paused || reta) cor = 'bg-fail';
  else if (congelado) cor = 'bg-accent';

  const freezeAt = contest.status.freezeAtSeconds;
  const marcaFreeze = freezeAt === null ? null : freezeAt / tempo.duration;

  return (
    <div className="timebar" aria-hidden="true">
      <div
        className={`h-full ${cor} transition-[width] duration-1000 ease-linear`}
        style={{ width: `${progresso * 100}%` }}
      />
      {marcaFreeze !== null && (
        // Marca de onde o placar congela: da para ver quanto falta.
        <div
          className="absolute top-0 h-full w-px bg-base-400"
          style={{ left: `${marcaFreeze * 100}%` }}
        />
      )}
    </div>
  );
}
