'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { relativeTime } from '@/lib/format';
import { useNotificacoes, type CategoriaDeNotificacao } from '@/lib/notificacoes';

/**
 * Sino com o historico de notificacoes.
 *
 * Fica no cabecalho de todas as telas porque a informacao que chega nao
 * pertence a uma tela so: o balao aparece para quem esta no placar, a duvida
 * aparece para quem esta no julgamento.
 */

const ICONE: Record<CategoriaDeNotificacao, string> = {
  balao: '●',
  duvida: '?',
  veredito: '✓',
  aviso: '!',
  competicao: '⏸',
  impressao: '⎙',
};

const COR: Record<CategoriaDeNotificacao, string> = {
  balao: 'text-first',
  duvida: 'text-accent',
  veredito: 'text-ok',
  aviso: 'text-wait',
  competicao: 'text-fail',
  impressao: 'text-base-400',
};

export function SinoDeNotificacoes() {
  const central = useNotificacoes();
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);

  // Fecha ao clicar fora e no Esc: um painel que fica preso na frente do
  // cronometro atrapalha justamente quem esta com pressa.
  useEffect(() => {
    if (!aberto) return;
    const foraDaCaixa = (evento: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(evento.target as Node)) setAberto(false);
    };
    const tecla = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') setAberto(false);
    };
    document.addEventListener('mousedown', foraDaCaixa);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', foraDaCaixa);
      document.removeEventListener('keydown', tecla);
    };
  }, [aberto]);

  return (
    <div className="relative" ref={caixa}>
      <button
        type="button"
        onClick={() => {
          setAberto((valor) => !valor);
          if (!aberto) central.marcarTodasComoLidas();
        }}
        className="relative flex h-8 w-8 items-center justify-center text-base-400 transition-colors hover:text-base-100"
        aria-label={`Notificações${central.naoLidas > 0 ? ` (${central.naoLidas} não lidas)` : ''}`}
        title="Notificações"
      >
        <Sino tocando={central.naoLidas > 0} />
        {central.naoLidas > 0 && (
          <span className="tabular absolute -right-1 -top-0.5 min-w-[1.05rem] rounded-sm bg-fail px-1 text-center font-display text-[0.62rem] font-bold leading-[1.05rem] text-white">
            {central.naoLidas > 99 ? '99+' : central.naoLidas}
          </span>
        )}
      </button>

      {aberto && <Painel onFechar={() => setAberto(false)} />}
    </div>
  );
}

function Painel({ onFechar }: { onFechar: () => void }) {
  const central = useNotificacoes();

  return (
    <div className="absolute right-0 top-10 z-50 w-[min(24rem,calc(100vw-2rem))] border border-base-700 bg-base-900 shadow-lg shadow-black/40">
      <header className="flex items-center gap-2 border-b border-base-800 px-3 py-2">
        <span className="eyebrow">Notificações</span>
        <div className="ml-auto flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-base-400">
            <input
              type="checkbox"
              className="accent-accent"
              checked={central.som}
              onChange={(evento) => central.definirSom(evento.target.checked)}
            />
            som
          </label>
          {central.itens.length > 0 && (
            <button
              type="button"
              onClick={central.limpar}
              className="text-[11px] text-base-400 underline-offset-2 hover:text-base-100 hover:underline"
            >
              limpar
            </button>
          )}
        </div>
      </header>

      {central.permissao === 'default' && (
        <button
          type="button"
          onClick={() => void central.pedirPermissao()}
          className="block w-full border-b border-base-800 bg-accent/10 px-3 py-2.5 text-left text-xs text-accent transition-colors hover:bg-accent/15"
        >
          <strong className="font-semibold">Ligar avisos do sistema</strong>
          <span className="mt-0.5 block text-base-400">
            Assim você é avisado com esta aba em segundo plano ou atrás de outra janela.
          </span>
        </button>
      )}
      {central.permissao === 'denied' && (
        <p className="border-b border-base-800 px-3 py-2 text-[11px] text-base-400">
          Os avisos do sistema estão bloqueados para este site. Libere nas permissões do navegador
          se quiser ser avisado com a aba em segundo plano — o som e o número na aba continuam
          funcionando.
        </p>
      )}

      <div className="max-h-[26rem] overflow-y-auto">
        {central.itens.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-base-400">
            Nada ainda. O que acontecer na prova aparece aqui, do mais recente para o mais antigo.
          </p>
        ) : (
          <ul className="divide-y divide-base-800">
            {central.itens.map((item) => {
              const conteudo = (
                <>
                  <span className={`mt-0.5 shrink-0 font-display text-sm ${COR[item.categoria]}`}>
                    {ICONE[item.categoria]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-base-100">{item.titulo}</span>
                    <span className="block text-xs text-base-400">{item.corpo}</span>
                    <span className="mt-0.5 block text-[10px] uppercase tracking-caps text-base-600">
                      {relativeTime(item.em)}
                    </span>
                  </span>
                  {!item.lida && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 bg-accent" />}
                </>
              );

              const classe = `flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-base-850 ${
                item.lida ? '' : 'bg-accent/[0.06]'
              }`;

              return (
                <li key={item.id}>
                  {item.href ? (
                    <Link
                      href={item.href}
                      className={classe}
                      onClick={() => {
                        central.marcarComoLida(item.id);
                        onFechar();
                      }}
                    >
                      {conteudo}
                    </Link>
                  ) : (
                    <div className={classe}>{conteudo}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Sino que balanca quando ha coisa nao lida. */
function Sino({ tocando }: { tocando: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`h-[1.15rem] w-[1.15rem] ${tocando ? 'animate-swing origin-top' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}
