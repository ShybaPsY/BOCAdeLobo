'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { clock, verdictLabel } from '@/lib/format';
import { useNotificacoes } from '@/lib/notificacoes';
import { usePolling } from '@/lib/realtime';
import { Shell } from '@/components/Shell';
import {
  Conversa,
  ListaDeDuvidas,
  NovaMensagemDaOrganizacao,
  type ThreadResumo,
  type TimeDestinatario,
} from '@/components/Duvidas';
import {
  Balloon,
  Card,
  Empty,
  ErrorBox,
  LiveDot,
  Paginacao,
  Spinner,
  Stat,
  Tabs,
  VerdictChip,
} from '@/components/ui';

interface QueueItem {
  id: string;
  number: number;
  contestSeconds: number;
  team: { id: string; name: string; institution: string | null };
  problem: { letter: string; name: string; colorHex: string; colorName: string };
  language: { name: string; code: string };
  verdict: string;
  autoVerdict: string | null;
  released: boolean;
  executionTimeMs: number | null;
  memoryKb: number | null;
  passedTests: number | null;
  totalTests: number | null;
  failedTestIndex: number | null;
  judgeHost: string | null;
  judgeMessage: string | null;
  taskState: string | null;
}

interface QueueResponse {
  contestId: string;
  stats: { queued: number; claimed: number; failed: number; oldestQueuedSeconds: number | null };
  total: number;
  page: number;
  pageSize: number;
  items: QueueItem[];
}

const MANUAL_VERDICTS = [
  'ACCEPTED',
  'WRONG_ANSWER',
  'PRESENTATION_ERROR',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
  'COMPILATION_ERROR',
  'CONTACT_STAFF',
] as const;

/**
 * Tela de julgamento.
 *
 * No modo revisao, nenhuma resposta chega ao time sem passar por aqui. O
 * desenho assume pressa: a fila fica a esquerda, o codigo a direita, e o juiz
 * confirma o veredito do autojudge com um clique ou com a tecla Enter.
 */
type Aba = 'julgamento' | 'duvidas';

interface ListaDeDuvidasResposta {
  unread: number;
  open: number;
  total: number;
  page: number;
  pageSize: number;
  items: ThreadResumo[];
}

const DUVIDAS_POR_PAGINA = 25;

export default function JuizPage() {
  const [aba, setAba] = useState<Aba>('julgamento');
  const [paginaDeDuvidas, setPaginaDeDuvidas] = useState(1);

  // A caixa de duvidas fica carregada mesmo na aba de julgamento: o professor
  // precisa ver que chegou pergunta sem trocar de tela para descobrir.
  const duvidas = usePolling(
    () =>
      api.get<ListaDeDuvidasResposta>(
        `/clarifications?page=${paginaDeDuvidas}&pageSize=${DUVIDAS_POR_PAGINA}`,
      ),
    {
      shouldRefetch: (event) => event.type === 'CLARIFICATION_MESSAGE',
      deps: [paginaDeDuvidas],
    },
  );

  // Som e aviso do sistema vem da central de notificacoes, que escuta os
  // eventos em qualquer tela; aqui fica so o interruptor, no lugar onde o
  // professor de plantao espera encontra-lo.
  const { som, definirSom } = useNotificacoes();

  return (
    <Shell allow={['ADMIN', 'JUDGE']} wide>
      <Tabs
        tabs={[
          { id: 'julgamento' as Aba, label: 'Julgamento' },
          { id: 'duvidas' as Aba, label: 'Dúvidas dos times', badge: duvidas.data?.unread ?? 0 },
        ]}
        active={aba}
        onChange={setAba}
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs text-base-400">
          <input
            type="checkbox"
            className="accent-accent"
            checked={som}
            onChange={(event) => definirSom(event.target.checked)}
          />
          Avisar com som
        </label>
      </Tabs>

      {aba === 'julgamento' ? (
        <PainelDeJulgamento />
      ) : (
        <PainelDeDuvidas
          threads={duvidas.data?.items ?? []}
          abertas={duvidas.data?.open ?? 0}
          total={duvidas.data?.total ?? 0}
          pagina={duvidas.data?.page ?? 1}
          porPagina={duvidas.data?.pageSize ?? DUVIDAS_POR_PAGINA}
          onPagina={setPaginaDeDuvidas}
          live={duvidas.live}
          onChanged={duvidas.reload}
        />
      )}
    </Shell>
  );
}

/**
 * Duvidas dos times, em conversa.
 *
 * Os professores costumam ficar numa sala separada dos times, entao esta tela
 * e o unico canal entre os dois lados durante a prova.
 */
