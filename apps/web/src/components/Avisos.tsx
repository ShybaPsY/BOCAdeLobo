'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/**
 * Avisos de retorno das acoes da organizacao. Sem confirmacao, quem opera sob
 * pressao clica de novo achando que nao funcionou -- e mandar o mesmo aviso
 * duas vezes e um erro que 60 times enxergam.
 *
 * O aviso de erro nao some sozinho: falha e para ser lida.
 */
type Tipo = 'ok' | 'erro' | 'info';

interface Aviso {
  id: number;
  tipo: Tipo;
  texto: string;
  detalhe?: string;
}

interface AvisosApi {
  ok: (texto: string, detalhe?: string) => void;
  erro: (texto: string, detalhe?: string) => void;
  info: (texto: string, detalhe?: string) => void;
  /** Envolve uma acao: mostra o erro sozinho se ela falhar. */
  tentar: <T>(acao: () => Promise<T>, mensagemDeSucesso?: string) => Promise<T | null>;
}

const AvisosContext = createContext<AvisosApi | null>(null);

export function AvisosProvider({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const proximoId = useRef(1);

  const adicionar = useCallback((tipo: Tipo, texto: string, detalhe?: string) => {
    const id = proximoId.current++;
    setAvisos((atuais) => [...atuais, { id, tipo, texto, detalhe }]);
    if (tipo !== 'erro') {
      setTimeout(() => setAvisos((atuais) => atuais.filter((a) => a.id !== id)), 4500);
    }
  }, []);

  const api = useMemo<AvisosApi>(
    () => ({
      ok: (texto, detalhe) => adicionar('ok', texto, detalhe),
      erro: (texto, detalhe) => adicionar('erro', texto, detalhe),
      info: (texto, detalhe) => adicionar('info', texto, detalhe),
      tentar: async (acao, mensagemDeSucesso) => {
        try {
          const resultado = await acao();
          if (mensagemDeSucesso) adicionar('ok', mensagemDeSucesso);
          return resultado;
        } catch (causa) {
          adicionar(
            'erro',
            'A ação falhou.',
            causa instanceof Error ? causa.message : String(causa),
          );
          return null;
        }
      },
    }),
    [adicionar],
  );

  return (
    <AvisosContext.Provider value={api}>
      {children}
      <Pilha avisos={avisos} onFechar={(id) => setAvisos((a) => a.filter((x) => x.id !== id))} />
    </AvisosContext.Provider>
  );
}

export function useAvisos(): AvisosApi {
  const contexto = useContext(AvisosContext);
  if (!contexto) throw new Error('useAvisos precisa estar dentro de AvisosProvider');
  return contexto;
}

function Pilha({ avisos, onFechar }: { avisos: Aviso[]; onFechar: (id: number) => void }) {
  if (avisos.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(24rem,calc(100vw-2.5rem))] flex-col gap-2"
      role="status"
      aria-live="polite"
    >
      {avisos.map((aviso) => (
        <Item key={aviso.id} aviso={aviso} onFechar={() => onFechar(aviso.id)} />
      ))}
    </div>
  );
}

function Item({ aviso, onFechar }: { aviso: Aviso; onFechar: () => void }) {
  const cor = {
    ok: 'border-ok bg-base-900 text-ok',
    erro: 'border-fail bg-base-900 text-fail',
    info: 'border-accent bg-base-900 text-accent',
  }[aviso.tipo];

  return (
    <div
      className={`pointer-events-auto animate-slide-up border-l-2 py-2.5 pl-3 pr-2 shadow-lg shadow-black/30 ${cor}`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-semibold uppercase tracking-caps">
            {aviso.texto}
          </p>
          {aviso.detalhe && (
            <p className="mt-1 break-words text-xs text-base-400">{aviso.detalhe}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onFechar}
          aria-label="Fechar aviso"
          className="shrink-0 px-1 text-base-600 transition-colors hover:text-base-200"
        >
          ×
        </button>
      </div>
    </div>
  );
}

/** Atalho para quem so precisa avisar sucesso ou erro de uma promessa. */
export function useAcao() {
  const avisos = useAvisos();
  const [ocupado, setOcupado] = useState(false);

  const executar = useCallback(
    async <T,>(acao: () => Promise<T>, mensagemDeSucesso?: string): Promise<T | null> => {
      setOcupado(true);
      try {
        return await avisos.tentar(acao, mensagemDeSucesso);
      } finally {
        setOcupado(false);
      }
    },
    [avisos],
  );

  return { executar, ocupado };
}
