'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { bytes, clock, relativeTime } from '@/lib/format';
import { usePolling } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import { Shell } from '@/components/Shell';
import { useCelebration } from '@/components/Scoreboard';
import { Conversa, ListaDeDuvidas, type ThreadResumo } from '@/components/Duvidas';
import {
  Balloon,
  Card,
  Empty,
  ErrorBox,
  LiveDot,
  Paginacao,
  Spinner,
  SuccessBox,
  Tabs,
  VerdictChip,
} from '@/components/ui';

interface Problem {
  id: string;
  letter: string;
  name: string;
  colorName: string;
  colorHex: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  hasStatement: boolean;
}

interface Language {
  id: string;
  code: string;
  name: string;
  extensions: string[];
  detectedVersion: string | null;
}

interface Submission {
  id: string;
  number: number;
  contestSeconds: number;
  submittedAt: string;
  problem: { letter: string; name: string; colorHex: string; colorName: string };
  language: { name: string; code: string };
  verdict: string;
  released: boolean;
  executionTimeMs: number | null;
  judgeComment: string | null;
  compileOutput: string | null;
}

interface BalloonItem {
  id: string;
  status: string;
  firstToSolve: boolean;
  problem: { letter: string; colorName: string; colorHex: string };
}

type Tab = 'submeter' | 'submissoes' | 'esclarecimentos' | 'impressao';

export default function TimePage() {
  const [tab, setTab] = useState<Tab>('submeter');

  const problems = usePolling(() => api.get<{ items: Problem[] }>('/problems'), {
    intervalMs: 120_000,
    shouldRefetch: (event) => event.type === 'CONTEST_UPDATED',
  });
  const languages = usePolling(() => api.get<{ items: Language[] }>('/languages'), {
    intervalMs: 300_000,
    shouldRefetch: () => false,
  });
  const submissions = usePolling(
    () => api.get<{ items: Submission[] }>('/submissions?pageSize=200'),
    {
      shouldRefetch: (event) =>
        event.type === 'SUBMISSION_UPDATED' || event.type === 'SUBMISSION_CREATED',
    },
  );
  const clarifications = usePolling(
    () => api.get<{ unread: number; items: ThreadResumo[] }>('/clarifications?pageSize=200'),
    { shouldRefetch: (event) => event.type === 'CLARIFICATION_MESSAGE' },
  );
  const balloons = usePolling(() => api.get<{ items: BalloonItem[] }>('/balloons/mine'), {
    shouldRefetch: (event) =>
      event.type === 'BALLOON_CREATED' || event.type === 'BALLOON_UPDATED',
  });

  // Confete quando um veredito ACEITO chega para o proprio time.
  const acceptedCount = (submissions.data?.items ?? []).filter(
    (item) => item.verdict === 'ACCEPTED',
  ).length;
  const previousAccepted = useRef<number | null>(null);
  const [celebrate, setCelebrate] = useState(0);
  useEffect(() => {
    if (previousAccepted.current !== null && acceptedCount > previousAccepted.current) {
      setCelebrate((value) => value + 1);
    }
    previousAccepted.current = acceptedCount;
  }, [acceptedCount]);
  useCelebration(celebrate || null);

  const unreadClarifications = clarifications.data?.unread ?? 0;

  const tabs: Array<{ id: Tab; label: string; badge?: number }> = [
    { id: 'submeter', label: 'Submeter' },
    { id: 'submissoes', label: 'Minhas submissões', badge: submissions.data?.items.length },
    { id: 'esclarecimentos', label: 'Dúvidas', badge: unreadClarifications },
    { id: 'impressao', label: 'Impressão' },
  ];

  return (
    <Shell allow={['TEAM']}>
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Tabs tabs={tabs} active={tab} onChange={setTab}>
            <LiveDot live={submissions.live} />
          </Tabs>

          {tab === 'submeter' && (
            <SubmitPanel
              problems={problems.data?.items ?? []}
              languages={languages.data?.items ?? []}
              onSubmitted={() => {
                submissions.reload();
                setTab('submissoes');
              }}
            />
          )}

          {tab === 'submissoes' && (
            <SubmissionList items={submissions.data?.items ?? []} loading={submissions.loading} />
          )}

          {tab === 'esclarecimentos' && (
            <PainelDeDuvidas
              threads={clarifications.data?.items ?? []}
              problems={problems.data?.items ?? []}
              onChanged={clarifications.reload}
            />
          )}

          {tab === 'impressao' && <PrintPanel />}
        </div>

        <aside className="space-y-6">
          <BalloonsCard items={balloons.data?.items ?? []} />
          <ProblemsCard problems={problems.data?.items ?? []} submissions={submissions.data?.items ?? []} />
        </aside>
      </div>
    </Shell>
  );
}

