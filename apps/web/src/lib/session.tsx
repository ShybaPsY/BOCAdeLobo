'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Role } from '@bocadelobo/shared';
import { api, ApiError } from './api';
import { reiniciarRealtime, useRealtime } from './realtime';

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
  fullName: string;
  teamName: string | null;
  siteId: string | null;
  unofficial: boolean;
  mustChangePassword: boolean;
}

export interface ContestStatus {
  phase: 'BEFORE' | 'RUNNING' | 'FROZEN' | 'PAUSED' | 'ENDED';
  elapsedSeconds: number;
  remainingSeconds: number;
  freezeAtSeconds: number | null;
  scoreboardFrozen: boolean;
  paused: boolean;
  pausedForSeconds: number;
  pausedSeconds: number;
  blind: boolean;
  serverTime: string;
}

export interface SessionContest {
  id: string;
  name: string;
  startsAt: string;
  durationSeconds: number;
  /** Instante em que a prova foi pausada; null enquanto corre. */
  pausedAt: string | null;
  judgingMode: 'REVIEW' | 'AUTO';
  allowClarifications: boolean;
  allowPrinting: boolean;
  scoreboardPublic: boolean;
  status: ContestStatus;
}

interface SessionState {
  user: SessionUser | null;
  contest: SessionContest | null;
  loading: boolean;
  /**
   * Diferenca entre o relogio do servidor e o do navegador.
   * O cronometro do time segue sempre o servidor: a maquina da sala pode estar
   * com a hora errada, e um time nao pode ver "faltam 10 min" quando faltam 5.
   */
  clockSkewMs: number;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [contest, setContest] = useState<SessionContest | null>(null);
  const [loading, setLoading] = useState(true);
  const [clockSkewMs, setClockSkewMs] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const response = await api.get<{
        user: SessionUser | null;
        contest: SessionContest | null;
        serverTime: string;
      }>('/auth/me');
      setUser(response.user);
      setContest(response.contest);
      setClockSkewMs(new Date(response.serverTime).getTime() - Date.now());
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setUser(null);
    window.location.href = '/login';
  }, []);

  useEffect(() => {
    void refresh();
    // Rede de seguranca. O caminho rapido e o WebSocket abaixo; esta busca
    // periodica so cobre o caso de o socket estar fora do ar.
    const timer = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  /**
   * Recarrega na hora quando a competicao muda.
   *
   * Sem isto, pausar a prova levava ate um minuto para aparecer nas telas e o
   * cronometro continuava correndo nesse intervalo -- exatamente o oposto do
   * que a pausa promete.
   */
  useRealtime(
    useCallback(
      (event) => {
        if (event.type === 'CONTEST_UPDATED') void refresh();
      },
      [refresh],
    ),
  );

  /**
   * Reabre o canal de eventos quando muda quem esta logado.
   *
   * A autorizacao do WebSocket e decidida no aperto de mao, pelo cookie
   * daquele instante -- e o socket sobe na tela de login, quando ainda nao ha
   * sessao. Sem este reinicio ele passava a prova inteira como anonimo.
   */
  const identidade = user?.id ?? null;
  const identidadeAnterior = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (identidadeAnterior.current === identidade) return;
    const primeiraVez = identidadeAnterior.current === undefined;
    identidadeAnterior.current = identidade;
    // Na primeira leitura da sessao ja existe um socket anonimo aberto: ele
    // precisa voltar autenticado.
    if (primeiraVez && identidade === null) return;
    reiniciarRealtime();
  }, [identidade]);

  const value = useMemo(
    () => ({ user, contest, loading, clockSkewMs, refresh, logout }),
    [user, contest, loading, clockSkewMs, refresh, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession precisa estar dentro de SessionProvider');
  return context;
}

/** Rota inicial de cada perfil. */
export function homeForRole(role: Role): string {
  switch (role) {
    case 'TEAM':
      return '/time';
    case 'JUDGE':
      return '/juiz';
    case 'STAFF':
      return '/staff';
    case 'ADMIN':
      return '/admin';
    case 'SITE':
      return '/staff';
    case 'SCORE':
    default:
      return '/placar';
  }
}
