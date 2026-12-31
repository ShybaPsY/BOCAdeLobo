'use client';

import { useEffect, useRef, useState } from 'react';
import type { RealtimeEvent } from '@bocadelobo/shared';

/**
 * Conexao unica com a API, compartilhada por toda a pagina: um socket por aba,
 * com os interessados registrados numa lista. Ele sobe quando aparece o
 * primeiro e cai quando sai o ultimo.
 *
 * Um socket por `useRealtime` daria cinco conexoes so na tela do administrador,
 * e centenas com a sala cheia, todas carregando a mesma coisa.
 */
type Ouvinte = (event: RealtimeEvent) => void;

const ouvintes = new Set<Ouvinte>();
const ouvintesDeEstado = new Set<(conectado: boolean) => void>();

let socket: WebSocket | null = null;
let tentativa = 0;
let religar: ReturnType<typeof setTimeout> | null = null;
let conectado = false;

function anunciarEstado(valor: boolean): void {
  conectado = valor;
  ouvintesDeEstado.forEach((avisar) => avisar(valor));
}

function conectar(): void {
  if (typeof window === 'undefined') return;
  // 0 e CONNECTING, 1 e OPEN. Os numeros em vez de WebSocket.OPEN porque esse
  // global e facil de substituir, e socket duplicado aqui vira aviso duplicado.
  if (socket && socket.readyState <= 1) return;

  const protocolo = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const nova = new WebSocket(`${protocolo}//${window.location.host}/api/realtime/ws`);
  socket = nova;

  nova.onopen = () => {
    tentativa = 0;
    anunciarEstado(true);
  };

  nova.onmessage = (mensagem) => {
    try {
      const evento = JSON.parse(mensagem.data as string) as RealtimeEvent;
      // Copia antes de percorrer: um ouvinte pode se desinscrever no meio.
      [...ouvintes].forEach((ouvinte) => ouvinte(evento));
    } catch {
      // Mensagem malformada nao derruba a conexao.
    }
  };

  nova.onclose = () => {
    if (socket !== nova) return;
    socket = null;
    anunciarEstado(false);
    // Sem ninguem interessado, nao vale reconectar: a aba pode estar fechando.
    if (ouvintes.size === 0) return;
    tentativa += 1;
    const espera = Math.min(1000 * 2 ** Math.min(tentativa, 5), 20_000);
    religar = setTimeout(conectar, espera);
  };

  nova.onerror = () => nova.close();
}

/**
 * Refaz a conexao quando muda quem esta logado.
 *
 * O servidor decide o que cada socket pode receber no momento do upgrade, pelo
 * cookie daquele instante. Como o socket sobe junto com a tela de login, sem
 * reiniciar ele ficaria anonimo a prova inteira e nenhum evento pessoal
 * chegaria.
 */
export function reiniciarRealtime(): void {
  const atual = socket;
  socket = null;
  tentativa = 0;
  if (religar) {
    clearTimeout(religar);
    religar = null;
  }
  atual?.close();
  if (ouvintes.size > 0) conectar();
}

function desligarSeVazio(): void {
  if (ouvintes.size > 0) return;
  if (religar) {
    clearTimeout(religar);
    religar = null;
  }
  const atual = socket;
  socket = null;
  atual?.close();
  conectado = false;
}

/**
 * Registra um interessado nos eventos da competicao.
 *
 * Reconecta sozinha com espera crescente. Enquanto estiver desconectada, o
 * chamador recebe `connected: false` e cai para busca periodica -- o placar
 * nunca pode simplesmente congelar porque o socket caiu.
 */
export function useRealtime(onEvent: (event: RealtimeEvent) => void): { connected: boolean } {
  const [connected, setConnected] = useState(conectado);
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    const ouvinte: Ouvinte = (evento) => handlerRef.current(evento);
    ouvintes.add(ouvinte);
    ouvintesDeEstado.add(setConnected);
    conectar();
    setConnected(conectado);

    return () => {
      ouvintes.delete(ouvinte);
      ouvintesDeEstado.delete(setConnected);
      // Espera um instante antes de derrubar: em desenvolvimento o React monta,
      // desmonta e remonta de propósito, e fechar na hora causaria um ciclo de
      // conexao a cada render.
      setTimeout(desligarSeVazio, 250);
    };
  }, []);

  return { connected };
}

/**
 * Busca dados da API e reage a eventos, com uma rede de seguranca por tempo.
 * `deps` refaz a busca quando muda (troca de competicao, filtro, etc.).
 */
export function usePolling<T>(
  fetcher: () => Promise<T>,
  options: {
    intervalMs?: number;
    shouldRefetch?: (event: RealtimeEvent) => boolean;
    deps?: unknown[];
  } = {},
): { data: T | null; error: string | null; loading: boolean; reload: () => void; live: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const { connected } = useRealtime((event) => {
    if (!options.shouldRefetch || options.shouldRefetch(event)) setTick((value) => value + 1);
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetcherRef
      .current()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((cause: Error) => {
        if (!cancelled) setError(cause.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...(options.deps ?? [])]);

  useEffect(() => {
    // Com WebSocket ativo, a busca periodica e so uma rede de seguranca lenta.
    const interval = options.intervalMs ?? (connected ? 60_000 : 8000);
    const timer = setInterval(() => setTick((value) => value + 1), interval);
    return () => clearInterval(timer);
  }, [connected, options.intervalMs]);

  return {
    data,
    error,
    loading,
    reload: () => setTick((value) => value + 1),
    live: connected,
  };
}
