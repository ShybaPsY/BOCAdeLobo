'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { bytes, clock, relativeTime } from '@/lib/format';
import { usePolling } from '@/lib/realtime';
import { useAcao, useAvisos } from '@/components/Avisos';
import { Shell } from '@/components/Shell';
import {
  Balloon,
  Card,
  Empty,
  ErrorBox,
  Paginacao,
  Spinner,
  Stat,
  SuccessBox,
  Tabs,
} from '@/components/ui';

type Tab =
  | 'competicao'
  | 'problemas'
  | 'times'
  | 'inscricoes'
  | 'linguagens'
  | 'autojudges'
  | 'backup'
  | 'auditoria';

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('competicao');

  const tabs: Array<[Tab, string]> = [
    ['competicao', 'Competição'],
    ['problemas', 'Problemas'],
    ['times', 'Times e usuários'],
    ['inscricoes', 'Inscrições'],
    ['linguagens', 'Linguagens'],
    ['autojudges', 'Autojudges'],
    ['backup', 'Backup e exportação'],
    ['auditoria', 'Auditoria'],
  ];

  return (
    <Shell allow={['ADMIN']} wide>
      <Tabs tabs={tabs.map(([id, label]) => ({ id, label }))} active={tab} onChange={setTab} />

      {tab === 'competicao' && <ContestTab />}
      {tab === 'problemas' && <ProblemsTab />}
      {tab === 'times' && <TeamsTab />}
      {tab === 'inscricoes' && <InscricoesTab />}
      {tab === 'linguagens' && <LanguagesTab />}
      {tab === 'autojudges' && <JudgeHostsTab />}
      {tab === 'backup' && <BackupTab />}
      {tab === 'auditoria' && <AuditTab />}
    </Shell>
  );
}

interface Contest {
  id: string;
  name: string;
  startsAt: string;
  durationSeconds: number;
  freezeDurationSeconds: number;
  blindDurationSeconds: number;
  penaltyMinutesPerWrongAnswer: number;
  penalizeCompilationError: boolean;
  judgingMode: 'REVIEW' | 'AUTO';
  maxSourceSizeBytes: number;
  allowClarifications: boolean;
  allowPrinting: boolean;
  scoreboardPublic: boolean;
  active: boolean;
  pausedAt: string | null;
  pausedSeconds: number;
  finishedAt: string | null;
  status: {
    phase: string;
    elapsedSeconds: number;
    remainingSeconds: number;
    paused: boolean;
    pausedForSeconds: number;
    finishedEarly: boolean;
  };
  _count: { problems: number; submissions: number; memberships: number };
}

function ContestTab() {
  const contests = usePolling(() => api.get<{ items: Contest[] }>('/contests'), {
    shouldRefetch: (event) => event.type === 'CONTEST_UPDATED',
  });
  const [editing, setEditing] = useState<Contest | null>(null);
  const [criando, setCriando] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(contest: Contest, changes: Record<string, unknown>) {
    setError(null);
    setMessage(null);
    try {
      await api.put(`/contests/${contest.id}`, changes);
      setMessage('Competição atualizada.');
      contests.reload();
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao salvar.');
    }
  }

  async function recalculate(contest: Contest) {
    if (
      !window.confirm(
        'Recalcular o tempo de todas as submissões a partir do horário de início atual?\n\n' +
          'Use isto quando a prova começou atrasada e você corrigiu o horário. O placar muda.',
      )
    ) {
      return;
    }
    const response = await api.post<{ updated: number }>(
      `/contests/${contest.id}/recalculate-times`,
    );
    setMessage(`${response.updated} submissões recalculadas.`);
    contests.reload();
  }

  const lista = contests.data?.items ?? [];

  return (
    <div className="space-y-4">
      {/* Criar competicao fica no topo e a direita: e a acao que comeca tudo, e
          quem procura por ela chegou agora na tela. Empurrada para o fim da
          lista, ficava atras de quantas competicoes ja existissem. */}
      <div className="flex flex-wrap items-center gap-3">
        <p className="eyebrow">
          {lista.length === 1 ? '1 competição' : `${lista.length} competições`}
        </p>
        <button
          type="button"
          className="btn-ghost ml-auto !py-1.5 !text-xs"
          onClick={() => setCriando((valor) => !valor)}
        >
          {criando ? 'Cancelar' : '+ Nova competição'}
        </button>
      </div>

      {criando && (
        <NewContestCard
          onCreated={() => {
            contests.reload();
            setCriando(false);
          }}
          onCancel={() => setCriando(false)}
        />
      )}

      {message && <SuccessBox>{message}</SuccessBox>}
      {error && <ErrorBox message={error} />}

      {lista.map((contest) => (
        <Card
          key={contest.id}
          title={
            <span className="flex items-center gap-2 text-base-100">
              {contest.name}
              {contest.active && <span className="chip bg-ok/15 text-ok">ativa</span>}
            </span>
          }
          action={
            <div className="flex gap-2">
              {contest.active && contest.status.phase !== 'ENDED' && (
                <BotaoDePausa contest={contest} onChanged={contests.reload} onError={setError} />
              )}
              {contest.active && (
                <BotaoDeEncerramento contest={contest} onChanged={contests.reload} />
              )}
              <button
                type="button"
                className="btn-ghost !py-1.5 !text-xs"
                onClick={() => void save(contest, { active: !contest.active })}
                title={
                  contest.active
                    ? 'Sai do ar para os times, mas não apaga nada'
                    : 'Passa a ser a competição que as telas abrem'
                }
              >
                {contest.active ? 'Desativar' : 'Tornar ativa'}
              </button>
              <button
                type="button"
                className="btn-ghost !py-1.5 !text-xs"
                onClick={() => setEditing(editing?.id === contest.id ? null : contest)}
              >
                {editing?.id === contest.id ? 'Fechar' : 'Editar'}
              </button>
              <BotaoDeExclusao contest={contest} onDeleted={contests.reload} />
            </div>
          }
        >
          {contest.status.finishedEarly && (
            <div className="mb-4 border-l-2 border-base-600 bg-base-850 px-4 py-2.5 text-sm text-base-200">
              Encerrada antes da hora em{' '}
              {contest.finishedAt ? new Date(contest.finishedAt).toLocaleString('pt-BR') : '-'}. Os
              times não conseguem mais enviar; o placar continua como ficou.
            </div>
          )}

          {contest.status.paused && (
            <div className="mb-4 border-l-2 border-fail bg-fail/10 px-4 py-2.5 text-sm text-fail">
              Pausada há {clock(contest.status.pausedForSeconds)}. O cronômetro está parado para
              todos e nenhuma submissão é aceita.
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Field label="Início" value={new Date(contest.startsAt).toLocaleString('pt-BR')} />
            <Field label="Duração" value={clock(contest.durationSeconds)} />
            <Field
              label="Congelamento"
              value={
                contest.freezeDurationSeconds > 0
                  ? `${contest.freezeDurationSeconds / 60} min antes do fim`
                  : 'desligado'
              }
            />
            <Field label="Penalidade" value={`${contest.penaltyMinutesPerWrongAnswer} min`} />
            <Field
              label="Julgamento"
              value={contest.judgingMode === 'REVIEW' ? 'Revisão do juiz' : 'Automático'}
            />
            <Field label="Problemas" value={String(contest._count.problems)} />
            <Field label="Times" value={String(contest._count.memberships)} />
            <Field label="Submissões" value={String(contest._count.submissions)} />
            {contest.pausedSeconds > 0 && (
              <Field label="Tempo pausado" value={clock(contest.pausedSeconds)} />
            )}
          </dl>

          {editing?.id === contest.id && (
            <ContestForm
              contest={contest}
              onSave={(changes) => void save(contest, changes)}
              onRecalculate={() => void recalculate(contest)}
            />
          )}
        </Card>
      ))}

    </div>
  );
}

/**
 * Pausar e retomar a competicao.
 *
 * Pausar exige motivo, e nao por burocracia: parar a prova de todo mundo e uma
 * decisao que sera questionada depois, e o motivo fica na auditoria junto com
 * quem pausou e por quanto tempo.
 */
function BotaoDePausa({
  contest,
  onChanged,
  onError,
}: {
  contest: Contest;
  onChanged: () => void;
  onError: (mensagem: string) => void;
}) {
  const avisos = useAvisos();
  const [ocupado, setOcupado] = useState(false);

  async function pausar() {
    const motivo = window.prompt(
      'PAUSAR A COMPETIÇÃO\n\n' +
        'O cronômetro para para todos os times e nenhuma submissão é aceita até você retomar.\n' +
        'O tempo parado não conta contra ninguém: o fim da prova anda para frente.\n\n' +
        'Motivo (fica na auditoria):',
    );
    if (!motivo?.trim()) return;

    setOcupado(true);
    try {
      await api.post(`/contests/${contest.id}/pause`, { reason: motivo.trim() });
      avisos.ok('Competição pausada.', 'O cronômetro parou para todos os times.');
      onChanged();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'Falha ao pausar.');
    } finally {
      setOcupado(false);
    }
  }

  async function retomar() {
    if (
      !window.confirm(
        `Retomar a competição?\n\nEla ficou parada por ${clock(contest.status.pausedForSeconds)}. ` +
          'Esse tempo será descontado e o fim da prova anda para frente.',
      )
    ) {
      return;
    }

    setOcupado(true);
    try {
      const resultado = await api.post<{ pausedForSeconds: number }>(
        `/contests/${contest.id}/resume`,
      );
      avisos.ok(
        'Competição retomada.',
        `Ficou parada por ${clock(resultado.pausedForSeconds)}, descontados do fim.`,
      );
      onChanged();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'Falha ao retomar.');
    } finally {
      setOcupado(false);
    }
  }

  return contest.status.paused ? (
    <button
      type="button"
      className="btn-ok !py-1.5 !text-xs"
      disabled={ocupado}
      onClick={() => void retomar()}
    >
      {ocupado && <Spinner />}
      Retomar competição
    </button>
  ) : (
    <button
      type="button"
      className="btn-fail !py-1.5 !text-xs"
      disabled={ocupado}
      onClick={() => void pausar()}
    >
      {ocupado && <Spinner />}
      Pausar
    </button>
  );
}

