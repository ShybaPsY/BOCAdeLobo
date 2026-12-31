'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ScoreboardCell, ScoreboardResult } from '@bocadelobo/shared';
import { Balloon } from './ui';

/**
 * Placar, desenhado para ser lido a dez metros num auditorio.
 *
 * A reordenacao usa FLIP: guarda a posicao de cada linha, troca, aplica o
 * deslocamento inverso e deixa o navegador animar. Sem isso um time que sobe
 * cinco posicoes na premiacao so pisca noutro lugar.
 */
/** Ouro para o podio; cinza para quem esta fora de competicao (sem posicao). */
function corDaPosicao(rank: number | null, podio: boolean): string {
  if (podio) return 'text-first';
  if (rank === null) return 'text-base-700';
  return 'text-base-200';
}

export function Scoreboard({
  data,
  highlightTeamId,
  compact = false,
}: {
  data: ScoreboardResult;
  highlightTeamId?: string | null;
  compact?: boolean;
}) {
  const corpo = useRef<HTMLTableSectionElement>(null);
  const posicoes = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const container = corpo.current;
    if (!container) return;

    const linhas = Array.from(container.querySelectorAll<HTMLElement>('[data-team]'));
    const proximas = new Map<string, number>();

    for (const linha of linhas) {
      const teamId = linha.dataset.team!;
      const topo = linha.offsetTop;
      proximas.set(teamId, topo);

      const anterior = posicoes.current.get(teamId);
      if (anterior === undefined || anterior === topo) continue;

      linha.animate(
        [{ transform: `translateY(${anterior - topo}px)` }, { transform: 'translateY(0)' }],
        { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }

    posicoes.current = proximas;
  }, [data]);

  const problemas = data.problems;
  const alturaLinha = compact ? 'h-11' : 'h-14';

  return (
    <div className="overflow-x-auto">
      {/*
        table-fixed com colgroup: as larguras precisam ser deterministicas
        porque as duas primeiras colunas sao fixas na rolagem horizontal
        (`sticky`), e o deslocamento da coluna do time (48px) tem que casar
        exatamente com a largura da coluna de colocacao. Deixando o navegador
        decidir, a coluna encolhe conforme o conteudo e o bloco fixo passa a
        cobrir a coluna vizinha.
      */}
      <table className="w-full table-fixed border-separate border-spacing-0">
        <colgroup>
          <col className="w-12" />
          <col className="w-[22rem]" />
          {problemas.map((problema) => (
            <col key={problema.id} className="w-[3.75rem]" />
          ))}
          <col className="w-20" />
          <col className="w-20" />
          {/* A sobra de largura fica no fim, entao as colunas de problema
              ficam coladas no nome do time mesmo com poucas questoes. */}
          <col />
        </colgroup>
        <thead>
          <tr>
            <th className="sticky left-0 z-20 bg-base-950 pb-2 pl-1 text-left align-bottom">
              <span className="eyebrow">#</span>
            </th>
            <th className="sticky left-12 z-20 bg-base-950 pb-2 pl-3 pr-4 text-left align-bottom">
              <span className="eyebrow">Time</span>
            </th>

            {problemas.map((problema) => {
              const stats = data.problemStats[problema.id];
              return (
                <th key={problema.id} className="px-0.5 pb-2 align-bottom">
                  <div className="flex flex-col items-center gap-1">
                    <Balloon
                      colorHex={problema.colorHex ?? '#8a8178'}
                      letter={problema.letter}
                      size={compact ? 'sm' : 'md'}
                      title={`${problema.letter} - ${problema.name} (${problema.colorName ?? 'sem cor'})`}
                    />
                    {/* Quantos resolveram: leitura instantanea de dificuldade. */}
                    <span className="font-mono text-[0.62rem] leading-none text-base-600">
                      {stats?.solved ?? 0}
                    </span>
                  </div>
                </th>
              );
            })}

            <th className="px-2 pb-2 text-center align-bottom">
              <span className="eyebrow">Resolv.</span>
            </th>
            <th className="px-2 pb-2 text-center align-bottom">
              <span className="eyebrow">Penal.</span>
            </th>
            <th aria-hidden="true" />
          </tr>
        </thead>

        <tbody ref={corpo}>
          {data.rows.map((linha, indice) => {
            const meu = highlightTeamId === linha.team.id;
            const podio = linha.rank !== null && linha.rank <= 3;
            // Regua mais forte a cada cinco linhas: ajuda o olho a nao se
            // perder numa tabela de sessenta times.
            const divisor = (indice + 1) % 5 === 0 ? 'border-base-700' : 'border-base-800/70';

            return (
              <tr
                key={linha.team.id}
                data-team={linha.team.id}
                className={meu ? 'bg-accent/[0.07]' : 'hover:bg-base-900/60'}
              >
                <td
                  className={`sticky left-0 z-10 border-b ${divisor} ${alturaLinha} pl-1 ${
                    meu ? 'bg-accent/[0.07]' : 'bg-base-950'
                  }`}
                >
                  <span
                    className={`font-display text-2xl font-bold leading-none tabular ${corDaPosicao(
                      linha.rank,
                      podio,
                    )}`}
                  >
                    {linha.rank ?? '–'}
                  </span>
                </td>

                <td
                  className={`sticky left-12 z-10 border-b ${divisor} pl-3 pr-4 ${
                    meu ? 'bg-accent/[0.07]' : 'bg-base-950'
                  }`}
                >
                  <div className="flex items-baseline gap-2">
                    <span
                      className="truncate font-display text-[1.05rem] font-semibold uppercase leading-tight tracking-title"
                      title={linha.team.name}
                    >
                      {linha.team.name}
                    </span>
                    {linha.team.unofficial && (
                      <span className="shrink-0 font-display text-[0.62rem] uppercase tracking-caps text-base-600">
                        convidado
                      </span>
                    )}
                  </div>
                  {!compact && (linha.team.institution || linha.team.siteName) && (
                    <div className="truncate text-[0.72rem] leading-tight text-base-400">
                      {[linha.team.institution, linha.team.siteName].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </td>

                {problemas.map((problema) => (
                  <td key={problema.id} className={`border-b ${divisor} px-0.5`}>
                    <Celula celula={linha.cells[problema.id]} compact={compact} />
                  </td>
                ))}

                <td className={`border-b ${divisor} px-2 text-center`}>
                  <span className="font-display text-2xl font-bold leading-none tabular">
                    {linha.solved}
                  </span>
                </td>
                <td className={`border-b ${divisor} px-2 text-center`}>
                  <span className="font-mono text-sm tabular text-base-400">{linha.penalty}</span>
                </td>
                <td className={`border-b ${divisor}`} aria-hidden="true" />
              </tr>
            );
          })}
        </tbody>
      </table>

      {data.rows.length === 0 && (
        <p className="py-16 text-center text-sm text-base-400">
          Nenhum time inscrito nesta competição ainda.
        </p>
      )}
    </div>
  );
}

/**
 * Uma celula do placar.
 *
 * As convencoes seguem o que a Maratona ja usa, mas em bloco solido com regua
 * de cor a esquerda em vez de pilula: ouro = primeiro a resolver, verde =
 * resolvido (minuto e tentativas), ambar = aguardando resposta, vermelho =
 * tentou e nao resolveu.
 */
function Celula({ celula, compact }: { celula: ScoreboardCell | undefined; compact: boolean }) {
  const altura = compact ? 'h-8' : 'h-10';

  if (!celula || celula.state === 'UNTRIED') {
    return <div className={`${altura} border-l-2 border-base-900 bg-base-900/25`} />;
  }

  if (celula.state === 'SOLVED' || celula.state === 'SOLVED_FIRST') {
    const primeiro = celula.state === 'SOLVED_FIRST';
    return (
      <div
        className={`cell ${altura} ${
          primeiro ? 'border-first bg-first/25' : 'border-ok bg-ok/16'
        }`}
        title={
          primeiro
            ? `Primeiro a resolver, aos ${celula.solvedAtMinute} min`
            : `Resolvido aos ${celula.solvedAtMinute} min`
        }
      >
        <span
          className={`font-display text-[1.05rem] font-bold tabular ${
            primeiro ? 'text-first' : 'text-ok'
          }`}
        >
          {celula.solvedAtMinute}
        </span>
        {celula.attempts > 0 && (
          <span className="mt-0.5 font-mono text-[0.6rem] text-base-400">+{celula.attempts}</span>
        )}
      </div>
    );
  }

  if (celula.state === 'PENDING') {
    return (
      <div
        className={`cell ${altura} border-wait bg-wait/18`}
        title={`${celula.pending} submissão(ões) aguardando resposta`}
      >
        <span className="animate-pulse font-display text-[1.05rem] font-bold text-wait">?</span>
        {celula.attempts > 0 && (
          <span className="mt-0.5 font-mono text-[0.6rem] text-base-400">-{celula.attempts}</span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`cell ${altura} border-fail bg-fail/14`}
      title={`${celula.attempts} tentativa(s) sem acerto`}
    >
      <span className="font-display text-[1.05rem] font-bold tabular text-fail">
        {celula.attempts}
      </span>
      <span className="mt-0.5 font-mono text-[0.6rem] text-base-600">erros</span>
    </div>
  );
}

export function ScoreboardLegend() {
  const itens = [
    { classe: 'border-first bg-first/25', rotulo: 'Primeiro a resolver' },
    { classe: 'border-ok bg-ok/16', rotulo: 'Resolvido: minuto e erros' },
    { classe: 'border-wait bg-wait/18', rotulo: 'Aguardando julgamento' },
    { classe: 'border-fail bg-fail/14', rotulo: 'Tentou, não resolveu' },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      {itens.map((item) => (
        <span key={item.rotulo} className="flex items-center gap-2 text-xs text-base-400">
          <span className={`h-4 w-6 border-l-2 ${item.classe}`} />
          {item.rotulo}
        </span>
      ))}
    </div>
  );
}

/** Confete curto quando o proprio time acerta um problema. */
export function useCelebration(trigger: unknown): void {
  useEffect(() => {
    if (!trigger) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const container = document.createElement('div');
    container.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:9999;overflow:hidden';
    document.body.append(container);

    // Cores dos baloes, nao o arco-iris generico.
    const cores = ['#4aa86c', '#e0b236', '#2a9da8', '#d04e3e', '#c98bd0'];
    for (let i = 0; i < 54; i += 1) {
      const pedaco = document.createElement('span');
      const largura = 5 + Math.random() * 7;
      pedaco.style.cssText = `position:absolute;top:-24px;left:${Math.random() * 100}%;width:${largura}px;height:${
        largura * (0.5 + Math.random())
      }px;background:${cores[i % cores.length]};opacity:0.92`;
      container.append(pedaco);
      pedaco.animate(
        [
          { transform: 'translateY(0) rotate(0deg)', opacity: 1 },
          {
            transform: `translateY(${window.innerHeight + 70}px) rotate(${Math.random() * 900 - 450}deg)`,
            opacity: 0.15,
          },
        ],
        { duration: 2300 + Math.random() * 1400, easing: 'cubic-bezier(0.2,0.6,0.4,1)' },
      );
    }

    const timer = setTimeout(() => container.remove(), 4000);
    return () => {
      clearTimeout(timer);
      container.remove();
    };
  }, [trigger]);
}