function SubmitPanel({
  problems,
  languages,
  onSubmitted,
}: {
  problems: Problem[];
  languages: Language[];
  onSubmitted: () => void;
}) {
  const { contest } = useSession();
  const [problemId, setProblemId] = useState('');
  const [languageId, setLanguageId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const language = languages.find((item) => item.id === languageId);
  const problem = problems.find((item) => item.id === problemId);

  // Adivinha a linguagem pela extensao do arquivo: um passo a menos sob pressao.
  useEffect(() => {
    if (!file || languageId) return;
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!extension) return;
    const guess = languages.find((item) => item.extensions.includes(extension));
    if (guess) setLanguageId(guess.id);
  }, [file, languageId, languages]);

  const extensionMismatch =
    file && language && !language.extensions.includes(file.name.split('.').pop()?.toLowerCase() ?? '');

  async function send() {
    if (!file || !problemId || !languageId) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    const form = new FormData();
    form.append('problemId', problemId);
    form.append('languageId', languageId);
    form.append('file', file);

    try {
      const response = await api.upload<{ number: number }>('/submissions', form);
      setSuccess(
        `Submissão #${response.number} recebida para o problema ${problem?.letter}. Acompanhe em "Minhas submissões".`,
      );
      setFile(null);
      setConfirming(false);
      if (fileInput.current) fileInput.current.value = '';
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao enviar.');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  const running = contest?.status.phase === 'RUNNING' || contest?.status.phase === 'FROZEN';
  const pausada = contest?.status.phase === 'PAUSED';

  return (
    <Card title="Enviar solução">
      {!running && (
        <div
          className={`mb-4 border-l-2 px-4 py-2.5 text-sm ${
            pausada ? 'border-fail bg-fail/10 text-fail' : 'border-wait bg-wait/10 text-wait'
          }`}
        >
          {/* Durante a pausa a mensagem NAO pode ser "a competicao terminou":
              o time leria isso no meio de um alarme e entraria em panico. */}
          {pausada
            ? 'A competição está pausada. O envio reabre assim que a organização retomar.'
            : contest?.status.phase === 'BEFORE'
              ? 'A competição ainda não começou. O envio abre no horário de início.'
              : 'A competição terminou. Não e mais possível enviar soluções.'}
        </div>
      )}

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          // Confirmacao explicita: enviar o arquivo errado custa 20 minutos.
          setConfirming(true);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="problema">
              Problema
            </label>
            <select
              id="problema"
              className="input"
              value={problemId}
              onChange={(event) => setProblemId(event.target.value)}
              required
              disabled={!running}
            >
              <option value="">Escolha o problema</option>
              {problems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.letter} - {item.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="linguagem">
              Linguagem
            </label>
            <select
              id="linguagem"
              className="input"
              value={languageId}
              onChange={(event) => setLanguageId(event.target.value)}
              required
              disabled={!running}
            >
              <option value="">Escolha a linguagem</option>
              {languages.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.extensions.map((ext) => `.${ext}`).join(', ')})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="arquivo">
            Arquivo com o código-fonte
          </label>
          <input
            id="arquivo"
            ref={fileInput}
            type="file"
            className="input file:mr-3 file:rounded-sm file:border-0 file:bg-base-700 file:px-3 file:py-1 file:text-sm file:text-base-100"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            required
            disabled={!running}
          />
          {file && (
            <p className="mt-2 text-xs text-base-400">
              {file.name} - {bytes(file.size)}
            </p>
          )}
          {extensionMismatch && (
            <p className="mt-2 text-xs text-fail">
              A extensão do arquivo não corresponde a {language?.name}. Esperado:{' '}
              {language?.extensions.map((ext) => `.${ext}`).join(', ')}.
            </p>
          )}
        </div>

        {problem && (
          <div className="flex items-center gap-3 border border-base-800 bg-base-850/50 px-4 py-3 text-xs text-base-400">
            <Balloon colorHex={problem.colorHex} letter={problem.letter} size="sm" />
            <span>
              Limite de tempo: <strong className="text-base-200">{problem.timeLimitMs} ms</strong>
              {' - '}
              Memória: <strong className="text-base-200">{problem.memoryLimitMb} MB</strong>
              {' - '}
              Balão: <strong className="text-base-200">{problem.colorName}</strong>
            </span>
          </div>
        )}

        {error && <ErrorBox message={error} />}
        {success && <SuccessBox>{success}</SuccessBox>}

        <button
          type="submit"
          className="btn-primary"
          disabled={!running || submitting || !file || !problemId || !languageId}
        >
          {submitting && <Spinner />}
          Enviar solução
        </button>
      </form>

      {confirming && problem && language && file && (
        <ConfirmDialog
          onCancel={() => setConfirming(false)}
          onConfirm={() => void send()}
          submitting={submitting}
          problem={problem}
          language={language}
          file={file}
        />
      )}
    </Card>
  );
}

function ConfirmDialog({
  onCancel,
  onConfirm,
  submitting,
  problem,
  language,
  file,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
  problem: Problem;
  language: Language;
  file: File;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="card w-full max-w-md p-6">
        <h3 className="text-lg font-bold">Confirmar envio</h3>
        <p className="mt-1 text-sm text-base-400">
          Cada tentativa incorreta custa penalidade. Confira antes de enviar.
        </p>

        <dl className="my-5 space-y-2 text-sm">
          <Row label="Problema">
            <span className="flex items-center gap-2">
              <Balloon colorHex={problem.colorHex} letter={problem.letter} size="sm" />
              {problem.name}
            </span>
          </Row>
          <Row label="Linguagem">{language.name}</Row>
          <Row label="Arquivo">
            {file.name} ({bytes(file.size)})
          </Row>
        </dl>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={submitting}>
            Voltar
          </button>
          <button type="button" className="btn-primary" onClick={onConfirm} disabled={submitting}>
            {submitting && <Spinner />}
            Confirmar envio
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-base-800 pb-2">
      <dt className="text-base-400">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

const SUBMISSOES_POR_PAGINA = 15;

/**
 * Historico do proprio time.
 *
 * A paginacao aqui e feita no navegador de proposito: as outras telas da mesma
 * pagina (o quadro de problemas, o contador de aceitas) precisam do historico
 * COMPLETO para saber o estado de cada problema. Uma equipe faz algumas dezenas
 * de envios numa prova de cinco horas, entao a lista inteira cabe numa
 * requisicao -- o que nao cabe na tela e a parede de linhas.
 */
function SubmissionList({ items, loading }: { items: Submission[]; loading: boolean }) {
  const [pagina, setPagina] = useState(1);
  const totalDePaginas = Math.max(1, Math.ceil(items.length / SUBMISSOES_POR_PAGINA));

  // Um envio novo entra no topo: voltar para a primeira pagina e o que a pessoa
  // espera, senao a submissao que ela acabou de mandar fica fora da vista.
  useEffect(() => setPagina(1), [items.length]);

  if (loading && items.length === 0) return <Card><Empty>Carregando...</Empty></Card>;
  if (items.length === 0) {
    return (
      <Card>
        <Empty>Você ainda não enviou nenhuma solução.</Empty>
      </Card>
    );
  }

  const paginaAtual = Math.min(pagina, totalDePaginas);
  const visiveis = items.slice(
    (paginaAtual - 1) * SUBMISSOES_POR_PAGINA,
    paginaAtual * SUBMISSOES_POR_PAGINA,
  );

  return (
    <Card title={`${items.length} submissão(ões)`}>
      <div className="space-y-2">
        {visiveis.map((item) => (
          <div
            key={item.id}
            className="animate-slide-up border border-base-800 bg-base-850/40 p-3"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-xs text-base-400">#{item.number}</span>
              <Balloon colorHex={item.problem.colorHex} letter={item.problem.letter} size="sm" />
              <span className="text-sm font-medium">{item.problem.name}</span>
              <span className="text-xs text-base-400">{item.language.name}</span>
              <span className="font-mono text-xs text-base-400" title={relativeTime(item.submittedAt)}>
                {clock(item.contestSeconds)}
              </span>
              <div className="ml-auto flex items-center gap-2">
                {item.executionTimeMs !== null && item.released && (
                  <span className="font-mono text-xs text-base-400">{item.executionTimeMs} ms</span>
                )}
                <VerdictChip verdict={item.verdict} />
              </div>
            </div>

            {item.judgeComment && (
              <p className="mt-2 border-l-2 border-accent bg-base-900/60 px-3 py-2 text-xs text-base-200">
                Nota do juiz: {item.judgeComment}
              </p>
            )}

            {item.compileOutput && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-base-400 hover:text-base-200">
                  Ver saída do compilador
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto bg-base-950 p-3 font-mono text-xs text-base-200">
                  {item.compileOutput}
                </pre>
              </details>
            )}
          </div>
        ))}
      </div>
      <Paginacao
        page={paginaAtual}
        pageSize={SUBMISSOES_POR_PAGINA}
        total={items.length}
        onChange={setPagina}
        rotulo="submissoes"
      />
    </Card>
  );
}

/**
 * Duvidas do time.
 *
 * A conversa e privada com a organizacao: nenhum outro time ve o que voce
 * perguntou. Avisos gerais da organizacao aparecem na mesma lista, marcados
 * como "para todos".
 */
function PainelDeDuvidas({
  threads,
  problems,
  onChanged,
}: {
  threads: ThreadResumo[];
  problems: Problem[];
  onChanged: () => void;
}) {
  const { contest } = useSession();
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [problemId, setProblemId] = useState('');
  const [pergunta, setPergunta] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  /**
   * Abre sozinho a conversa mais util: primeiro uma duvida propria com
   * resposta nova (inclusive as que a organizacao abriu para este time),
   * depois a mais recente, e so entao um aviso geral. As proprias vem antes
   * porque sao onde o time pode responder.
   */
  useEffect(() => {
    if (selecionada || threads.length === 0) return;
    const minhas = threads.filter((thread) => thread.mine);
    const escolhida =
      minhas.find((thread) => thread.unread) ??
      minhas[0] ??
      threads.find((thread) => thread.unread) ??
      threads[0];
    if (escolhida) setSelecionada(escolhida.id);
  }, [threads, selecionada]);

  async function abrirConversa(event: React.FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const criada = await api.post<{ id: string }>('/clarifications', {
        problemId: problemId || null,
        question: pergunta.trim(),
      });
      setPergunta('');
      setProblemId('');
      setAbrindo(false);
      setSelecionada(criada.id);
      onChanged();
    } catch (cause) {
      setErro(cause instanceof ApiError ? cause.message : 'Falha ao enviar a dúvida.');
    } finally {
      setEnviando(false);
    }
  }

  if (!contest?.allowClarifications) {
    return (
      <Card title="Dúvidas">
        <Empty>As dúvidas estão desativadas nesta competição.</Empty>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {abrindo ? (
        <Card title="Nova dúvida">
          <form onSubmit={abrirConversa} className="space-y-3">
            <select
              className="input"
              value={problemId}
              onChange={(event) => setProblemId(event.target.value)}
            >
              <option value="">Dúvida geral (não é sobre um problema específico)</option>
              {problems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.letter} - {item.name}
                </option>
              ))}
            </select>
            <textarea
              className="input min-h-[6rem]"
              placeholder="Descreva a dúvida sobre o enunciado. Perguntas sobre a sua solução não são respondidas."
              value={pergunta}
              onChange={(event) => setPergunta(event.target.value)}
              maxLength={4000}
              required
              autoFocus
            />
            {erro && <ErrorBox message={erro} />}
            <div className="flex gap-2">
              <button
                type="submit"
                className="btn-primary"
                disabled={enviando || pergunta.trim().length < 3}
              >
                {enviando && <Spinner />}
                Enviar dúvida
              </button>
              <button type="button" className="btn-ghost" onClick={() => setAbrindo(false)}>
                Cancelar
              </button>
            </div>
          </form>
        </Card>
      ) : (
        <button type="button" className="btn-primary" onClick={() => setAbrindo(true)}>
          + Nova dúvida
        </button>
      )}

      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <div className="card max-h-[32rem] overflow-y-auto">
          <ListaDeDuvidas
            threads={threads}
            selectedId={selecionada}
            onSelect={setSelecionada}
            comoOrganizacao={false}
          />
        </div>

        <div className="min-h-[28rem]">
          {selecionada ? (
            <Conversa
              threadId={selecionada}
              comoOrganizacao={false}
              onChanged={onChanged}
            />
          ) : (
            <Card>
              <Empty>Escolha uma conversa ao lado, ou abra uma dúvida nova.</Empty>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function PrintPanel() {
  const { contest } = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const jobs = usePolling(
    () => api.get<{ items: Array<{ id: string; fileName: string; status: string; createdAt: string }> }>('/printing?pageSize=50'),
    { shouldRefetch: (event) => event.type === 'PRINT_JOB_UPDATED' || event.type === 'PRINT_JOB_CREATED' },
  );

  if (!contest?.allowPrinting) {
    return (
      <Card title="Impressão">
        <Empty>A impressão está desativada nesta competição.</Empty>
      </Card>
    );
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    setError(null);
    setSuccess(null);
    const form = new FormData();
    form.append('file', file);
    try {
      await api.upload('/printing', form);
      setSuccess('Arquivo enviado para a fila de impressão. A equipe leva até você.');
      setFile(null);
      jobs.reload();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao enviar.');
    }
  }

  return (
    <div className="space-y-6">
      <Card title="Enviar para impressão">
        <form onSubmit={send} className="space-y-3">
          <input
            type="file"
            className="input"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            required
          />
          {error && <ErrorBox message={error} />}
          {success && <SuccessBox>{success}</SuccessBox>}
          <button type="submit" className="btn-primary" disabled={!file}>
            Enviar para impressão
          </button>
        </form>
      </Card>

      <Card title="Meus pedidos">
        {(jobs.data?.items ?? []).length === 0 ? (
          <Empty>Nenhum pedido de impressão.</Empty>
        ) : (
          <ul className="space-y-2">
            {jobs.data!.items.map((job) => (
              <li
                key={job.id}
                className="flex items-center justify-between border border-base-800 bg-base-850/40 px-3 py-2 text-sm"
              >
                <span>{job.fileName}</span>
                <span className="text-xs text-base-400">{printStatus(job.status)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function printStatus(status: string): string {
  return (
    { PENDING: 'na fila', PRINTING: 'imprimindo', DELIVERED: 'entregue', CANCELLED: 'cancelado' }[
      status
    ] ?? status
  );
}

function BalloonsCard({ items }: { items: BalloonItem[] }) {
  return (
    <Card title="Meus balões">
      {items.length === 0 ? (
        <Empty>Resolva um problema para ganhar o primeiro balão.</Empty>
      ) : (
        <div className="flex flex-wrap gap-4">
          {items.map((item) => (
            <div key={item.id} className="flex flex-col items-center gap-2">
              <Balloon
                colorHex={item.problem.colorHex}
                letter={item.problem.letter}
                size="lg"
                floating
                title={`${item.problem.colorName} - ${balloonStatus(item.status)}`}
              />
              <span className="text-[10px] text-base-400">{balloonStatus(item.status)}</span>
              {item.firstToSolve && (
                <span className="chip bg-first/20 text-first">primeiro a resolver</span>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function balloonStatus(status: string): string {
  return (
    { PENDING: 'a caminho', IN_TRANSIT: 'saiu para entrega', DELIVERED: 'entregue' }[status] ??
    status
  );
}

function ProblemsCard({
  problems,
  submissions,
}: {
  problems: Problem[];
  submissions: Submission[];
}) {
  const solved = new Set(
    submissions.filter((item) => item.verdict === 'ACCEPTED').map((item) => item.problem.letter),
  );
  const tried = new Set(submissions.map((item) => item.problem.letter));

  return (
    <Card title="Problemas">
      <ul className="space-y-2">
        {problems.map((problem) => {
          const isSolved = solved.has(problem.letter);
          return (
            <li key={problem.id} className="flex items-center gap-3">
              <Balloon colorHex={problem.colorHex} letter={problem.letter} size="sm" />
              <span className={`flex-1 truncate text-sm ${isSolved ? 'text-ok' : ''}`}>
                {problem.name}
              </span>
              {isSolved ? (
                <span className="text-ok" title="Resolvido">
                  ✓
                </span>
              ) : tried.has(problem.letter) ? (
                <span className="text-fail" title="Tentado">
                  ·
                </span>
              ) : null}
              {problem.hasStatement && (
                <a
                  href={`/api/problems/${problem.id}/statement`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-base-400 hover:text-accent"
                  title="Abrir enunciado"
                >
                  PDF
                </a>
              )}
            </li>
          );
        })}
        {problems.length === 0 && <Empty>Os problemas aparecem quando a prova começa.</Empty>}
      </ul>
    </Card>
  );
}
