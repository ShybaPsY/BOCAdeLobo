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
import type { RealtimeEvent } from '@bocadelobo/shared';
import { destravarAudio, tocarAlerta, type TipoDeAlerta } from './alerta';
import { useRealtime } from './realtime';
import { useSession } from './session';

/**
 * Central de notificacoes, em tres camadas: o historico em ordem de chegada, o
 * numero de nao lidas no titulo da aba (que aparece na barra de tarefas) e o
 * som mais a notificacao do sistema operacional.
 *
 * A notificacao do sistema so sai enquanto a aba existir -- minimizada ou
 * atras de outra janela funciona, com o navegador fechado nao. Isso exigiria
 * Web Push com servidor externo, que nao combina com uma prova sem internet.
 */

export type CategoriaDeNotificacao =
  | 'balao'
  | 'duvida'
  | 'veredito'
  | 'aviso'
  | 'competicao'
  | 'impressao';

export interface Notificacao {
  id: string;
  categoria: CategoriaDeNotificacao;
  titulo: string;
  corpo: string;
  /** ISO de quando chegou; a lista e ordenada por isso. */
  em: string;
  lida: boolean;
  /** Para onde levar quem clicar. */
  href?: string;
  /** Merece som e notificacao do sistema, ou so entra no historico. */
  urgente: boolean;
}

interface CentralDeNotificacoes {
  itens: Notificacao[];
  naoLidas: number;
  permissao: NotificationPermission | 'indisponivel';
  som: boolean;
  definirSom: (valor: boolean) => void;
  pedirPermissao: () => Promise<void>;
  marcarTodasComoLidas: () => void;
  marcarComoLida: (id: string) => void;
  limpar: () => void;
}

const Contexto = createContext<CentralDeNotificacoes | null>(null);

const CHAVE_HISTORICO = 'bocadelobo:notificacoes';
const CHAVE_SOM = 'bocadelobo:som';
/** Historico curto de proposito: e um diario da prova, nao um arquivo. */
const MAXIMO = 150;

const TOM_POR_CATEGORIA: Record<CategoriaDeNotificacao, TipoDeAlerta> = {
  balao: 'balao',
  duvida: 'duvida',
  veredito: 'veredito',
  aviso: 'aviso',
  competicao: 'aviso',
  impressao: 'aviso',
};

