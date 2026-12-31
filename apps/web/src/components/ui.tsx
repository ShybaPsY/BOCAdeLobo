'use client';

import type { ReactNode } from 'react';
import { contrastingText, verdictLabel, verdictShort, verdictTone } from '@/lib/format';

/**
 * Marca do BOCAdeLobo.
 *
 * Uma grelha de boca de lobo -- que e de onde vem o nome -- desenhada com
 * barras de comprimentos diferentes, entao a mesma figura tambem le como uma
 * tabela de classificacao. As duas leituras servem: o sistema e um placar, e
 * o nome e uma grelha.
 */
export function Marca({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="2" fill="rgb(var(--base-100))" />
      <rect x="5" y="6.5" width="18" height="3" rx="1" fill="rgb(var(--base-950))" />
      <rect x="5" y="12.5" width="13" height="3" rx="1" fill="rgb(var(--base-950))" />
      <rect x="5" y="18.5" width="8" height="3" rx="1" fill="rgb(var(--base-950))" />
      {/* A barra mais curta em petroleo: a linha que ainda esta subindo. */}
      <rect x="15" y="18.5" width="8" height="3" rx="1" fill="rgb(var(--accent))" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <Marca className={compact ? 'h-6 w-6' : 'h-7 w-7'} />
      <span className="font-display text-[1.35rem] font-bold uppercase leading-none tracking-title">
        BOCA<span className="text-accent">de</span>LOBO
      </span>
    </span>
  );
}

export function VerdictChip({ verdict, short = false }: { verdict: string; short?: boolean }) {
  const tone = verdictTone(verdict);
  const styles = {
    ok: 'bg-ok/15 text-ok ring-1 ring-inset ring-ok/40',
    fail: 'bg-fail/12 text-fail ring-1 ring-inset ring-fail/35',
    wait: 'bg-wait/12 text-wait ring-1 ring-inset ring-wait/35',
    neutral: 'bg-base-850 text-base-400 ring-1 ring-inset ring-base-700',
  }[tone];

  return (
    <span className={`chip ${styles}`} title={verdictLabel(verdict)}>
      {tone === 'wait' && <Spinner />}
      {short ? verdictShort(verdict) : verdictLabel(verdict)}
    </span>
  );
}

/**
 * Balao com a cor do problema.
 *
 * Desenhado como balao mesmo -- corpo com brilho, no e barbante -- e nao como
 * um circulo colorido. No painel da equipe de apoio, quem esta com pressa
 * reconhece a forma antes de ler a letra.
 */
export function Balloon({
  colorHex,
  letter,
  size = 'md',
  floating = false,
  title,
}: {
  colorHex: string;
  letter?: string;
  size?: 'sm' | 'md' | 'lg';
  floating?: boolean;
  title?: string;
}) {
  const dimension = {
    sm: 'h-6 w-[1.35rem] text-[0.65rem]',
    md: 'h-9 w-8 text-[0.8rem]',
    lg: 'h-14 w-12 text-base',
  }[size];

  return (
    <span
      className={`relative inline-flex flex-col items-center ${floating ? 'animate-float' : ''}`}
      title={title ?? letter}
    >
      <span
        className={`inline-flex ${dimension} items-center justify-center font-display font-bold`}
        style={{
          background: `radial-gradient(ellipse at 34% 26%, rgba(255,255,255,0.6), ${colorHex} 58%)`,
          color: contrastingText(colorHex),
          // Balao: mais alto que largo, com a base afunilando para o no.
          borderRadius: '48% 48% 44% 44% / 42% 42% 58% 58%',
        }}
      >
        {letter}
      </span>
      {/* No e barbante. */}
      <span
        aria-hidden="true"
        className="-mt-px h-0 w-0 border-x-[3px] border-t-[4px] border-x-transparent"
        style={{ borderTopColor: colorHex }}
      />
      <span aria-hidden="true" className="h-1.5 w-px bg-base-600" />
    </span>
  );
}

export function Spinner({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" fill="none" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" fill="none" />
    </svg>
  );
}

export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-4 border-b border-base-800 px-4 py-2.5">
          <h2 className="eyebrow">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-10 text-center text-sm text-base-400">{children}</div>;
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="border-l-2 border-fail bg-fail/10 px-3 py-2 text-sm text-fail">{message}</div>
  );
}

export function SuccessBox({ children }: { children: ReactNode }) {
  return <div className="border-l-2 border-ok bg-ok/10 px-3 py-2 text-sm text-ok">{children}</div>;
}