function PainelDeDuvidas({
  threads,
  abertas,
  total,
  pagina,
  porPagina,
  onPagina,
  live,
  onChanged,
}: {
  threads: ThreadResumo[];
  /** Contado no servidor: com paginacao, somar a pagina daria numero errado. */
  abertas: number;
  total: number;
  pagina: number;
  porPagina: number;
  onPagina: (pagina: number) => void;
  live: boolean;
  onChanged: () => void;
}) {
  const [selecionada, setSelecionada] = useState<string | null>(null);

  // Lista de times para escolher o destinatario de uma mensagem direcionada.
  const contest = usePolling(
    () => api.get<{ id: string }>('/contests/current'),
    { intervalMs: 300_000, shouldRefetch: (event) => event.type === 'CONTEST_UPDATED' },
  );
  const times = usePolling(
    async () => {
      const atual = contest.data;
      if (!atual) return { items: [] as TimeDestinatario[] };
      const resposta = await api.get<{
        items: Array<{
          userId: string;
          teamName: string;
          institution: string | null;
          room: string | null;
          seat: string | null;
        }>;
      }>(`/contests/${atual.id}/teams`);
      return {
        items: resposta.items.map((time) => ({
          id: time.userId,
          name: time.teamName,
          institution: time.institution,
          room: time.room,
          seat: time.seat,
        })),
      };
    },
    { intervalMs: 300_000, shouldRefetch: () => false, deps: [contest.data?.id] },
  );
  const problemas = usePolling(
    () => api.get<{ items: Array<{ id: string; letter: string; name: string }> }>('/problems'),
    { intervalMs: 300_000, shouldRefetch: () => false },
  );

  /**
   * Abre sozinho a conversa que precisa de atencao, nesta ordem:
   * a mais antiga sem resposta, depois a mais recente com mensagem nao lida,
   * depois a conversa de time mais recente.
   *
   * Avisos gerais ficam por ultimo de proposito: eles nao esperam resposta de
   * ninguem, e abrir um deles esconderia o time que esta esperando.
   */
  useEffect(() => {
    if (selecionada) return;
    if (threads.length === 0) return;

    const deTime = threads.filter((thread) => thread.team?.id);
    const escolhida =
      [...deTime].reverse().find((thread) => thread.status === 'OPEN') ??
      deTime.find((thread) => thread.unread) ??
      deTime[0] ??
      threads[0];

    if (escolhida) setSelecionada(escolhida.id);
  }, [threads, selecionada]);

  return (
    <div className="space-y-3">
      <NovaMensagemDaOrganizacao
        times={times.data?.items ?? []}
        problemas={problemas.data?.items ?? []}
        onEnviada={(id) => {
          onChanged();
          setSelecionada(id);
        }}
      />

      <div className="flex flex-wrap items-center gap-6">
        <Stat label="Aguardando resposta" value={abertas} tone={abertas > 0 ? 'wait' : 'neutral'} />
        <Stat label="Conversas" value={total} />
        <div className="ml-auto">
          <LiveDot live={live} />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[24rem_1fr]">
        <div className="card max-h-[calc(100vh-16rem)] overflow-y-auto">
          <ListaDeDuvidas
            threads={threads}
            selectedId={selecionada}
            onSelect={setSelecionada}
            comoOrganizacao
          />
          {total > porPagina && (
            <div className="sticky bottom-0 border-t border-base-800 bg-base-900 px-4 pb-3">
              <Paginacao
                page={pagina}
                pageSize={porPagina}
                total={total}
                onChange={onPagina}
                rotulo="conversas"
              />
            </div>
          )}
        </div>

        <div className="h-[calc(100vh-16rem)]">
          {selecionada ? (
            <Conversa threadId={selecionada} comoOrganizacao onChanged={onChanged} />
          ) : (
            <Card>
              <Empty>Escolha uma conversa para responder.</Empty>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

const POR_PAGINA_NA_FILA = 40;

function PainelDeJulgamento() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [includeReleased, setIncludeReleased] = useState(false);
  const [pagina, setPagina] = useState(1);

  // Ao ligar o "mostrar liberadas" a lista muda de tamanho; ficar na pagina 7
  // de uma lista que agora tem 3 mostraria uma tela vazia sem explicacao.
  useEffect(() => setPagina(1), [includeReleased]);

  const fetcher = useCallback(
    () =>
      api.get<QueueResponse>(
        `/judging/queue?includeReleased=${includeReleased}&page=${pagina}&pageSize=${POR_PAGINA_NA_FILA}`,
      ),
    [includeReleased, pagina],
  );

  const queue = usePolling(fetcher, {
    shouldRefetch: (event) =>
      event.type === 'SUBMISSION_UPDATED' || event.type === 'SUBMISSION_CREATED',
    deps: [includeReleased, pagina],
  });

  const items = queue.data?.items ?? [];
  const selected = items.find((item) => item.id === selectedId) ?? null;

  // Seleciona automaticamente a primeira da fila quando nada esta aberto.
  useEffect(() => {
    if (!selectedId && items.length > 0) setSelectedId(items[0]!.id);
  }, [items, selectedId]);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <QueueStats stats={queue.data?.stats} />
        <label className="flex cursor-pointer items-center gap-2 text-xs text-base-400">
          <input
            type="checkbox"
            checked={includeReleased}
            onChange={(event) => setIncludeReleased(event.target.checked)}
            className="accent-accent"
          />
          Mostrar também as já liberadas
        </label>
        <div className="ml-auto">
          <LiveDot live={queue.live} />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[26rem_1fr]">
        <div className="card max-h-[calc(100vh-14rem)] overflow-y-auto">
          {items.length === 0 ? (
            <Empty>
              {queue.loading ? 'Carregando...' : 'Nada aguardando julgamento. Fila limpa.'}
            </Empty>
          ) : (
            <ul className="divide-y divide-base-800">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      selectedId === item.id ? 'bg-accent/10' : 'hover:bg-base-850'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-base-400">#{item.number}</span>
                      <Balloon
                        colorHex={item.problem.colorHex}
                        letter={item.problem.letter}
                        size="sm"
                      />
                      <span className="flex-1 truncate text-sm font-medium">{item.team.name}</span>
                      <span className="font-mono text-xs text-base-400">
                        {clock(item.contestSeconds)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="text-xs text-base-400">{item.language.name}</span>
                      {item.autoVerdict ? (
                        <VerdictChip verdict={item.autoVerdict} short />
                      ) : (
                        <span className="chip bg-base-800 text-base-400">
                          {item.taskState === 'CLAIMED' ? 'julgando' : 'na fila'}
                        </span>
                      )}
                      {item.released && (
                        <span className="chip bg-ok/15 text-ok">liberada</span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {(queue.data?.total ?? 0) > POR_PAGINA_NA_FILA && (
            <div className="sticky bottom-0 border-t border-base-800 bg-base-900 px-4 pb-3">
              <Paginacao
                page={queue.data?.page ?? 1}
                pageSize={queue.data?.pageSize ?? POR_PAGINA_NA_FILA}
                total={queue.data?.total ?? 0}
                onChange={setPagina}
                rotulo="submissoes"
              />
            </div>
          )}
        </div>

        {selected ? (
          <SubmissionReview
            key={selected.id}
            item={selected}
            onDone={() => {
              queue.reload();
              setSelectedId(null);
            }}
          />
        ) : (
          <Card>
            <Empty>Escolha uma submissão na fila para revisar.</Empty>
          </Card>
        )}
      </div>
    </>
  );
}

function QueueStats({ stats }: { stats?: QueueResponse['stats'] }) {
  if (!stats) return null;
  return (
    <div className="flex items-center gap-4 text-xs">
      <Stat label="Na fila" value={stats.queued} tone={stats.queued > 20 ? 'wait' : 'neutral'} />
      <Stat label="Julgando" value={stats.claimed} tone="neutral" />
      <Stat label="Falharam" value={stats.failed} tone={stats.failed > 0 ? 'fail' : 'neutral'} />
      {stats.oldestQueuedSeconds !== null && stats.oldestQueuedSeconds > 120 && (
        <span className="chip bg-wait/15 text-wait">
          Mais antiga esperando há {Math.floor(stats.oldestQueuedSeconds / 60)} min
        </span>
      )}
    </div>
  );
}

function SubmissionReview({ item, onDone }: { item: QueueItem; onDone: () => void }) {
  const [source, setSource] = useState<{ content: string; fileName: string } | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ content: string; fileName: string }>(`/judging/${item.id}/source`)
      .then((data) => {
        if (!cancelled) setSource(data);
      })
      .catch((cause: Error) => {
        // Mostra o motivo real (ex.: arquivo ausente no volume) em vez de um
        // texto generico: o juiz precisa saber se o problema e dele ou da infra.
        if (!cancelled) {
          setSource({
            content: `Não foi possível carregar o fonte.\n\n${
              cause instanceof ApiError ? cause.message : cause.message
            }`,
            fileName: '',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [item.id]);

  const decide = useCallback(
    async (verdict: string, release = true) => {
      setBusy(true);
      setError(null);
      try {
        await api.post(`/judging/${item.id}/decision`, {
          verdict,
          judgeComment: comment.trim() || null,
          release,
        });
        onDone();
      } catch (cause) {
        setError(cause instanceof ApiError ? cause.message : 'Falha ao registrar o veredito.');
      } finally {
        setBusy(false);
      }
    },
    [item.id, comment, onDone],
  );

  // Enter confirma o veredito sugerido pelo autojudge: e o caminho usado em
  // 95% dos casos e o que mantem a fila andando durante a prova.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') return;
      if (event.key === 'Enter' && item.autoVerdict && item.autoVerdict !== 'JUDGING_ERROR') {
        event.preventDefault();
        void decide(item.autoVerdict);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item.autoVerdict, decide]);

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start gap-4">
          <Balloon colorHex={item.problem.colorHex} letter={item.problem.letter} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold leading-tight">
              Run #{item.number} - {item.problem.name}
            </h2>
            <p className="text-sm text-base-400">
              {item.team.name}
              {item.team.institution ? ` - ${item.team.institution}` : ''} - {item.language.name} -
              enviada aos {clock(item.contestSeconds)}
            </p>
          </div>

          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wide text-base-400">Autojudge</div>
            {item.autoVerdict ? (
              <VerdictChip verdict={item.autoVerdict} />
            ) : (
              <span className="chip bg-base-800 text-base-400">
                <Spinner /> aguardando
              </span>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <Metric label="Tempo" value={item.executionTimeMs !== null ? `${item.executionTimeMs} ms` : '-'} />
          <Metric
            label="Memória"
            value={item.memoryKb !== null ? `${Math.round(item.memoryKb / 1024)} MB` : '-'}
          />
          <Metric
            label="Casos"
            value={
              item.totalTests !== null ? `${item.passedTests ?? 0} de ${item.totalTests}` : '-'
            }
          />
          <Metric
            label="Falhou no caso"
            value={item.failedTestIndex !== null ? String(item.failedTestIndex + 1) : '-'}
          />
        </dl>

        {item.judgeMessage && (
          <p className="mt-3 border-l-2 border-accent bg-base-900/60 px-3 py-2 text-xs text-base-200">
            {item.judgeMessage}
            {item.judgeHost ? ` (${item.judgeHost})` : ''}
          </p>
        )}

        {item.autoVerdict === 'JUDGING_ERROR' && (
          <div className="mt-3 border-l-2 border-fail bg-fail/10 px-4 py-2.5 text-sm text-fail">
            O autojudge não conseguiu julgar esta submissão. Verifique os casos de teste e o
            estado dos autojudges antes de decidir manualmente.
          </div>
        )}
      </Card>

      <Card
        title={source?.fileName ? `Código-fonte - ${source.fileName}` : 'Código-fonte'}
        action={
          <a
            href={`/api/submissions/${item.id}/source`}
            className="text-xs text-base-400 hover:text-accent"
          >
            Baixar
          </a>
        }
      >
        <pre className="max-h-[38vh] overflow-auto bg-base-950 p-4 font-mono text-xs leading-relaxed">
          {source ? withLineNumbers(source.content) : 'Carregando...'}
        </pre>
      </Card>

      <Card title="Decisão">
        <textarea
          className="input mb-3 min-h-[3.5rem]"
          placeholder="Observação para o time (opcional). Aparece junto com o veredito."
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          maxLength={4000}
        />

        {error && <div className="mb-3"><ErrorBox message={error} /></div>}

        {item.autoVerdict && item.autoVerdict !== 'JUDGING_ERROR' && (
          <button
            type="button"
            className={item.autoVerdict === 'ACCEPTED' ? 'btn-ok mb-3 w-full' : 'btn-primary mb-3 w-full'}
            disabled={busy}
            onClick={() => void decide(item.autoVerdict!)}
          >
            {busy && <Spinner />}
            Confirmar &quot;{verdictLabel(item.autoVerdict)}&quot; e liberar para o time (Enter)
          </button>
        )}

        <div className="flex flex-wrap gap-2">
          {MANUAL_VERDICTS.filter((verdict) => verdict !== item.autoVerdict).map((verdict) => (
            <button
              key={verdict}
              type="button"
              className="btn-ghost !px-3 !py-1.5 !text-xs"
              disabled={busy}
              onClick={() => void decide(verdict)}
            >
              {verdictLabel(verdict)}
            </button>
          ))}
        </div>

        <p className="mt-3 text-xs text-base-400">
          O veredito é enviado ao time imediatamente e registrado na trilha de auditoria com o seu
          usuário.
        </p>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-base-800 bg-base-850/40 px-3 py-2">
      <dt className="text-[10px] uppercase tracking-wide text-base-400">{label}</dt>
      <dd className="font-mono text-sm font-semibold">{value}</dd>
    </div>
  );
}

/** Numera as linhas: o juiz precisa citar "linha 23" ao discutir com a equipe. */
function withLineNumbers(content: string): string {
  const lines = content.split('\n');
  const width = String(lines.length).length;
  return lines
    .map((line, index) => `${String(index + 1).padStart(width, ' ')}  ${line}`)
    .join('\n');
}
