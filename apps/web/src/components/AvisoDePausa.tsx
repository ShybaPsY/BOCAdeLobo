'use client';

import { useEffect, useState } from 'react';
import { clock } from '@/lib/format';
import { useSession } from '@/lib/session';

/**
 * Faixa de competicao pausada. Ocupa a largura toda de proposito: sem ela o
 * time ve o relogio travado e acha que a tela quebrou.
 */
export function AvisoDePausa() {
  const { contest, clockSkewMs } = useSession();
  const [, forcar] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => forcar((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!contest?.status.paused) return null;

  // Conta a partir do instante da pausa, e nao do valor que veio na ultima
  // leitura da sessao -- senao o numero so anda quando alguem aperta F5.
  const paradaHa = contest.pausedAt
    ? Math.max(0, Math.floor((Date.now() + clockSkewMs - new Date(contest.pausedAt).getTime()) / 1000))
    : contest.status.pausedForSeconds;

  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-l-2 border-fail bg-fail/10 px-4 py-3">
      <span className="font-display text-lg font-bold uppercase tracking-title text-fail">
        Competição pausada
      </span>
      <span className="text-sm text-base-200">
        O cronômetro está parado e nenhuma submissão é aceita até a organização retomar.
        O tempo parado não conta contra ninguém.
      </span>
      <span className="ml-auto font-mono text-sm tabular text-fail">
        parada há {clock(paradaHa)}
      </span>
    </div>
  );
}