export function LiveDot({ live }: { live: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 font-display text-[0.7rem] uppercase tracking-caps text-base-400"
      title={live ? 'Atualizando em tempo real' : 'Sem conexão ao vivo; atualizando por tempo'}
    >
      <span className={`h-1.5 w-1.5 ${live ? 'animate-pulse bg-ok' : 'bg-wait'}`} />
      {live ? 'ao vivo' : 'reconectando'}
    </span>
  );
}

/** Numero grande com rotulo em versalete: o par usado no topo das telas. */
export function Stat({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  tone?: 'neutral' | 'ok' | 'fail' | 'wait' | 'accent';
}) {
  const color = {
    neutral: 'text-base-100',
    ok: 'text-ok',
    fail: 'text-fail',
    wait: 'text-wait',
    accent: 'text-accent',
  }[tone];

  return (
    <span className="flex items-baseline gap-2">
      <span className="eyebrow">{label}</span>
      <span className={`font-display text-xl font-bold tabular ${color}`}>{value}</span>
    </span>
  );
}


/**
 * Fita de abas.
 *
 * Aba ativa marcada por barra grossa embaixo, como a navegacao do cabecalho.
 * O mesmo padrao aparecia copiado em quatro telas; aqui fica num lugar so,
 * entao mudar o visual de aba nao vira caca ao tesouro.
 */
export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  children,
}: {
  tabs: Array<{ id: T; label: string; badge?: number }>;
  active: T;
  onChange: (id: T) => void;
  /** Conteudo alinhado a direita da fita (indicadores, acoes). */
  children?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-1 gap-y-2 border-b border-base-800">
      {tabs.map((tab) => {
        const ativa = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`-mb-px flex items-center gap-2 border-b-2 px-3.5 pb-2.5 pt-1 font-display text-[0.82rem] font-semibold uppercase tracking-caps transition-colors ${
              ativa
                ? 'border-accent text-base-100'
                : 'border-transparent text-base-400 hover:text-base-200'
            }`}
          >
            {tab.label}
            {tab.badge ? (
              <span
                className={`rounded-sm px-1.5 py-0.5 text-[0.65rem] leading-none ${
                  ativa ? 'bg-accent text-base-950' : 'bg-base-800 text-base-200'
                }`}
              >
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
      {children && <div className="ml-auto mb-2 flex items-center gap-4">{children}</div>}
    </div>
  );
}

/**
 * Navegacao de paginas.
 *
 * Diz sempre qual faixa esta na tela ("41-60 de 312"), nao so o numero da
 * pagina: quem esta procurando um time especifico precisa saber se ja passou
 * dele. Some sozinha quando tudo cabe numa pagina -- controle inutil na tela
 * e ruido em cima de quem esta sob pressao.
 */
export function Paginacao({
  page,
  pageSize,
  total,
  onChange,
  rotulo = 'itens',
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (pagina: number) => void;
  rotulo?: string;
}) {
  const paginas = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;

  const primeiro = (page - 1) * pageSize + 1;
  const ultimo = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-base-800 px-1 pt-3 text-xs">
      <span className="tabular text-base-400">
        {primeiro}–{ultimo} de {total} {rotulo}
      </span>

      <div className="ml-auto flex items-center gap-1.5">
        <BotaoDePagina onClick={() => onChange(1)} disabled={page <= 1} titulo="Primeira página">
          ««
        </BotaoDePagina>
        <BotaoDePagina onClick={() => onChange(page - 1)} disabled={page <= 1} titulo="Anterior">
          «
        </BotaoDePagina>
        <span className="tabular px-2 font-display font-semibold uppercase tracking-caps">
          {page} / {paginas}
        </span>
        <BotaoDePagina
          onClick={() => onChange(page + 1)}
          disabled={page >= paginas}
          titulo="Próxima"
        >
          »
        </BotaoDePagina>
        <BotaoDePagina
          onClick={() => onChange(paginas)}
          disabled={page >= paginas}
          titulo="Última página"
        >
          »»
        </BotaoDePagina>
      </div>
    </div>
  );
}

function BotaoDePagina({
  onClick,
  disabled,
  titulo,
  children,
}: {
  onClick: () => void;
  disabled: boolean;
  titulo: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={titulo}
      aria-label={titulo}
      className="rounded-sm border border-base-700 px-2 py-1 leading-none text-base-200
        transition-colors hover:border-base-600 hover:bg-base-850
        disabled:cursor-not-allowed disabled:border-base-800 disabled:text-base-700"
    >
      {children}
    </button>
  );
}