/**
 * Encerrar a prova antes da hora, e desfazer se foi engano. Encerrar nao
 * encurta a duracao -- ela e o filtro do placar, e mexer nela mudaria o
 * resultado depois do fato.
 */
/**
 * Apaga a competicao inteira. Como nao ha desfazer, a confirmacao mostra o que
 * se perde e exige o nome digitado. A competicao ativa nao mostra o botao.
 */
function BotaoDeExclusao({ contest, onDeleted }: { contest: Contest; onDeleted: () => void }) {
  const { executar, ocupado } = useAcao();
  const avisos = useAvisos();

  if (contest.active) return null;

  async function apagar() {
    const perdas = [
      `${contest._count.problems} problema(s)`,
      `${contest._count.submissions} submissão(ões)`,
      `${contest._count.memberships} time(s) inscrito(s)`,
    ].join(', ');

    const digitado = window.prompt(
      `APAGAR "${contest.name}" PARA SEMPRE\n\n` +
        `Vai junto: ${perdas}, além dos balões, das dúvidas e dos arquivos em disco.\n` +
        'Não há desfazer. Se quiser guardar o resultado, faça o backup antes.\n\n' +
        'Para confirmar, digite o nome da competição:',
    );
    if (digitado === null) return;

    const resposta = await executar(() =>
      api.delete<{ submissions: number }>(
        `/contests/${contest.id}?confirmName=${encodeURIComponent(digitado)}`,
      ),
    );
    if (resposta) {
      avisos.ok(
        `"${contest.name}" foi apagada.`,
        `${resposta.submissions} submissão(ões) e os arquivos em disco foram removidos.`,
      );
      onDeleted();
    }
  }

  return (
    <button
      type="button"
      className="btn-ghost !py-1.5 !text-xs text-fail hover:!border-fail"
      disabled={ocupado}
      title="Apaga a competição e tudo que pende dela. Não tem desfazer."
      onClick={() => void apagar()}
    >
      {ocupado && <Spinner />}
      Apagar
    </button>
  );
}

function BotaoDeEncerramento({
  contest,
  onChanged,
}: {
  contest: Contest;
  onChanged: () => void;
}) {
  const { executar, ocupado } = useAcao();

  async function encerrar() {
    const motivo = window.prompt(
      'ENCERRAR A COMPETIÇÃO AGORA\n\n' +
        'Os times param de enviar imediatamente, mesmo que ainda houvesse tempo.\n' +
        'O placar continua como está: nenhuma submissão já feita é descartada.\n' +
        'Da para desfazer depois, se for engano.\n\n' +
        'Motivo (fica na auditoria):',
    );
    if (!motivo?.trim()) return;

    const feito = await executar(
      () => api.post(`/contests/${contest.id}/finish`, { reason: motivo.trim() }),
      'Competição encerrada. Os times não enviam mais.',
    );
    if (feito) onChanged();
  }

  async function reabrir() {
    const motivo = window.prompt(
      'REABRIR A COMPETIÇÃO\n\nEla volta a aceitar envio pelo tempo que ainda restava.\n\n' +
        'Motivo (fica na auditoria):',
    );
    if (!motivo?.trim()) return;

    const feito = await executar(
      () => api.post(`/contests/${contest.id}/reopen`, { reason: motivo.trim() }),
      'Competição reaberta.',
    );
    if (feito) onChanged();
  }

  if (contest.status.finishedEarly) {
    return (
      <button
        type="button"
        className="btn-ghost !py-1.5 !text-xs"
        disabled={ocupado}
        onClick={() => void reabrir()}
      >
        {ocupado && <Spinner />}
        Reabrir
      </button>
    );
  }

  if (contest.status.phase === 'ENDED') return null;

  return (
    <button
      type="button"
      className="btn-ghost !py-1.5 !text-xs"
      disabled={ocupado}
      onClick={() => void encerrar()}
    >
      {ocupado && <Spinner />}
      Encerrar agora
    </button>
  );
}

