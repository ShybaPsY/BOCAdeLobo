'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { clock, relativeTime } from '@/lib/format';
import { usePolling } from '@/lib/realtime';
import { Card, Empty, ErrorBox, Spinner } from './ui';

/**
 * Conversa de duvidas entre um time e a organizacao.
 *
 * O mesmo componente serve os dois lados -- o que muda e de quem sao as
 * mensagens alinhadas a direita e quais acoes aparecem. Manter um componente
 * so garante que os dois lados enxerguem exatamente a mesma conversa, que e
 * o que importa quando alguem questiona "mas voces me disseram que...".
 */

export interface ThreadResumo {
  id: string;
  subject: string;
  status: 'OPEN' | 'ANSWERED' | 'CLOSED';
  broadcast: boolean;
  openedByStaff: boolean;
  problem: { id: string; letter: string; name: string } | null;
  contestSeconds: number;
  createdAt: string;
  lastMessageAt: string;
  messageCount: number;
  lastMessage: { body: string; fromStaff: boolean; createdAt: string } | null;
  unread: boolean;
  mine: boolean;
  team?: { id: string | null; name: string; institution: string | null };
}

interface Mensagem {
  id: string;
  body: string;
  fromStaff: boolean;
  contestSeconds: number;
  createdAt: string;
  author: string | null;
}

interface Thread {
  id: string;
  subject: string;
  status: 'OPEN' | 'ANSWERED' | 'CLOSED';
  broadcast: boolean;
  openedByStaff: boolean;
  problem: { id: string; letter: string; name: string } | null;
  contestSeconds: number;
  createdAt: string;
  mine: boolean;
  canReply: boolean;
  team?: { id: string | null; name: string; institution: string | null };
  messages: Mensagem[];
}

const STATUS_LABEL: Record<ThreadResumo['status'], string> = {
  OPEN: 'aguardando resposta',
  ANSWERED: 'respondida',
  CLOSED: 'encerrada',
};

const STATUS_CHIP: Record<ThreadResumo['status'], string> = {
  OPEN: 'bg-wait/15 text-wait',
  ANSWERED: 'bg-ok/15 text-ok',
  CLOSED: 'bg-base-800 text-base-400',
};