export function NotificacoesProvider({ children }: { children: ReactNode }) {
  const { user, contest } = useSession();
  const [itens, setItens] = useState<Notificacao[]>([]);
  const [permissao, setPermissao] = useState<NotificationPermission | 'indisponivel'>(
    'indisponivel',
  );
  const [som, setSom] = useState(true);
  const [carregado, setCarregado] = useState(false);

  // Num ref porque o tratador de eventos e criado uma vez so e nao pode ficar
  // preso ao usuario de quando a pagina abriu.
  const usuarioRef = useRef(user);
  usuarioRef.current = user;
  const somRef = useRef(som);
  somRef.current = som;

  // ---------- estado guardado no navegador ----------
  useEffect(() => {
    try {
      const bruto = window.localStorage.getItem(CHAVE_HISTORICO);
      if (bruto) setItens((JSON.parse(bruto) as Notificacao[]).slice(0, MAXIMO));
      const somGuardado = window.localStorage.getItem(CHAVE_SOM);
      if (somGuardado !== null) setSom(somGuardado === '1');
    } catch {
      // Armazenamento bloqueado: a central funciona so nesta sessao.
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermissao(Notification.permission);
    }
    setCarregado(true);
  }, []);

  useEffect(() => {
    // Nao grava antes de ler, senao o primeiro render apaga o historico.
    if (!carregado) return;
    try {
      window.localStorage.setItem(CHAVE_HISTORICO, JSON.stringify(itens.slice(0, MAXIMO)));
    } catch {
      // Sem espaco ou sem permissao: seguimos so com a memoria.
    }
  }, [itens, carregado]);

  // ---------- destrava o audio no primeiro gesto ----------
  useEffect(() => {
    const destravar = () => destravarAudio();
    window.addEventListener('pointerdown', destravar, { once: true });
    window.addEventListener('keydown', destravar, { once: true });
    return () => {
      window.removeEventListener('pointerdown', destravar);
      window.removeEventListener('keydown', destravar);
    };
  }, []);

  const adicionar = useCallback((nova: Omit<Notificacao, 'id' | 'em' | 'lida'>) => {
    const item: Notificacao = {
      ...nova,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      em: new Date().toISOString(),
      lida: false,
    };
    setItens((atuais) => [item, ...atuais].slice(0, MAXIMO));

    if (!item.urgente) return;

    if (somRef.current) tocarAlerta(TOM_POR_CATEGORIA[item.categoria]);

    // So quando a pessoa nao esta olhando: com a aba em foco o aviso na
    // propria tela ja resolve.
    try {
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
        const aviso = new Notification(item.titulo, {
          body: item.corpo,
          // Agrupa por categoria: dez baloes viram um aviso que se atualiza.
          tag: `bocadelobo:${item.categoria}`,
          // Fora da tipagem padrao, mas e o que faz o aviso agrupado tocar de novo.
          renotify: true,
        } as NotificationOptions);
        aviso.onclick = () => {
          window.focus();
          if (item.href) window.location.href = item.href;
          aviso.close();
        };
      }
    } catch {
      // Notificacao indisponivel (contexto inseguro, permissao revogada):
      // o som e o titulo da aba continuam de pe.
    }
  }, []);

  // ---------- eventos que viram notificacao ----------
  useRealtime(
    useCallback(
      (evento: RealtimeEvent) => {
        const atual = usuarioRef.current;
        if (!atual) return;
        const traduzida = traduzir(evento, atual);
        if (traduzida) adicionar(traduzida);
      },
      [adicionar],
    ),
  );

  // Vem da sessao e nao do evento bruto: o evento so diz que a competicao
  // mudou, a sessao ja sabe qual e a fase agora.
  const faseAnterior = useRef<string | null>(null);
  useEffect(() => {
    const fase = contest?.status.phase ?? null;
    const anterior = faseAnterior.current;
    faseAnterior.current = fase;
    if (!fase || anterior === null || anterior === fase) return;

    if (fase === 'PAUSED') {
      adicionar({
        categoria: 'competicao',
        titulo: 'Competição pausada',
        corpo: 'O cronômetro parou para todos e nenhuma submissão é aceita.',
        urgente: true,
      });
    } else if (anterior === 'PAUSED') {
      adicionar({
        categoria: 'competicao',
        titulo: 'Competição retomada',
        corpo: 'O cronômetro voltou a correr.',
        urgente: true,
      });
    } else if (fase === 'ENDED') {
      adicionar({
        categoria: 'competicao',
        titulo: 'Competição encerrada',
        corpo: 'Os times não enviam mais.',
        urgente: true,
      });
    } else if (fase === 'FROZEN') {
      adicionar({
        categoria: 'competicao',
        titulo: 'Placar congelado',
        corpo: 'A partir de agora o placar público para de mostrar novos acertos.',
        urgente: false,
      });
    }
  }, [contest?.status.phase, adicionar]);

  // ---------- titulo da aba ----------
  const naoLidas = itens.filter((item) => !item.lida).length;
  useEffect(() => {
    const base = 'BOCAdeLobo';
    document.title = naoLidas > 0 ? `(${naoLidas}) ${base}` : base;
  }, [naoLidas]);

  const definirSom = useCallback((valor: boolean) => {
    setSom(valor);
    try {
      window.localStorage.setItem(CHAVE_SOM, valor ? '1' : '0');
    } catch {
      // Preferencia vale so para esta sessao.
    }
    // Este clique tambem destrava o audio, e ouvir o tom confirma que funciona.
    if (valor) {
      destravarAudio();
      tocarAlerta('balao');
    }
  }, []);

  const pedirPermissao = useCallback(async () => {
    if (!('Notification' in window)) return;
    const resposta = await Notification.requestPermission();
    setPermissao(resposta);
    if (resposta === 'granted') {
      destravarAudio();
      new Notification('Avisos ligados', {
        body: 'Você recebe balão, dúvida e aviso mesmo com esta aba em segundo plano.',
        tag: 'bocadelobo:teste',
      });
    }
  }, []);

  const valor = useMemo<CentralDeNotificacoes>(
    () => ({
      itens,
      naoLidas,
      permissao,
      som,
      definirSom,
      pedirPermissao,
      marcarTodasComoLidas: () =>
        setItens((atuais) => atuais.map((item) => ({ ...item, lida: true }))),
      marcarComoLida: (id) =>
        setItens((atuais) =>
          atuais.map((item) => (item.id === id ? { ...item, lida: true } : item)),
        ),
      limpar: () => setItens([]),
    }),
    [itens, naoLidas, permissao, som, definirSom, pedirPermissao],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useNotificacoes(): CentralDeNotificacoes {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('useNotificacoes precisa estar dentro de NotificacoesProvider');
  return contexto;
}

/**
 * Decide se um evento interessa a esta pessoa e como descreve-lo. O filtro por
 * papel evita o sino piscando o tempo todo -- e impede que um time saiba que
 * outro acertou antes da hora.
 */
function traduzir(
  evento: RealtimeEvent,
  usuario: { id: string; role: string },
): Omit<Notificacao, 'id' | 'em' | 'lida'> | null {
  const equipeDeBaloes = ['ADMIN', 'STAFF', 'SITE'].includes(usuario.role);
  const juiz = ['ADMIN', 'JUDGE'].includes(usuario.role);
  const time = usuario.role === 'TEAM';

  switch (evento.type) {
    case 'BALLOON_CREATED':
      if (!equipeDeBaloes) return null;
      return {
        categoria: 'balao',
        titulo: evento.firstToSolve ? 'Balão novo - primeiro a resolver!' : 'Balão novo para entregar',
        corpo: 'Abra a tela de balões para ver o time e o lugar.',
        href: '/staff',
        urgente: true,
      };

    case 'BALLOON_UPDATED':
      // Para o time, so a entrega interessa; o vai e vem interno da equipe nao.
      if (!time || evento.status !== 'DELIVERED') return null;
      return {
        categoria: 'balao',
        titulo: 'Seu balão foi entregue',
        corpo: 'Se ele não chegou na sua mesa, chame a organização.',
        href: '/time',
        urgente: false,
      };

    case 'CLARIFICATION_MESSAGE':
      if (evento.fromStaff) {
        if (!time) return null;
        return {
          categoria: evento.broadcast ? 'aviso' : 'duvida',
          titulo: evento.broadcast ? 'Aviso da organização' : 'Resposta da organização',
          corpo: 'Abra as dúvidas para ler.',
          href: '/time',
          urgente: true,
        };
      }
      if (!juiz) return null;
      return {
        categoria: 'duvida',
        titulo: 'Dúvida nova de um time',
        corpo: 'Um time está esperando resposta.',
        href: '/juiz',
        urgente: true,
      };

    case 'SUBMISSION_UPDATED':
      if (time) {
        // O time so pode ser avisado do que ja foi liberado para ele; avisar
        // antes vazaria o veredito no periodo cego.
        if (!evento.released || evento.teamId !== usuario.id) return null;
        const aceita = evento.verdict === 'ACCEPTED';
        return {
          categoria: 'veredito',
          titulo: aceita ? 'Solução aceita!' : 'Veredito da sua submissão',
          corpo: aceita ? 'Balão a caminho.' : 'Abra suas submissões para ver o resultado.',
          href: '/time',
          urgente: true,
        };
      }
      return null;

    case 'SUBMISSION_CREATED':
      if (!juiz) return null;
      return {
        categoria: 'veredito',
        titulo: 'Submissão nova na fila',
        // Sem som: numa prova cheia isso chega a cada poucos segundos, e um
        // alerta que toca o tempo todo e um alerta que ninguem escuta.
        corpo: 'Entrou na fila de julgamento.',
        href: '/juiz',
        urgente: false,
      };

    case 'PRINT_JOB_CREATED':
      if (!equipeDeBaloes) return null;
      return {
        categoria: 'impressao',
        titulo: 'Pedido de impressão',
        corpo: 'Um time mandou um arquivo para imprimir.',
        href: '/staff',
        urgente: true,
      };

    default:
      return null;
  }
}
