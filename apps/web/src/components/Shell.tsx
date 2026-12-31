'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import type { Role } from '@bocadelobo/shared';
import { homeForRole, useSession } from '@/lib/session';
import { AvisoDePausa } from './AvisoDePausa';
import { ContestClock, TimeBar } from './ContestClock';
import { SinoDeNotificacoes } from './Notificacoes';
import { TemaToggle } from './TemaToggle';
import { Wordmark } from './ui';

const NAV: Array<{ href: string; label: string; roles: Role[] }> = [
  { href: '/time', label: 'Meu time', roles: ['TEAM'] },
  { href: '/juiz', label: 'Julgamento', roles: ['ADMIN', 'JUDGE'] },
  { href: '/staff', label: 'Balões', roles: ['ADMIN', 'STAFF', 'SITE', 'JUDGE'] },
  { href: '/placar', label: 'Placar', roles: ['ADMIN', 'JUDGE', 'STAFF', 'SITE', 'SCORE', 'TEAM'] },
  { href: '/admin', label: 'Direção', roles: ['ADMIN'] },
];

/**
 * Moldura das telas autenticadas.
 *
 * A navegacao e uma fita horizontal com item ativo sublinhado por uma barra
 * espessa -- referencia de placar de estadio, e mais legivel de longe do que
 * um botao com fundo. O cronometro fica na ponta direita, sempre no mesmo
 * lugar, porque e a informacao que todo mundo procura primeiro.
 */
export function Shell({
  children,
  allow,
  wide = false,
}: {
  children: ReactNode;
  allow: Role[];
  wide?: boolean;
}) {
  const { user, loading, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(`/login?destino=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!allow.includes(user.role)) router.replace(homeForRole(user.role));
  }, [user, loading, allow, router, pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="eyebrow animate-pulse">Carregando</span>
      </div>
    );
  }
  if (!user || !allow.includes(user.role)) return null;

  const links = NAV.filter((item) => item.roles.includes(user.role));
  const container = wide ? 'max-w-[1800px]' : 'max-w-7xl';

  return (
    <div className="min-h-screen">
      <TimeBar />

      <header className="sticky top-0 z-40 border-b border-base-800 bg-base-950/95 backdrop-blur">
        <div className={`mx-auto flex flex-wrap items-end gap-x-8 gap-y-3 px-5 pb-0 pt-3 ${container}`}>
          <Link href={homeForRole(user.role)} className="mb-2.5 shrink-0">
            <Wordmark />
          </Link>

          <nav className="-mb-px flex flex-wrap items-center">
            {links.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`border-b-2 px-3.5 pb-2.5 pt-1 font-display text-[0.82rem] font-semibold uppercase tracking-caps transition-colors ${
                    active
                      ? 'border-accent text-base-100'
                      : 'border-transparent text-base-400 hover:text-base-200'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mb-2 ml-auto flex items-center gap-5">
            <SinoDeNotificacoes />
            <TemaToggle />
            <ContestClock />

            <div className="hidden border-l border-base-800 pl-5 text-right sm:block">
              <div className="font-display text-sm font-semibold uppercase leading-tight tracking-caps">
                {user.teamName ?? user.fullName}
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-xs text-base-400 underline-offset-2 hover:text-fail hover:underline"
              >
                sair de {user.username}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className={`mx-auto px-5 py-6 ${container}`}>
        <AvisoDePausa />

        {user.mustChangePassword && (
          <div className="mb-6 border-l-2 border-wait bg-wait/10 px-4 py-2.5 text-sm text-wait">
            Sua senha ainda é a inicial.{' '}
            <Link href="/senha" className="font-semibold underline">
              Troque agora
            </Link>
            .
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
