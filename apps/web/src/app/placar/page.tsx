'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { ScoreboardResult } from '@bocadelobo/shared';
import { api } from '@/lib/api';
import { clock } from '@/lib/format';
import { usePolling } from '@/lib/realtime';
import { homeForRole, useSession } from '@/lib/session';
import { Scoreboard, ScoreboardLegend } from '@/components/Scoreboard';
import { TemaToggle } from '@/components/TemaToggle';
import { ErrorBox, LiveDot, Wordmark } from '@/components/ui';

interface ScoreboardResponse {
  contest: {
    id: string;
    name: string;
    startsAt: string;
    durationSeconds: number;
    penaltyMinutesPerWrongAnswer: number;
  };
  status: {
    phase: 'BEFORE' | 'RUNNING' | 'FROZEN' | 'PAUSED' | 'ENDED';
    elapsedSeconds: number;
    remainingSeconds: number;
    scoreboardFrozen: boolean;
  };
  frozen: boolean;
  scoreboard: ScoreboardResult;
}

/**
 * Placar publico.
 *
 * Pensado para dois usos ao mesmo tempo: a aba que o time deixa aberta e o
 * telao do auditorio. O modo apresentacao esconde a navegacao, aumenta a fonte
 * e rola sozinho quando ha mais times do que cabe na tela.
 */
export default function PlacarPage() {
  const { user } = useSession();
  const [showAll, setShowAll] = useState(false);
  const [presentation, setPresentation] = useState(false);

  const privileged = user && ['ADMIN', 'JUDGE', 'SITE'].includes(user.role);

  const fetcher = useCallback(
    () => api.get<ScoreboardResponse>(`/scoreboard${showAll && privileged ? '?full=true' : ''}`),
    [showAll, privileged],
  );

  const { data, error, live } = usePolling(fetcher, {
    shouldRefetch: (event) =>
      event.type === 'SCOREBOARD_UPDATED' ||
      event.type === 'SUBMISSION_UPDATED' ||
      event.type === 'CONTEST_UPDATED',
    deps: [showAll],
  });

  useAutoScroll(presentation);

  useEffect(() => {
    // Tecla P alterna o modo apresentacao, para quem opera o telao.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'p' || event.key === 'P') setPresentation((value) => !value);
      if (event.key === 'Escape') setPresentation(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (error) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <ErrorBox message={error} />
        <p className="mt-4 text-center text-sm text-base-400">
          <Link href="/login" className="underline">
            Entrar no sistema
          </Link>
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center text-base-400">
        Carregando placar...
      </div>
    );
  }

  const acabou = data.status.phase === 'ENDED';
  const pausada = data.status.phase === 'PAUSED';
  const retaFinal = !acabou && data.status.remainingSeconds <= 900;

  let corDaFita = 'bg-base-600';
  if (retaFinal) corDaFita = 'bg-fail';
  else if (data.frozen) corDaFita = 'bg-accent';

  let rotuloDoTempo = 'Restam';
  if (pausada) rotuloDoTempo = 'Pausada';
  else if (acabou) rotuloDoTempo = 'Duração';

  const segundosNoRelogio = acabou ? data.contest.durationSeconds : data.status.remainingSeconds;
  const alerta = pausada || retaFinal;

  return (
    <div className={presentation ? 'text-[1.15rem]' : ''}>
      {/* Fita de tempo decorrido: da para saber em que ponto da prova a
          competicao esta com o canto do olho, sem ler numero nenhum. */}
      <div className="fixed inset-x-0 top-0 z-50 h-[3px] bg-base-800">
        <div
          className={`h-full transition-[width] duration-1000 ease-linear ${corDaFita}`}
          style={{
            width: `${Math.max(0, Math.min(100, (data.status.elapsedSeconds / data.contest.durationSeconds) * 100))}%`,
          }}
        />
      </div>

      <header className="sticky top-0 z-30 border-b border-base-800 bg-base-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-x-8 gap-y-3 px-5 py-3.5">
          {/* Aponta direto para o destino em vez de passar pela raiz: o desvio
              piscava um "Carregando..." no meio do caminho. */}
          {!presentation && (
            <Link href={user ? homeForRole(user.role) : '/login'} className="shrink-0">
              <Wordmark compact />
            </Link>
          )}

          <div className={presentation ? '' : 'border-l border-base-800 pl-8'}>
            <h1
              className={`font-display font-bold uppercase leading-none tracking-title ${
                presentation ? 'text-4xl' : 'text-2xl'
              }`}
            >
              {data.contest.name}
            </h1>
            <div className="mt-1.5 flex items-center gap-4">
              <span className="eyebrow">{phaseLabel(data.status.phase)}</span>
              <LiveDot live={live} />
              {pausada && <span className="chip bg-fail/20 text-fail">Pausada</span>}
              {data.frozen && !pausada && (
                <span className="chip bg-accent/15 text-accent">Congelado</span>
              )}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-6">
            <div className="text-right leading-none">
              <div className="eyebrow mb-1.5">{rotuloDoTempo}</div>
              <div
                className={`font-display font-bold leading-none tabular ${
                  presentation ? 'text-[3.25rem]' : 'text-[2rem]'
                } ${alerta ? 'text-fail' : ''}`}
              >
                {clock(segundosNoRelogio)}
              </div>
            </div>

            {!presentation && privileged && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-base-400">
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(event) => setShowAll(event.target.checked)}
                  className="accent-accent"
                />
                Sem congelamento
              </label>
            )}

            <TemaToggle />

            {!presentation && (
              <button
                type="button"
                onClick={() => setPresentation(true)}
                className="btn-ghost"
                title="Modo telão (tecla P)"
              >
                Telão
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1800px] px-4 py-5">
        {showAll && privileged && (
          <div className="mb-5 border-l-2 border-wait bg-wait/10 px-4 py-2.5 text-sm text-wait">
            Você está vendo o placar real, sem congelamento.{' '}
            <strong className="font-semibold">Não projete esta tela.</strong>
          </div>
        )}

        <Scoreboard data={data.scoreboard} highlightTeamId={user?.id ?? null} />

        <div className="mt-7 flex flex-wrap items-center justify-between gap-5 border-t border-base-800 pt-4">
          <ScoreboardLegend />
          <p className="text-xs text-base-400">
            Penalidade: {data.contest.penaltyMinutesPerWrongAnswer} min por tentativa incorreta
            anterior ao acerto
          </p>
        </div>

        {presentation && (
          <p className="eyebrow mt-10 text-center">Pressione ESC para sair do modo telão</p>
        )}
      </main>
    </div>
  );
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'BEFORE':
      return 'Ainda não começou';
    case 'RUNNING':
      return 'Em andamento';
    case 'FROZEN':
      return 'Em andamento (placar congelado)';
    case 'PAUSED':
      return 'Pausada pela organização';
    default:
      return 'Encerrada';
  }
}

/**
 * Rolagem automatica no modo telao: com 60 times nenhuma tela mostra todos, e
 * alguem teria que ficar rolando a pagina durante a premiacao.
 */
function useAutoScroll(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let direction = 1;
    const timer = setInterval(() => {
      const max = document.body.scrollHeight - window.innerHeight;
      if (max <= 0) return;
      if (window.scrollY >= max - 2) direction = -1;
      if (window.scrollY <= 2) direction = 1;
      window.scrollBy({ top: direction * 1, behavior: 'instant' as ScrollBehavior });
    }, 40);

    return () => clearInterval(timer);
  }, [active]);
}