export function ListaDeDuvidas({
  threads,
  selectedId,
  onSelect,
  comoOrganizacao,
}: {
  threads: ThreadResumo[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  comoOrganizacao: boolean;
}) {
  if (threads.length === 0) {
    return (
      <Empty>
        {comoOrganizacao
          ? 'Nenhuma dúvida dos times até agora.'
          : 'Nenhuma conversa ainda. Abra uma quando tiver dúvida sobre um enunciado.'}
      </Empty>
    );
  }

  return (
    <ul className="divide-y divide-base-800">
      {threads.map((thread) => (
        <li key={thread.id}>
          <button
            type="button"
            onClick={() => onSelect(thread.id)}
            className={`w-full px-4 py-3 text-left transition-colors ${
              selectedId === thread.id ? 'bg-accent/10' : 'hover:bg-base-850'
            }`}
          >
            <div className="flex items-center gap-2">
              {thread.unread && (
                <span
                  className="h-2 w-2 shrink-0 bg-accent"
                  title="Mensagem nova"
                />
              )}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {comoOrganizacao ? (thread.team?.name ?? 'Aviso da organização') : thread.subject}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-base-400">
                {clock(thread.contestSeconds)}
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {thread.problem ? (
                <span className="chip bg-base-800 text-base-200">
                  Problema {thread.problem.letter}
                </span>
              ) : (
                <span className="chip bg-base-800 text-base-400">Geral</span>
              )}
              {thread.broadcast && (
                <span className="chip bg-accent/15 text-accent">para todos</span>
              )}
              {!thread.broadcast && thread.openedByStaff && (
                <span className="chip bg-accent/15 text-accent">da organização</span>
              )}
              <span className={`chip ${STATUS_CHIP[thread.status]}`}>
                {STATUS_LABEL[thread.status]}
              </span>
            </div>

            {thread.lastMessage && (
              <p className="mt-1.5 truncate text-xs text-base-400">
                {thread.lastMessage.fromStaff ? 'Organização: ' : ''}
                {thread.lastMessage.body}
              </p>
            )}
            {/* O assunto so aparece quando acrescenta informacao: numa conversa
                de uma mensagem so, ele seria a repeticao literal da previa. */}
            {comoOrganizacao && !thread.subject.startsWith(thread.lastMessage?.body.slice(0, 40) ?? '') && (
              <p className="mt-1 truncate text-xs text-base-600">{thread.subject}</p>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

function placeholderDaResposta(avisoDaOrganizacao: boolean, comoOrganizacao: boolean): string {
  if (avisoDaOrganizacao) return 'Complementar o aviso (todos os times veem)...';
  if (comoOrganizacao) return 'Responder ao time...';
  return 'Escreva aqui. Perguntas sobre a sua solução não são respondidas.';
}

export function Conversa({
  threadId,
  comoOrganizacao,
  onChanged,
}: {
  threadId: string;
  comoOrganizacao: boolean;
  onChanged: () => void;
}) {
  const fetcher = useCallback(() => api.get<Thread>(`/clarifications/${threadId}`), [threadId]);

  const { data, error, reload } = usePolling(fetcher, {
    shouldRefetch: (event) =>
      event.type === 'CLARIFICATION_MESSAGE' && event.clarificationId === threadId,
    deps: [threadId],
  });

  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  const fim = useRef<HTMLDivElement>(null);

  // Rola para a mensagem mais recente sempre que a conversa muda.
  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [data?.messages.length]);

  // Abrir a conversa marca como lida; avisa a lista para atualizar o contador.
  useEffect(() => {
    if (data) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.id]);

  async function enviar(event: React.FormEvent) {
    event.preventDefault();
    const corpo = texto.trim();
    if (!corpo) return;

    setEnviando(true);
    setErroEnvio(null);
    try {
      await api.post(`/clarifications/${threadId}/messages`, { body: corpo });
      setTexto('');
      reload();
      onChanged();
    } catch (cause) {
      setErroEnvio(cause instanceof ApiError ? cause.message : 'Falha ao enviar.');
    } finally {
      setEnviando(false);
    }
  }

  async function alternarAviso() {
    if (!data) return;
    await api.post(`/clarifications/${threadId}/broadcast`, { broadcast: !data.broadcast });
    reload();
    onChanged();
  }

  async function encerrar() {
    await api.post(`/clarifications/${threadId}/close`);
    reload();
    onChanged();
  }

  if (error) return <ErrorBox message={error} />;
  if (!data) {
    return (
      <Card>
        <Empty>Carregando conversa...</Empty>
      </Card>
    );
  }

  const encerrada = data.status === 'CLOSED';
  const podeEscrever = data.canReply;
  // Aviso geral criado pela organizacao: nao ha time do outro lado.
  const avisoDaOrganizacao = comoOrganizacao && !data.team?.id;

  return (
    <div className="card flex h-full flex-col">
      <header className="border-b border-base-800 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">
            {comoOrganizacao ? (data.team?.name ?? 'Aviso da organização') : data.subject}
          </h2>
          {data.problem && (
            <span className="chip bg-base-800 text-base-200">
              Problema {data.problem.letter} - {data.problem.name}
            </span>
          )}
          {data.broadcast && <span className="chip bg-accent/15 text-accent">aviso para todos</span>}
          {encerrada && <span className="chip bg-base-800 text-base-400">encerrada</span>}
        </div>

        {comoOrganizacao && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!avisoDaOrganizacao && (
              <button
                type="button"
                className="btn-ghost !py-1 !text-xs"
                onClick={() => void alternarAviso()}
                title={
                  data.broadcast
                    ? 'Volta a ser visível apenas para o time que perguntou'
                    : 'Todos os times passam a ver esta conversa, sem saber qual time perguntou'
                }
              >
                {data.broadcast ? 'Tornar privada de novo' : 'Publicar como aviso para todos'}
              </button>
            )}
            {!encerrada && !avisoDaOrganizacao && (
              <button type="button" className="btn-ghost !py-1 !text-xs" onClick={() => void encerrar()}>
                Encerrar conversa
              </button>
            )}
            {!data.broadcast && !avisoDaOrganizacao && (
              <span className="text-[11px] text-base-600">
                Conversa privada com este time.
              </span>
            )}
          </div>
        )}
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {data.messages.map((mensagem) => {
          // Alinhado a direita = escrito por quem esta olhando a tela.
          const minha = comoOrganizacao ? mensagem.fromStaff : !mensagem.fromStaff;
          return (
            <div key={mensagem.id} className={`flex ${minha ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[80%] animate-slide-up px-4 py-2.5 ${
                  mensagem.fromStaff
                    ? 'bg-accent/15 ring-1 ring-inset ring-accent/25'
                    : 'bg-base-800'
                }`}
              >
                <div className="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-wide text-base-400">
                  <span>{mensagem.fromStaff ? 'Organização' : (mensagem.author ?? 'Time')}</span>
                  <span className="font-mono">{clock(mensagem.contestSeconds)}</span>
                  <span title={new Date(mensagem.createdAt).toLocaleString('pt-BR')}>
                    {relativeTime(mensagem.createdAt)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm">{mensagem.body}</p>
              </div>
            </div>
          );
        })}
        <div ref={fim} />
      </div>

      <form onSubmit={enviar} className="border-t border-base-800 p-4">
        {erroEnvio && (
          <div className="mb-2">
            <ErrorBox message={erroEnvio} />
          </div>
        )}

        {!podeEscrever ? (
          <p className="text-center text-xs text-base-400">
            {encerrada
              ? 'A organização encerrou esta conversa. Abra uma nova se ainda tiver dúvida.'
              : 'Este é um aviso da organização para todos os times. Abra uma dúvida se precisar perguntar algo.'}
          </p>
        ) : (
          <div className="flex items-end gap-2">
            <textarea
              className="input min-h-[2.75rem] resize-none"
              rows={2}
              placeholder={placeholderDaResposta(avisoDaOrganizacao, comoOrganizacao)}
              value={texto}
              onChange={(event) => setTexto(event.target.value)}
              onKeyDown={(event) => {
                // Enter envia; Shift+Enter quebra linha.
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void enviar(event as unknown as React.FormEvent);
                }
              }}
              maxLength={4000}
            />
            <button type="submit" className="btn-primary shrink-0" disabled={enviando || !texto.trim()}>
              {enviando && <Spinner />}
              Enviar
            </button>
          </div>
        )}
      </form>
    </div>
  );
}


export interface TimeDestinatario {
  id: string;
  name: string;
  institution?: string | null;
  room?: string | null;
  seat?: string | null;
}

/**
 * A organizacao inicia uma mensagem, para todos ou para um time so -- e a
 * mesma decisao na cabeca de quem escreve, entao e a mesma tela.
 *
 * Mensagem para um time vira conversa privada normal, com resposta: sem isso o
 * aviso seria um beco sem saida.
 */
export function NovaMensagemDaOrganizacao({
  times,
  problemas,
  onEnviada,
}: {
  times: TimeDestinatario[];
  problemas: Array<{ id: string; letter: string; name: string }>;
  onEnviada: (clarificationId: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [destino, setDestino] = useState('');
  const [problemId, setProblemId] = useState('');
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const paraTodos = destino === '';

  async function enviar(event: React.FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const criada = await api.post<{ id: string }>('/clarifications/announce', {
        teamId: destino || null,
        problemId: problemId || null,
        message: texto.trim(),
      });
      setTexto('');
      setProblemId('');
      // Zera o destinatario tambem. Sem isso, abrir o formulario de novo
      // manteria o time anterior selecionado, e um aviso que era para todos
      // sairia calado para um time so.
      setDestino('');
      setAberto(false);
      onEnviada(criada.id);
    } catch (cause) {
      setErro(cause instanceof ApiError ? cause.message : 'Falha ao enviar.');
    } finally {
      setEnviando(false);
    }
  }

  if (!aberto) {
    return (
      <button
        type="button"
        className="btn-primary"
        onClick={() => {
          // Sempre comeca do estado conhecido: aviso para todos, sem problema.
          setDestino('');
          setProblemId('');
          setErro(null);
          setAberto(true);
        }}
      >
        + Nova mensagem
      </button>
    );
  }

  return (
    <form onSubmit={enviar} className="card space-y-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Para quem</span>
          <select
            className="input"
            value={destino}
            onChange={(event) => setDestino(event.target.value)}
          >
            <option value="">Todos os times (aviso geral)</option>
            {times.map((time) => (
              <option key={time.id} value={time.id}>
                {time.name}
                {time.room || time.seat
                  ? ` - ${[time.room, time.seat].filter(Boolean).join(' / ')}`
                  : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label">Problema (opcional)</span>
          <select
            className="input"
            value={problemId}
            onChange={(event) => setProblemId(event.target.value)}
          >
            <option value="">Não e sobre um problema específico</option>
            {problemas.map((problema) => (
              <option key={problema.id} value={problema.id}>
                {problema.letter} - {problema.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <textarea
        className="input min-h-[5rem]"
        placeholder={
          paraTodos
            ? 'Aviso que todos os times vão ler.'
            : 'Mensagem privada para este time. Ele pode responder.'
        }
        value={texto}
        onChange={(event) => setTexto(event.target.value)}
        maxLength={4000}
        required
        autoFocus
      />

      <p className="text-xs text-base-400">
        {paraTodos
          ? 'Todos os times recebem. Ninguém responde num aviso geral.'
          : 'Apenas este time recebe, e ele pode responder na mesma conversa.'}
      </p>

      {erro && <ErrorBox message={erro} />}

      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={enviando || texto.trim().length < 3}>
          {enviando && <Spinner />}
          {paraTodos
            ? 'Enviar a todos'
            : `Enviar para ${times.find((time) => time.id === destino)?.name ?? 'o time'}`}
        </button>
        <button type="button" className="btn-ghost" onClick={() => setAberto(false)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