function ContestForm({
  contest,
  onSave,
  onRecalculate,
}: {
  contest: Contest;
  onSave: (changes: Record<string, unknown>) => void;
  onRecalculate: () => void;
}) {
  const [form, setForm] = useState({
    name: contest.name,
    // datetime-local espera hora local sem fuso.
    startsAt: toLocalInput(contest.startsAt),
    durationMinutes: contest.durationSeconds / 60,
    freezeMinutes: contest.freezeDurationSeconds / 60,
    penalty: contest.penaltyMinutesPerWrongAnswer,
    penalizeCompilationError: contest.penalizeCompilationError,
    judgingMode: contest.judgingMode,
    allowClarifications: contest.allowClarifications,
    allowPrinting: contest.allowPrinting,
    scoreboardPublic: contest.scoreboardPublic,
  });

  return (
    <form
      className="mt-5 space-y-4 border-t border-base-800 pt-5"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({
          name: form.name,
          startsAt: new Date(form.startsAt).toISOString(),
          durationSeconds: Math.round(form.durationMinutes * 60),
          freezeDurationSeconds: Math.round(form.freezeMinutes * 60),
          penaltyMinutesPerWrongAnswer: form.penalty,
          penalizeCompilationError: form.penalizeCompilationError,
          judgingMode: form.judgingMode,
          allowClarifications: form.allowClarifications,
          allowPrinting: form.allowPrinting,
          scoreboardPublic: form.scoreboardPublic,
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block">
          <span className="label">Nome</span>
          <input
            className="input"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Início</span>
          <input
            type="datetime-local"
            className="input"
            value={form.startsAt}
            onChange={(event) => setForm({ ...form, startsAt: event.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Duração (minutos)</span>
          <input
            type="number"
            min={1}
            className="input"
            value={form.durationMinutes}
            onChange={(event) => setForm({ ...form, durationMinutes: Number(event.target.value) })}
          />
        </label>
        <label className="block">
          <span className="label">Congelar nos últimos (minutos)</span>
          <input
            type="number"
            min={0}
            className="input"
            value={form.freezeMinutes}
            onChange={(event) => setForm({ ...form, freezeMinutes: Number(event.target.value) })}
          />
        </label>
        <label className="block">
          <span className="label">Penalidade por erro (minutos)</span>
          <input
            type="number"
            min={0}
            className="input"
            value={form.penalty}
            onChange={(event) => setForm({ ...form, penalty: Number(event.target.value) })}
          />
        </label>
        <label className="block">
          <span className="label">Modo de julgamento</span>
          <select
            className="input"
            value={form.judgingMode}
            onChange={(event) =>
              setForm({ ...form, judgingMode: event.target.value as 'REVIEW' | 'AUTO' })
            }
          >
            <option value="REVIEW">Revisão do juiz (prova oficial)</option>
            <option value="AUTO">Automático (treino)</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-5">
        <Toggle
          label="Erro de compilação conta como tentativa"
          checked={form.penalizeCompilationError}
          onChange={(value) => setForm({ ...form, penalizeCompilationError: value })}
        />
        <Toggle
          label="Permitir esclarecimentos"
          checked={form.allowClarifications}
          onChange={(value) => setForm({ ...form, allowClarifications: value })}
        />
        <Toggle
          label="Permitir impressão"
          checked={form.allowPrinting}
          onChange={(value) => setForm({ ...form, allowPrinting: value })}
        />
        <Toggle
          label="Placar público"
          checked={form.scoreboardPublic}
          onChange={(value) => setForm({ ...form, scoreboardPublic: value })}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary">
          Salvar
        </button>
        <button type="button" className="btn-ghost" onClick={onRecalculate}>
          Recalcular tempos das submissões
        </button>
      </div>
    </form>
  );
}

/** Formulario de competicao nova. Quem abre e fecha e a aba, pelo botao do topo. */
function NewContestCard({
  onCreated,
  onCancel,
}: {
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [startsAt, setStartsAt] = useState(toLocalInput(new Date().toISOString()));
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api.post('/contests', {
        name,
        startsAt: new Date(startsAt).toISOString(),
        durationSeconds: 5 * 3600,
        freezeDurationSeconds: 3600,
      });
      setName('');
      onCreated();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao criar.');
    }
  }

  return (
    <Card title="Nova competição">
      <form onSubmit={create} className="flex flex-wrap items-end gap-3">
        <label className="flex-1">
          <span className="label">Nome</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          <span className="label">Início</span>
          <input
            type="datetime-local"
            className="input"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </label>
        <button type="submit" className="btn-primary">
          Criar
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancelar
        </button>
        {error && <div className="w-full"><ErrorBox message={error} /></div>}
      </form>
    </Card>
  );
}

interface AdminProblem {
  id: string;
  letter: string;
  name: string;
  colorName: string;
  colorHex: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  visible: boolean;
  comparisonMode: string;
  floatAbsoluteTolerance: number;
  reportPresentationError: boolean;
  caseSensitive: boolean;
  testCaseCount: number;
  submissionCount: number;
  hasStatement: boolean;
}

function ProblemsTab() {
  const contests = usePolling(() => api.get<{ items: Contest[] }>('/contests'), {
    shouldRefetch: () => false,
  });
  const active = (contests.data?.items ?? []).find((item) => item.active);
  const problems = usePolling(() => api.get<{ items: AdminProblem[] }>('/problems'), {
    shouldRefetch: () => false,
    deps: [active?.id],
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => problems.reload(), [problems]);

  if (!active) {
    return <Card><Empty>Ative uma competição para gerenciar os problemas.</Empty></Card>;
  }

  return (
    <div className="space-y-4">
      {message && <SuccessBox>{message}</SuccessBox>}
      {error && <ErrorBox message={error} />}

      <NewProblemCard contestId={active.id} onCreated={reload} />

      {(problems.data?.items ?? []).map((problem) => (
        <ProblemCard
          key={problem.id}
          problem={problem}
          onChanged={reload}
          onMessage={setMessage}
          onError={setError}
        />
      ))}

      {(problems.data?.items ?? []).length === 0 && (
        <Card><Empty>Nenhum problema cadastrado.</Empty></Card>
      )}
    </div>
  );
}

function NewProblemCard({ contestId, onCreated }: { contestId: string; onCreated: () => void }) {
  const [letter, setLetter] = useState('');
  const [name, setName] = useState('');
  const [colorName, setColorName] = useState('');
  const [colorHex, setColorHex] = useState('#ef4444');
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api.post('/problems', {
        contestId,
        letter: letter.toUpperCase(),
        name,
        colorName: colorName || 'Sem cor',
        colorHex,
        order: letter.toUpperCase().charCodeAt(0) - 65,
      });
      setLetter('');
      setName('');
      setColorName('');
      onCreated();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao criar.');
    }
  }

  return (
    <Card title="Novo problema">
      <form onSubmit={create} className="flex flex-wrap items-end gap-3">
        <label className="w-20">
          <span className="label">Letra</span>
          <input
            className="input uppercase"
            maxLength={2}
            value={letter}
            onChange={(event) => setLetter(event.target.value.toUpperCase())}
            required
          />
        </label>
        <label className="min-w-[14rem] flex-1">
          <span className="label">Nome</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="w-40">
          <span className="label">Cor do balão</span>
          <input
            className="input"
            placeholder="Vermelho"
            value={colorName}
            onChange={(e) => setColorName(e.target.value)}
          />
        </label>
        <label>
          <span className="label">Tom</span>
          <input
            type="color"
            className="h-[38px] w-16 cursor-pointer rounded-sm border border-base-700 bg-base-850"
            value={colorHex}
            onChange={(e) => setColorHex(e.target.value)}
          />
        </label>
        <button type="submit" className="btn-primary">
          Adicionar
        </button>
        {error && <div className="w-full"><ErrorBox message={error} /></div>}
      </form>
    </Card>
  );
}

function ProblemCard({
  problem,
  onChanged,
  onMessage,
  onError,
}: {
  problem: AdminProblem;
  onChanged: () => void;
  onMessage: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [rejudging, setRejudging] = useState(false);
  const [editando, setEditando] = useState(false);

  async function uploadTests(files: FileList | null, replaceAll: boolean) {
    if (!files || files.length === 0) return;
    setUploading(true);
    onError('');
    const form = new FormData();
    form.append('replaceAll', String(replaceAll));
    for (const file of Array.from(files)) form.append('files', file);

    try {
      const response = await api.upload<{ created: number }>(
        `/problems/${problem.id}/testcases`,
        form,
      );
      onMessage(`${response.created} casos de teste enviados para o problema ${problem.letter}.`);
      onChanged();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'Falha ao enviar os casos de teste.');
    } finally {
      setUploading(false);
    }
  }

  async function uploadStatement(file: File | null) {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      await api.upload(`/problems/${problem.id}/statement`, form);
      onMessage(`Enunciado do problema ${problem.letter} enviado.`);
      onChanged();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'Falha ao enviar o enunciado.');
    }
  }

  async function rejudgeAll() {
    const reason = window.prompt(
      `Rejulgar todas as ${problem.submissionCount} submissões do problema ${problem.letter}.\n\nMotivo (fica na auditoria):`,
    );
    if (!reason) return;
    setRejudging(true);
    try {
      const response = await api.post<{ requeued: number }>('/judging/rejudge', {
        problemId: problem.id,
        reason,
        keepCurrentVerdict: true,
      });
      onMessage(`${response.requeued} submissões recolocadas na fila.`);
    } finally {
      setRejudging(false);
    }
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2 text-base-100">
          <Balloon colorHex={problem.colorHex} letter={problem.letter} size="sm" />
          {problem.name}
          {!problem.visible && <span className="chip bg-base-800 text-base-400">oculto</span>}
        </span>
      }
      action={
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-ghost !py-1.5 !text-xs"
            onClick={() => setEditando((valor) => !valor)}
          >
            {editando ? 'Fechar' : 'Editar'}
          </button>
          <button
            type="button"
            className="btn-ghost !py-1.5 !text-xs"
            onClick={() =>
              void api
                .put(`/problems/${problem.id}`, { visible: !problem.visible })
                .then(onChanged)
            }
          >
            {problem.visible ? 'Ocultar' : 'Mostrar'}
          </button>
          {problem.submissionCount > 0 && (
            <button
              type="button"
              className="btn-ghost !py-1.5 !text-xs"
              onClick={() => void rejudgeAll()}
              disabled={rejudging}
            >
              {rejudging && <Spinner />}
              Rejulgar tudo
            </button>
          )}
        </div>
      }
    >
      <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
        <Field label="Cor" value={problem.colorName} />
        <Field label="Tempo" value={`${problem.timeLimitMs} ms`} />
        <Field label="Memória" value={`${problem.memoryLimitMb} MB`} />
        <Field label="Casos de teste" value={String(problem.testCaseCount)} />
        <Field label="Submissões" value={String(problem.submissionCount)} />
      </dl>

      {problem.testCaseCount === 0 && (
        <div className="mb-4 border-l-2 border-fail bg-fail/10 px-4 py-2.5 text-sm text-fail">
          Sem casos de teste: qualquer submissão a este problema vai falhar no autojudge.
        </div>
      )}

      {editando && (
        <FormularioDoProblema
          problem={problem}
          onSalvo={() => {
            setEditando(false);
            onChanged();
          }}
          onError={onError}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="label">Casos de teste (pares .in e .out com o mesmo nome)</span>
          <input
            type="file"
            multiple
            className="input"
            disabled={uploading}
            onChange={(event) => void uploadTests(event.target.files, true)}
          />
          <span className="mt-1 block text-[11px] text-base-600">
            Envia substituindo os casos atuais. Ex.: 01.in/01.out, 02.in/02.out.
          </span>
        </label>

        <label className="block">
          <span className="label">Enunciado em PDF</span>
          <input
            type="file"
            accept="application/pdf"
            className="input"
            onChange={(event) => void uploadStatement(event.target.files?.[0] ?? null)}
          />
          {problem.hasStatement && (
            <a
              href={`/api/problems/${problem.id}/statement`}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block text-[11px] text-accent"
            >
              Ver enunciado atual
            </a>
          )}
        </label>
      </div>
    </Card>
  );
}

/**
 * Edicao de um problema ja criado.
 *
 * Mudar limite de tempo com a prova em andamento e uma situacao real -- o
 * problema saiu apertado demais e todo mundo esta levando tempo excedido. Por
 * isso o formulario avisa que a mudanca so vale para submissoes novas ate
 * alguem rejulgar.
 */
function FormularioDoProblema({
  problem,
  onSalvo,
  onError,
}: {
  problem: AdminProblem;
  onSalvo: () => void;
  onError: (mensagem: string) => void;
}) {
  const [form, setForm] = useState({
    letter: problem.letter,
    name: problem.name,
    colorName: problem.colorName,
    colorHex: problem.colorHex,
    timeLimitMs: problem.timeLimitMs,
    memoryLimitMb: problem.memoryLimitMb,
    comparisonMode: problem.comparisonMode,
    reportPresentationError: problem.reportPresentationError,
    caseSensitive: problem.caseSensitive,
    floatAbsoluteTolerance: problem.floatAbsoluteTolerance,
  });
  const [salvando, setSalvando] = useState(false);

  const mudouRegra =
    form.timeLimitMs !== problem.timeLimitMs ||
    form.memoryLimitMb !== problem.memoryLimitMb ||
    form.comparisonMode !== problem.comparisonMode;

  async function salvar(event: React.FormEvent) {
    event.preventDefault();
    setSalvando(true);
    try {
      await api.put(`/problems/${problem.id}`, { ...form, letter: form.letter.toUpperCase() });
      onSalvo();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'Falha ao salvar o problema.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={salvar} className="mb-5 space-y-4 border-b border-base-800 pb-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="label">Letra</span>
          <input
            className="input uppercase"
            maxLength={2}
            value={form.letter}
            onChange={(e) => setForm({ ...form, letter: e.target.value.toUpperCase() })}
          />
        </label>
        <label className="block lg:col-span-2">
          <span className="label">Nome</span>
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Cor do balão</span>
          <div className="flex gap-2">
            <input
              className="input"
              value={form.colorName}
              onChange={(e) => setForm({ ...form, colorName: e.target.value })}
            />
            <input
              type="color"
              className="h-[38px] w-14 shrink-0 cursor-pointer rounded-sm border border-base-700 bg-base-850"
              value={form.colorHex}
              onChange={(e) => setForm({ ...form, colorHex: e.target.value })}
            />
          </div>
        </label>

        <label className="block">
          <span className="label">Tempo limite (ms)</span>
          <input
            type="number"
            min={100}
            step={100}
            className="input"
            value={form.timeLimitMs}
            onChange={(e) => setForm({ ...form, timeLimitMs: Number(e.target.value) })}
          />
        </label>
        <label className="block">
          <span className="label">Memória (MB)</span>
          <input
            type="number"
            min={16}
            step={16}
            className="input"
            value={form.memoryLimitMb}
            onChange={(e) => setForm({ ...form, memoryLimitMb: Number(e.target.value) })}
          />
        </label>
        <label className="block">
          <span className="label">Comparação da saída</span>
          <select
            className="input"
            value={form.comparisonMode}
            onChange={(e) => setForm({ ...form, comparisonMode: e.target.value })}
          >
            <option value="TOKENS">Por valores (ignora espaços)</option>
            <option value="EXACT">Exata, byte a byte</option>
            <option value="FLOAT">Numérica, com tolerância</option>
          </select>
        </label>
        {form.comparisonMode === 'FLOAT' && (
          <label className="block">
            <span className="label">Tolerância</span>
            <input
              type="number"
              step="0.000001"
              className="input font-mono"
              value={form.floatAbsoluteTolerance}
              onChange={(e) => setForm({ ...form, floatAbsoluteTolerance: Number(e.target.value) })}
            />
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-5">
        <Toggle
          label="Formatação diferente vira erro de apresentação"
          checked={form.reportPresentationError}
          onChange={(valor) => setForm({ ...form, reportPresentationError: valor })}
        />
        <Toggle
          label="Diferenciar maiúsculas de minúsculas"
          checked={form.caseSensitive}
          onChange={(valor) => setForm({ ...form, caseSensitive: valor })}
        />
      </div>

      {mudouRegra && problem.submissionCount > 0 && (
        <div className="border-l-2 border-wait bg-wait/10 px-4 py-2.5 text-sm text-wait">
          Este problema já tem {problem.submissionCount} submissões. A mudança só vale para as
          próximas — use <strong className="font-semibold">Rejulgar tudo</strong> para aplicar as
          que já foram julgadas.
        </div>
      )}

      <button type="submit" className="btn-primary" disabled={salvando}>
        {salvando && <Spinner />}
        Salvar problema
      </button>
    </form>
  );
}

interface AdminUser {
  id: string;
  username: string;
  role: string;
  fullName: string;
  teamName: string | null;
  institution: string | null;
  seat: string | null;
  room: string | null;
  enabled: boolean;
  unofficial: boolean;
  /** Senha entregue pela organizacao. Vazio quando o time trocou a propria. */
  distributedPassword: string | null;
  lastLoginAt: string | null;
}

/** Mensagem de lista vazia: carregando, busca sem resultado ou nada cadastrado. */
function listaVaziaDeTimes(carregando: boolean, busca: string, semNada: string): string {
  if (carregando) return 'Carregando...';
  if (busca) return `Nenhum time bate com "${busca}".`;
  return semNada;
}

interface ListaDeUsuarios {
  items: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
}

function TeamsTab() {
  // Times e organizacao vem em consultas separadas e paginadas: com sessenta
  // times a lista inteira numa requisicao so trava a tela do administrador
  // justamente no dia em que ele precisa achar um time rapido.
  const [buscaDigitada, setBuscaDigitada] = useState('');
  const [busca, setBusca] = useState('');
  const [paginaTimes, setPaginaTimes] = useState(1);
  const [paginaStaff, setPaginaStaff] = useState(1);

  // Espera a digitacao parar: uma requisicao por tecla so atrapalha.
  useEffect(() => {
    const timer = setTimeout(() => {
      setBusca(buscaDigitada.trim());
      setPaginaTimes(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [buscaDigitada]);

  const times = usePolling(
    () =>
      api.get<ListaDeUsuarios>(
        `/users?roles=TEAM&page=${paginaTimes}&pageSize=25${
          busca ? `&search=${encodeURIComponent(busca)}` : ''
        }`,
      ),
    { shouldRefetch: () => false, deps: [paginaTimes, busca] },
  );
  const equipe = usePolling(
    () => api.get<ListaDeUsuarios>(`/users?roles=ADMIN,JUDGE,STAFF,SITE,SCORE&page=${paginaStaff}&pageSize=25`),
    { shouldRefetch: () => false, deps: [paginaStaff] },
  );
  const users = { reload: () => { times.reload(); equipe.reload(); } };

  const contests = usePolling(() => api.get<{ items: Contest[] }>('/contests'), {
    shouldRefetch: () => false,
  });
  const active = (contests.data?.items ?? []).find((item) => item.active);

  const [bulk, setBulk] = useState('');
  const [created, setCreated] = useState<Array<{ username: string; teamName: string; password: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { executar } = useAcao();
  const avisos = useAvisos();

  async function createTeams(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);

    // Formato por linha: usuario;Nome do time;Instituicao;Sala;Lugar
    const teams = bulk
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [username, teamName, institution, room, seat] = line.split(';').map((v) => v?.trim());
        return {
          username: username ?? '',
          teamName: teamName || username || '',
          institution: institution || undefined,
          room: room || undefined,
          seat: seat || undefined,
        };
      });

    try {
      const response = await api.post<{
        created: Array<{ username: string; teamName: string; password: string }>;
        skipped: Array<{ username: string; reason: string }>;
      }>('/users/bulk-teams', { contestId: active?.id, teams });

      setCreated(response.created);
      if (response.skipped.length > 0) {
        setError(
          `Ignorados: ${response.skipped.map((item) => `${item.username} (${item.reason})`).join(', ')}`,
        );
      }
      setBulk('');
      users.reload();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao criar os times.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Senha nova para todos os times de uma vez.
   *
   * Serve na vespera, e no dia em que alguem descobre que a lista impressa
   * sumiu. Derruba as sessoes abertas: quem estava usando a senha antiga
   * precisa entrar de novo.
   */
  async function sortearTodasAsSenhas() {
    if (
      !window.confirm(
        'Gerar senha nova para TODOS os times?\n\n' +
          'As senhas atuais param de funcionar na hora e as sessões abertas caem.\n' +
          'A lista aparece em seguida para você imprimir.',
      )
    ) {
      return;
    }

    const resultado = await executar(
      () =>
        api.post<{ teams: Array<{ username: string; teamName: string; password: string }> }>(
          '/users/reset-all-team-passwords',
          { contestId: active?.id },
        ),
      undefined,
    );

    if (resultado) {
      setCreated(resultado.teams);
      avisos.ok(
        `${resultado.teams.length} senhas geradas.`,
        'Copie a lista agora: as sessões dos times caíram.',
      );
      users.reload();
    }
  }

  async function enrollAll() {
    if (!active) return;
    const resposta = await executar(() =>
      api.post<{ added: number }>(`/contests/${active.id}/teams`, { allTeams: true }),
    );
    if (!resposta) return;
    avisos.ok(
      resposta.added > 0
        ? `${resposta.added} time(s) inscrito(s) em "${active.name}".`
        : 'Nenhum time novo: todos já estavam inscritos.',
      'Para escolher time a time, use a aba Inscrições.',
    );
  }

  async function resetPassword(user: AdminUser) {
    const resposta = await executar(() =>
      api.post<{ username: string; password: string }>(`/users/${user.id}/reset-password`),
    );
    if (!resposta) return;
    // A senha aparece uma vez so: o hash e irreversivel e ninguem consegue
    // recuperar depois. Por isso ela vai num alerta que exige um clique.
    window.alert(`Nova senha de ${resposta.username}: ${resposta.password}`);
  }

  const teams = times.data?.items ?? [];
  const staff = equipe.data?.items ?? [];

  return (
    <div className="space-y-4">
      <Card title="Cadastrar times em lote">
        <form onSubmit={createTeams} className="space-y-3">
          <textarea
            className="input min-h-[8rem] font-mono text-xs"
            placeholder={'time01;Lobos da Computação;Universidade X;Lab 1;A1\ntime02;Alcateia;Universidade X;Lab 1;A2'}
            value={bulk}
            onChange={(event) => setBulk(event.target.value)}
          />
          <p className="text-xs text-base-400">
            Uma linha por time: <code>usuário;Nome do time;Instituição;Sala;Lugar</code>. A senha é
            gerada automaticamente e aparece só uma vez, para você imprimir e distribuir.
          </p>
          {error && <ErrorBox message={error} />}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy || !bulk.trim()}>
              {busy && <Spinner />}
              Criar times
            </button>
            {active && (
              <button type="button" className="btn-ghost" onClick={() => void enrollAll()}>
                Inscrever todos os times em &quot;{active.name}&quot;
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void sortearTodasAsSenhas()}
              title="Gera senha nova para todos os times e mostra a lista para imprimir"
            >
              Sortear senha de todos os times
            </button>
          </div>
        </form>

        {created.length > 0 && (
          <div className="mt-5">
            <SuccessBox>
              {created.length} senhas prontas. Copie ou imprima esta lista agora.
            </SuccessBox>
            <pre className="mt-3 max-h-64 overflow-auto bg-base-950 p-4 font-mono text-xs">
              {created.map((item) => `${item.username}\t${item.password}\t${item.teamName}`).join('\n')}
            </pre>
            <button
              type="button"
              className="btn-ghost mt-2 !text-xs"
              onClick={() =>
                void navigator.clipboard.writeText(
                  created.map((item) => `${item.username}\t${item.password}\t${item.teamName}`).join('\n'),
                )
              }
            >
              Copiar tudo
            </button>
          </div>
        )}
      </Card>

      <Card
        title={`Times (${times.data?.total ?? 0})`}
        action={
          <input
            className="input !w-64 !py-1 !text-xs"
            placeholder="Buscar por usuário, time ou instituição"
            value={buscaDigitada}
            onChange={(event) => setBuscaDigitada(event.target.value)}
          />
        }
      >
        {teams.length === 0 ? (
          <Empty>{listaVaziaDeTimes(times.loading, busca, 'Nenhum time cadastrado ainda.')}</Empty>
        ) : (
          <UserTable users={teams} onResetPassword={resetPassword} onChanged={users.reload} />
        )}
        <Paginacao
          page={times.data?.page ?? 1}
          pageSize={times.data?.pageSize ?? 25}
          total={times.data?.total ?? 0}
          onChange={setPaginaTimes}
          rotulo="times"
        />
      </Card>

      <Card title={`Organização (${equipe.data?.total ?? 0})`}>
        <UserTable users={staff} onResetPassword={resetPassword} onChanged={users.reload} />
        <Paginacao
          page={equipe.data?.page ?? 1}
          pageSize={equipe.data?.pageSize ?? 25}
          total={equipe.data?.total ?? 0}
          onChange={setPaginaStaff}
          rotulo="pessoas"
        />
        <NewStaffForm onCreated={users.reload} />
      </Card>
    </div>
  );
}

function UserTable({
  users,
  onResetPassword,
  onChanged,
}: {
  users: AdminUser[];
  onResetPassword: (user: AdminUser) => void;
  onChanged: () => void;
}) {
  const [editando, setEditando] = useState<string | null>(null);
  if (users.length === 0) return <Empty>Nenhum usuário.</Empty>;

  return (
    <table className="w-full text-sm">
      <thead className="text-xs uppercase tracking-wide text-base-400">
        <tr>
          <th className="pb-2 text-left">Usuário</th>
          <th className="pb-2 text-left">Nome</th>
          <th className="pb-2 text-left">Local</th>
          <th className="pb-2 text-left">Senha</th>
          <th className="pb-2 text-left">Último acesso</th>
          <th className="pb-2 text-right">Ações</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-base-800">
        {users.flatMap((user) => [
          <tr key={user.id} className={user.enabled ? '' : 'opacity-50'}>
            <td className="py-2 font-mono text-xs">{user.username}</td>
            <td className="py-2">
              {user.teamName ?? user.fullName}
              {user.unofficial && (
                <span className="ml-2 text-[10px] uppercase text-base-600">convidado</span>
              )}
              {user.role !== 'TEAM' && (
                <span className="ml-2 chip bg-base-800 text-base-400">{user.role}</span>
              )}
            </td>
            <td className="py-2 text-xs text-base-400">
              {[user.room, user.seat].filter(Boolean).join(' / ') || '-'}
            </td>
            <td className="py-2">
              <CelulaDeSenha user={user} onChanged={onChanged} />
            </td>
            <td className="py-2 text-xs text-base-400">
              {user.lastLoginAt ? relativeTime(user.lastLoginAt) : 'nunca'}
            </td>
            <td className="py-2 text-right">
              <button
                type="button"
                className="btn-ghost !px-2 !py-1 !text-xs"
                onClick={() => setEditando(editando === user.id ? null : user.id)}
              >
                {editando === user.id ? 'Fechar' : 'Editar'}
              </button>
              <button
                type="button"
                className="btn-ghost ml-1 !px-2 !py-1 !text-xs"
                onClick={() => onResetPassword(user)}
              >
                Nova senha
              </button>
              <button
                type="button"
                className="btn-ghost ml-1 !px-2 !py-1 !text-xs"
                onClick={() =>
                  void api.put(`/users/${user.id}`, { enabled: !user.enabled }).then(onChanged)
                }
              >
                {user.enabled ? 'Desativar' : 'Ativar'}
              </button>
            </td>
          </tr>,
          editando === user.id ? (
            <tr key={`${user.id}-editar`}>
              <td colSpan={6} className="bg-base-850/40 px-2 py-4">
                <FormularioDoUsuario
                  user={user}
                  onSalvo={() => {
                    setEditando(null);
                    onChanged();
                  }}
                />
              </td>
            </tr>
          ) : null,
        ])}
      </tbody>
    </table>
  );
}

/**
 * Senha do time, visivel para o administrador.
 *
 * O hash e scrypt e nao da para reverter. O que aparece aqui e a senha que a
 * propria organizacao distribuiu, guardada para atender o time que perdeu o
 * envelope no meio da prova. Assim que o time troca a senha, ela some daqui --
 * dali em diante e dele, e a organizacao so pode gerar uma nova.
 */
function CelulaDeSenha({ user, onChanged }: { user: AdminUser; onChanged: () => void }) {
  const [visivel, setVisivel] = useState(false);
  const { executar, ocupado } = useAcao();
  const avisos = useAvisos();

  async function definir(escolhida: boolean) {
    let senha: string | undefined;
    if (escolhida) {
      const digitada = window.prompt(`Nova senha para ${user.username}:`);
      if (!digitada?.trim()) return;
      if (digitada.trim().length < 4) {
        avisos.erro('Senha curta demais.', 'Use pelo menos 4 caracteres.');
        return;
      }
      senha = digitada.trim();
    }

    const resultado = await executar(
      () =>
        api.post<{ password: string }>(`/users/${user.id}/set-password`, {
          ...(senha ? { password: senha } : {}),
        }),
      undefined,
    );
    if (resultado) {
      avisos.ok(`Senha de ${user.username} definida.`, `Nova senha: ${resultado.password}`);
      setVisivel(true);
      onChanged();
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      {user.distributedPassword ? (
        <button
          type="button"
          onClick={() => setVisivel((v) => !v)}
          title={visivel ? 'Ocultar' : 'Mostrar a senha entregue'}
          className="font-mono text-xs text-base-200 underline-offset-2 hover:underline"
        >
          {visivel ? user.distributedPassword : '••••••••'}
        </button>
      ) : (
        <span
          className="text-xs text-base-600"
          title="A senha foi trocada pelo próprio usuário; nem o administrador ve"
        >
          {user.role === 'TEAM' ? 'definida pelo time' : 'própria do usuário'}
        </span>
      )}

      {user.distributedPassword && visivel && (
        <button
          type="button"
          title="Copiar"
          onClick={() => {
            void navigator.clipboard.writeText(user.distributedPassword!);
            avisos.ok('Senha copiada.');
          }}
          className="px-1 text-xs text-base-600 hover:text-accent"
        >
          copiar
        </button>
      )}

      <button
        type="button"
        disabled={ocupado}
        onClick={() => void definir(false)}
        title="Gerar uma senha aleatória"
        className="px-1 text-xs text-base-600 hover:text-accent"
      >
        sortear
      </button>
      <button
        type="button"
        disabled={ocupado}
        onClick={() => void definir(true)}
        title="Definir a senha que eu escolher"
        className="px-1 text-xs text-base-600 hover:text-accent"
      >
        definir
      </button>
    </div>
  );
}

/**
 * Correcao dos dados de um time durante a competicao.
 *
 * Sala e lugar sao o que a equipe de baloes usa para achar a mesa; se vierem
 * errados da inscricao, alguem vai andar pelo predio inteiro procurando. Fora
 * de competicao tira o time da classificacao sem apagar o que ele fez.
 */
function FormularioDoUsuario({ user, onSalvo }: { user: AdminUser; onSalvo: () => void }) {
  const [form, setForm] = useState({
    teamName: user.teamName ?? '',
    institution: user.institution ?? '',
    room: user.room ?? '',
    seat: user.seat ?? '',
    unofficial: user.unofficial,
  });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar(event: React.FormEvent) {
    event.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      await api.put(`/users/${user.id}`, {
        teamName: form.teamName || null,
        institution: form.institution || null,
        room: form.room || null,
        seat: form.seat || null,
        unofficial: form.unofficial,
        ...(user.role === 'TEAM' ? { fullName: form.teamName || user.fullName } : {}),
      });
      onSalvo();
    } catch (cause) {
      setErro(cause instanceof ApiError ? cause.message : 'Falha ao salvar.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={salvar} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="label">Nome do time</span>
          <input
            className="input"
            value={form.teamName}
            onChange={(e) => setForm({ ...form, teamName: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Instituição</span>
          <input
            className="input"
            value={form.institution}
            onChange={(e) => setForm({ ...form, institution: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Sala</span>
          <input
            className="input"
            value={form.room}
            onChange={(e) => setForm({ ...form, room: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Lugar</span>
          <input
            className="input"
            value={form.seat}
            onChange={(e) => setForm({ ...form, seat: e.target.value })}
          />
        </label>
      </div>

      <Toggle
        label="Fora de competição (aparece no placar sem colocação)"
        checked={form.unofficial}
        onChange={(valor) => setForm({ ...form, unofficial: valor })}
      />

      {erro && <ErrorBox message={erro} />}

      <button type="submit" className="btn-primary !py-1.5 !text-xs" disabled={salvando}>
        {salvando && <Spinner />}
        Salvar
      </button>
    </form>
  );
}

function NewStaffForm({ onCreated }: { onCreated: () => void }) {
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('JUDGE');
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const response = await api.post<{ username: string; generatedPassword?: string }>('/users', {
        username,
        fullName,
        role,
      });
      window.alert(
        `Usuário ${response.username} criado.\nSenha: ${response.generatedPassword ?? '(definida)'}`,
      );
      setUsername('');
      setFullName('');
      onCreated();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao criar.');
    }
  }

  return (
    <form onSubmit={create} className="mt-5 flex flex-wrap items-end gap-3 border-t border-base-800 pt-5">
      <label className="w-40">
        <span className="label">Usuário</span>
        <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} required />
      </label>
      <label className="min-w-[12rem] flex-1">
        <span className="label">Nome completo</span>
        <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
      </label>
      <label className="w-44">
        <span className="label">Perfil</span>
        <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="JUDGE">Juiz</option>
          <option value="STAFF">Equipe de apoio</option>
          <option value="SITE">Coordenador de sede</option>
          <option value="SCORE">Placar</option>
          <option value="ADMIN">Administrador</option>
        </select>
      </label>
      <button type="submit" className="btn-primary">
        Criar
      </button>
      {error && <div className="w-full"><ErrorBox message={error} /></div>}
    </form>
  );
}

interface AdminLanguage {
  id: string;
  code: string;
  name: string;
  extensions: string[];
  enabled: boolean;
  detectedVersion: string | null;
  compileCommand: string | null;
  runCommand: string;
  compileTimeLimitSeconds: number;
  timeLimitMultiplier: number;
}

/* ------------------------------------------------------------------ */
/* Inscricoes                                                          */
/* ------------------------------------------------------------------ */

interface TimeElegivel {
  userId: string;
  username: string;
  teamName: string;
  institution: string | null;
  site: string | null;
  room: string | null;
  seat: string | null;
  enabled: boolean;
  unofficial: boolean;
  enrolled: boolean;
}

interface RespostaDeElegiveis {
  total: number;
  page: number;
  pageSize: number;
  enrolledTotal: number;
  teamsTotal: number;
  items: TimeElegivel[];
}

type Situacao = 'todos' | 'inscritos' | 'fora';

const TIMES_POR_PAGINA = 20;

/**
 * Quem participa de qual competicao.
 *
 * Antes so existia "inscrever todos os times", e todo o resto ficava de fora:
 * a equipe que chegou atrasada, o time convidado que so entra na segunda
 * seletiva, a turma que treina numa competicao separada. Aqui da para escolher
 * um por um, com a selecao SOBREVIVENDO a troca de pagina -- marcar dez times e
 * perde-los ao avancar a lista seria pior do que nao ter selecao nenhuma.
 */
function InscricoesTab() {
  const contests = usePolling(() => api.get<{ items: Contest[] }>('/contests'), {
    shouldRefetch: (event) => event.type === 'CONTEST_UPDATED',
  });
  const lista = contests.data?.items ?? [];

  const [contestId, setContestId] = useState<string | null>(null);
  // Sem escolha explicita, trabalha na competicao ativa: e a que o
  // administrador tem em mente em 99% das vezes que abre esta tela.
  const escolhida = lista.find((item) => item.id === contestId) ?? lista.find((item) => item.active);

  const [situacao, setSituacao] = useState<Situacao>('todos');
  const [buscaDigitada, setBuscaDigitada] = useState('');
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());

  const { executar, ocupado } = useAcao();
  const avisos = useAvisos();

  useEffect(() => {
    const timer = setTimeout(() => {
      setBusca(buscaDigitada.trim());
      setPagina(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [buscaDigitada]);

  // Trocar de competicao zera a selecao: manter marcados os times de outra
  // prova e o caminho mais curto para inscrever gente no lugar errado.
  useEffect(() => {
    setSelecionados(new Set());
    setPagina(1);
  }, [escolhida?.id]);

  useEffect(() => setPagina(1), [situacao]);

  const times = usePolling(
    () => {
      if (!escolhida) return Promise.resolve(null);
      return api.get<RespostaDeElegiveis>(
        `/contests/${escolhida.id}/eligible-teams?situacao=${situacao}&page=${pagina}&pageSize=${TIMES_POR_PAGINA}` +
          (busca ? `&search=${encodeURIComponent(busca)}` : ''),
      );
    },
    { shouldRefetch: () => false, deps: [escolhida?.id, situacao, pagina, busca] },
  );

  const itens = times.data?.items ?? [];
  const naPagina = itens.map((time) => time.userId);
  const todosDaPaginaMarcados = naPagina.length > 0 && naPagina.every((id) => selecionados.has(id));

  function alternar(userId: string) {
    setSelecionados((atuais) => {
      const proximo = new Set(atuais);
      if (proximo.has(userId)) proximo.delete(userId);
      else proximo.add(userId);
      return proximo;
    });
  }

  function marcarPagina(marcar: boolean) {
    setSelecionados((atuais) => {
      const proximo = new Set(atuais);
      naPagina.forEach((id) => (marcar ? proximo.add(id) : proximo.delete(id)));
      return proximo;
    });
  }

  async function inscrever() {
    if (!escolhida || selecionados.size === 0) return;
    const resposta = await executar(() =>
      api.post<{ added: number }>(`/contests/${escolhida.id}/teams`, {
        userIds: [...selecionados],
      }),
    );
    if (!resposta) return;
    const jaEstavam = selecionados.size - resposta.added;
    avisos.ok(
      `${resposta.added} time(s) inscrito(s) em "${escolhida.name}".`,
      jaEstavam > 0 ? `${jaEstavam} já estava(m) inscrito(s).` : undefined,
    );
    setSelecionados(new Set());
    times.reload();
  }

  async function remover() {
    if (!escolhida || selecionados.size === 0) return;
    if (
      !window.confirm(
        `Tirar ${selecionados.size} time(s) de "${escolhida.name}"?\n\n` +
          'Quem já submeteu nesta competição não sai -- para esses, use "fora de competição".',
      )
    ) {
      return;
    }
    const resposta = await executar(() =>
      api.post<{ removed: number; skipped: Array<{ teamName: string; reason: string }> }>(
        `/contests/${escolhida.id}/teams/remove`,
        { userIds: [...selecionados] },
      ),
    );
    if (!resposta) return;
    avisos.ok(
      `${resposta.removed} time(s) removido(s) de "${escolhida.name}".`,
      resposta.skipped.length > 0
        ? `Mantidos: ${resposta.skipped.map((item) => item.teamName).join(', ')} (${resposta.skipped[0]?.reason}).`
        : undefined,
    );
    setSelecionados(new Set());
    times.reload();
  }

  async function inscreverTodos() {
    if (!escolhida) return;
    if (!window.confirm(`Inscrever TODOS os times cadastrados em "${escolhida.name}"?`)) return;
    const resposta = await executar(() =>
      api.post<{ added: number }>(`/contests/${escolhida.id}/teams`, { allTeams: true }),
    );
    if (!resposta) return;
    avisos.ok(
      resposta.added > 0
        ? `${resposta.added} time(s) inscrito(s).`
        : 'Nenhum time novo: todos já estavam inscritos.',
    );
    times.reload();
  }

  if (lista.length === 0) {
    return (
      <Card>
        <Empty>
          {contests.loading ? 'Carregando...' : 'Crie uma competição antes de inscrever times.'}
        </Empty>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card
        title="Inscrição de times"
        action={
          <select
            className="input !w-auto !py-1 !text-xs"
            value={escolhida?.id ?? ''}
            onChange={(evento) => setContestId(evento.target.value)}
          >
            {lista.map((competicao) => (
              <option key={competicao.id} value={competicao.id}>
                {competicao.name}
                {competicao.active ? ' (ativa)' : ''}
              </option>
            ))}
          </select>
        }
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Stat label="Inscritos" value={times.data?.enrolledTotal ?? 0} tone="ok" />
          <Stat
            label="Fora"
            value={Math.max(0, (times.data?.teamsTotal ?? 0) - (times.data?.enrolledTotal ?? 0))}
            tone="neutral"
          />
          <Stat label="Selecionados" value={selecionados.size} tone={selecionados.size ? 'accent' : 'neutral'} />

          <div className="ml-auto flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary !py-1.5 !text-xs"
              disabled={ocupado || selecionados.size === 0}
              onClick={() => void inscrever()}
            >
              {ocupado && <Spinner />}
              Inscrever selecionados
            </button>
            <button
              type="button"
              className="btn-ghost !py-1.5 !text-xs text-fail hover:!border-fail"
              disabled={ocupado || selecionados.size === 0}
              onClick={() => void remover()}
            >
              Remover selecionados
            </button>
            <button
              type="button"
              className="btn-ghost !py-1.5 !text-xs"
              disabled={ocupado}
              onClick={() => void inscreverTodos()}
              title="Atalho do dia da prova: inscreve todos os times cadastrados"
            >
              Inscrever todos
            </button>
          </div>
        </div>
      </Card>

      <Card
        title={`Times (${times.data?.total ?? 0})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input !w-56 !py-1 !text-xs"
              placeholder="Buscar time ou instituição"
              value={buscaDigitada}
              onChange={(evento) => setBuscaDigitada(evento.target.value)}
            />
            <select
              className="input !w-auto !py-1 !text-xs"
              value={situacao}
              onChange={(evento) => setSituacao(evento.target.value as Situacao)}
            >
              <option value="todos">Todos</option>
              <option value="inscritos">Só os inscritos</option>
              <option value="fora">Só os que faltam</option>
            </select>
          </div>
        }
      >
        {itens.length === 0 ? (
          <Empty>{listaVaziaDeTimes(times.loading, busca, 'Nenhum time nesta situação.')}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left">
              <tr className="border-b border-base-800 text-[0.68rem] uppercase tracking-caps text-base-400">
                <th className="w-8 py-2">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={todosDaPaginaMarcados}
                    onChange={(evento) => marcarPagina(evento.target.checked)}
                    title="Marcar todos desta página"
                    aria-label="Marcar todos desta página"
                  />
                </th>
                <th className="py-2">Time</th>
                <th className="py-2">Instituição</th>
                <th className="py-2">Lugar</th>
                <th className="py-2">Situação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-base-800">
              {itens.map((time) => (
                <tr
                  key={time.userId}
                  className={`cursor-pointer transition-colors hover:bg-base-850 ${
                    selecionados.has(time.userId) ? 'bg-accent/[0.07]' : ''
                  }`}
                  onClick={() => alternar(time.userId)}
                >
                  <td className="py-2">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={selecionados.has(time.userId)}
                      onChange={() => alternar(time.userId)}
                      onClick={(evento) => evento.stopPropagation()}
                      aria-label={`Selecionar ${time.teamName}`}
                    />
                  </td>
                  <td className="py-2">
                    <div className="font-medium">{time.teamName}</div>
                    <div className="font-mono text-[11px] text-base-400">{time.username}</div>
                  </td>
                  <td className="py-2 text-base-400">{time.institution ?? '-'}</td>
                  <td className="py-2 text-base-400">
                    {[time.site, time.room && `Sala ${time.room}`, time.seat && `Lugar ${time.seat}`]
                      .filter(Boolean)
                      .join(' · ') || '-'}
                  </td>
                  <td className="py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {time.enrolled ? (
                        <span className="chip bg-ok/15 text-ok">inscrito</span>
                      ) : (
                        <span className="chip bg-base-800 text-base-400">fora</span>
                      )}
                      {!time.enabled && <span className="chip bg-fail/15 text-fail">desativado</span>}
                      {time.unofficial && (
                        <span className="chip bg-wait/15 text-wait">fora de competição</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <Paginacao
          page={times.data?.page ?? 1}
          pageSize={times.data?.pageSize ?? TIMES_POR_PAGINA}
          total={times.data?.total ?? 0}
          onChange={setPagina}
          rotulo="times"
        />

        {selecionados.size > 0 && (
          <p className="mt-3 flex flex-wrap items-center gap-3 border-t border-base-800 pt-3 text-xs text-base-400">
            {selecionados.size} time(s) selecionado(s) — a seleção continua valendo ao trocar de
            página ou de filtro.
            <button
              type="button"
              className="underline underline-offset-2 hover:text-base-100"
              onClick={() => setSelecionados(new Set())}
            >
              limpar seleção
            </button>
          </p>
        )}
      </Card>
    </div>
  );
}

function LanguagesTab() {
  const languages = usePolling(() => api.get<{ items: AdminLanguage[] }>('/languages'), {
    shouldRefetch: () => false,
  });

  return (
    <Card title="Linguagens aceitas">
      <div className="space-y-3">
        {(languages.data?.items ?? []).map((language) => (
          <div
            key={language.id}
            className="border border-base-800 bg-base-850/40 p-3"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">{language.name}</span>
              <span className="font-mono text-xs text-base-400">
                {language.extensions.map((ext) => `.${ext}`).join(' ')}
              </span>
              <span className="text-xs text-base-400">
                limite x{language.timeLimitMultiplier} - compilação até{' '}
                {language.compileTimeLimitSeconds}s
              </span>
              <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={language.enabled}
                  onChange={(event) =>
                    void api
                      .put(`/languages/${language.id}`, { enabled: event.target.checked })
                      .then(languages.reload)
                  }
                />
                habilitada
              </label>
            </div>
            <div className="mt-2 space-y-1 font-mono text-[11px] text-base-400">
              {language.compileCommand && <div>compilar: {language.compileCommand}</div>}
              <div>executar: {language.runCommand}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-base-400">
        Desabilitar uma linguagem impede novas submissões nela, mas não afeta as já enviadas.
      </p>
    </Card>
  );
}

interface JudgeHost {
  hostname: string;
  enabled: boolean;
  lastSeenSecondsAgo: number;
  responding: boolean;
  stopped: boolean;
  working: boolean;
  totalJudged: number;
  version: string | null;
  languages: string | null;
}

/**
 * Traduz o estado de um autojudge para o que a tela mostra.
 *
 * Sao quatro situacoes diferentes e so uma delas e alarme: desligado de
 * proposito fica cinza, quem caiu de verdade fica vermelho.
 */
function estadoDoAutojudge(host: JudgeHost) {
  if (host.working) {
    return {
      ponto: 'bg-ok',
      chip: 'bg-ok/15 text-ok',
      rotulo: 'julgando',
      explicacao: 'respondendo e habilitado: está julgando',
    };
  }
  if (host.responding) {
    return {
      ponto: 'bg-wait',
      chip: 'bg-wait/15 text-wait',
      rotulo: 'desabilitado',
      explicacao: 'respondendo, mas desabilitado: não pega trabalho',
    };
  }
  if (host.stopped) {
    return {
      ponto: 'bg-base-600',
      chip: 'bg-base-800 text-base-400',
      rotulo: 'desligado',
      explicacao: 'desligado de propósito: a vaga volta quando a máquina subir',
    };
  }
  return {
    ponto: 'bg-fail',
    chip: 'bg-fail/15 text-fail',
    rotulo: 'sem resposta',
    explicacao: 'parou de responder sem desligar direito',
  };
}

function JudgeHostsTab() {
  const hosts = usePolling(
    () =>
      api.get<{
        hosts: JudgeHost[];
        queue: { queued: number; claimed: number; failed: number };
      }>('/judging/hosts'),
    { intervalMs: 10_000, shouldRefetch: (event) => event.type === 'JUDGE_HOST_UPDATED' },
  );

  const { executar } = useAcao();
  const avisos = useAvisos();
  const list = hosts.data?.hosts ?? [];
  // "Julgando" exige responder E estar habilitado. Contar so o heartbeat
  // fazia o painel dizer "2 de 2" logo apos desabilitar um deles.
  const julgando = list.filter((host) => host.working).length;
  const respondendo = list.filter((host) => host.responding).length;
  // Caiu e diferente de foi desligado: so o primeiro merece alarme.
  const caidos = list.filter((host) => !host.responding && !host.stopped).length;
  const fora = list.filter((host) => !host.responding).length;

  return (
    <div className="space-y-4">
      {julgando === 0 && list.length > 0 && (
        <ErrorBox
          message={
            respondendo === 0
              ? 'Nenhum autojudge está respondendo. As submissões não serão julgadas até voltar.'
              : 'Todos os autojudges estão desabilitados. Nada será julgado até habilitar ao menos um.'
          }
        />
      )}
      {julgando > 0 && caidos > 0 && (
        <ErrorBox
          message={`${caidos} autojudge(s) pararam de responder sem desligar direito. Confira a máquina antes da prova.`}
        />
      )}
      {list.length === 0 && (
        <ErrorBox message="Nenhum autojudge registrado. Suba o serviço judge antes da prova." />
      )}

      <Card
        title={`Autojudges — ${julgando} julgando, ${respondendo} respondendo, ${list.length} registrados`}
        action={
          fora > 0 ? (
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 !text-xs"
              title="Apaga do painel as linhas que não respondem, como containers de teste já encerrados"
              onClick={() => {
                if (!window.confirm(`Limpar ${fora} autojudge(s) fora do ar do painel?`)) return;
                void executar(() =>
                  api.post<{ removed: number }>('/judging/hosts/prune', {}),
                ).then((resposta) => {
                  if (resposta) avisos.ok(`${resposta.removed} registro(s) removido(s) do painel.`);
                  hosts.reload();
                });
              }}
            >
              Limpar fora do ar ({fora})
            </button>
          ) : undefined
        }
      >
        <div className="space-y-3">
          {list.map((host) => {
            const estado = estadoDoAutojudge(host);
            return (
            <div
              key={host.hostname}
              className={`flex flex-wrap items-center gap-3 border bg-base-850/40 p-3 ${
                host.working ? 'border-base-800' : 'border-base-700'
              }`}
            >
              <span className={`h-2.5 w-2.5 ${estado.ponto}`} title={estado.explicacao} />
              <span className="font-mono text-sm">{host.hostname}</span>

              <span className={`chip ${estado.chip}`}>{estado.rotulo}</span>

              <span className="text-xs text-base-400">
                visto há {host.lastSeenSecondsAgo}s · {host.totalJudged} julgadas
              </span>
              {host.version && <span className="chip bg-base-800 text-base-400">v{host.version}</span>}

              <div className="ml-auto flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={host.enabled}
                    onChange={(event) => {
                      const habilitar = event.target.checked;
                      void executar(
                        () =>
                          api.post(`/judging/hosts/${host.hostname}/enabled`, {
                            enabled: habilitar,
                          }),
                        habilitar
                          ? `${host.hostname} habilitado: voltou a pegar submissões.`
                          : `${host.hostname} desabilitado: não pega mais submissões.`,
                      ).then(hosts.reload);
                    }}
                  />
                  habilitado
                </label>

                {!host.responding && (
                  <button
                    type="button"
                    className="btn-ghost !px-2 !py-1 !text-xs"
                    title="Tira do painel a máquina que foi desativada"
                    onClick={() => {
                      if (!window.confirm(`Remover o registro de ${host.hostname}?`)) return;
                      void executar(
                        () => api.delete(`/judging/hosts/${host.hostname}`),
                        `${host.hostname} removido do painel.`,
                      ).then(hosts.reload);
                    }}
                  >
                    Remover
                  </button>
                )}
              </div>

              {host.languages && (
                <pre className="w-full whitespace-pre-wrap font-mono text-[10px] text-base-600">
                  {host.languages}
                </pre>
              )}
            </div>
            );
          })}
        </div>

        <div className="mt-5 border-t border-base-800 pt-4 text-xs text-base-400">
          <p className="mb-2">
            Autojudge não se cria pela tela: ele é um serviço que se registra sozinho ao subir.
            Para ter mais, aumente as réplicas no servidor —{' '}
            <strong className="text-base-200">funciona com o sistema no ar</strong>:
          </p>
          <pre className="bg-base-950 p-3 font-mono text-[11px] text-base-200">
            docker compose up -d --scale judge=6
          </pre>
          <p className="mt-2">
            Regra prática: <strong className="text-base-200">(núcleos do servidor − 2) / 2</strong>.
            Para tirar um de operação sem mexer no servidor, desabilite acima — ele para de pegar
            submissões mas continua registrado.
          </p>
        </div>
      </Card>

      <Card title="Fila de julgamento">
        <dl className="grid grid-cols-3 gap-3 text-sm">
          <Field label="Aguardando" value={String(hosts.data?.queue.queued ?? 0)} />
          <Field label="Em julgamento" value={String(hosts.data?.queue.claimed ?? 0)} />
          <Field label="Falharam" value={String(hosts.data?.queue.failed ?? 0)} />
        </dl>
      </Card>
    </div>
  );
}

function BackupTab() {
  const backups = usePolling(
    () => api.get<{ items: Array<{ name: string; bytes: number; createdAt: string }> }>('/backup'),
    { intervalMs: 60_000, shouldRefetch: () => false },
  );
  const contests = usePolling(() => api.get<{ items: Contest[] }>('/contests'), {
    shouldRefetch: () => false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function createBackup() {
    setBusy(true);
    setError(null);
    try {
      const response = await api.post<{ name: string; bytes: number }>('/backup');
      setMessage(`Backup ${response.name} criado (${bytes(response.bytes)}).`);
      backups.reload();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Falha ao gerar o backup.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {message && <SuccessBox>{message}</SuccessBox>}
      {error && <ErrorBox message={error} />}

      <Card
        title="Backup completo (banco + arquivos)"
        action={
          <button type="button" className="btn-primary !py-1.5 !text-xs" onClick={() => void createBackup()} disabled={busy}>
            {busy && <Spinner />}
            Gerar agora
          </button>
        }
      >
        <p className="mb-4 text-sm text-base-400">
          Durante a prova, gere um backup a cada 10 minutos e copie pelo menos um para fora do
          servidor. O runbook em docs/OPERACAO.md tem o comando pronto para o cron.
        </p>
        {(backups.data?.items ?? []).length === 0 ? (
          <Empty>Nenhum backup ainda.</Empty>
        ) : (
          <ul className="space-y-1 text-sm">
            {backups.data!.items.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-4 py-1">
                <span className="font-mono text-xs">{item.name}</span>
                <span className="text-xs text-base-400">{bytes(item.bytes)}</span>
                <a href={`/api/backup/${item.name}`} className="btn-ghost !px-2 !py-1 !text-xs">
                  Baixar
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Exportar resultados">
        <div className="space-y-2">
          {(contests.data?.items ?? []).map((contest) => (
            <div
              key={contest.id}
              className="flex flex-wrap items-center gap-3 border border-base-800 bg-base-850/40 p-3 text-sm"
            >
              <span className="flex-1 font-medium">{contest.name}</span>
              <a href={`/api/backup/export/${contest.id}`} className="btn-ghost !px-2 !py-1 !text-xs">
                JSON completo
              </a>
              <a
                href={`/api/backup/export/${contest.id}/csv`}
                className="btn-ghost !px-2 !py-1 !text-xs"
              >
                Placar em CSV
              </a>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function AuditTab() {
  const [pagina, setPagina] = useState(1);
  const log = usePolling(
    () =>
      api.get<{
        total: number;
        page: number;
        pageSize: number;
        items: Array<{
          id: string;
          action: string;
          entityType: string;
          detail: unknown;
          createdAt: string;
          ip: string | null;
          actor: { username: string; fullName: string; role: string } | null;
        }>;
      }>(`/users/audit/log?page=${pagina}&pageSize=50`),
    { intervalMs: 30_000, shouldRefetch: () => false, deps: [pagina] },
  );

  return (
    <Card title={`Trilha de auditoria (${log.data?.total ?? 0})`}>
      <p className="mb-4 text-sm text-base-400">
        Todo julgamento, rejulgamento, mudança de horário e criação de usuário fica registrado aqui.
        É o que sustenta a resposta a um recurso depois da prova.
      </p>
      <div className="max-h-[36rem] overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-base-900 text-left uppercase tracking-wide text-base-400">
            <tr>
              <th className="py-2">Quando</th>
              <th className="py-2">Quem</th>
              <th className="py-2">Ação</th>
              <th className="py-2">Detalhe</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-base-800 font-mono">
            {(log.data?.items ?? []).map((entry) => (
              <tr key={entry.id}>
                <td className="py-1.5 pr-3 text-base-400">
                  {new Date(entry.createdAt).toLocaleTimeString('pt-BR')}
                </td>
                <td className="py-1.5 pr-3">{entry.actor?.username ?? 'sistema'}</td>
                <td className="py-1.5 pr-3">{entry.action}</td>
                <td className="max-w-md truncate py-1.5 text-base-400">
                  {entry.detail ? JSON.stringify(entry.detail) : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Paginacao
        page={log.data?.page ?? 1}
        pageSize={log.data?.pageSize ?? 50}
        total={log.data?.total ?? 0}
        onChange={setPagina}
        rotulo="registros"
      />
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-base-400">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="accent-accent"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** Converte ISO em valor aceito por input datetime-local (hora local). */
function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
