'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { waiting } from '@/lib/format';
import { useNotificacoes } from '@/lib/notificacoes';
import { usePolling } from '@/lib/realtime';
import { Shell } from '@/components/Shell';
import {
  Balloon,
  Card,
  Empty,
  LiveDot,
  Paginacao,
  Spinner,
  Stat,
  Tabs,
} from '@/components/ui';

interface BalloonItem {
  id: string;
  status: 'PENDING' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED';
  firstToSolve: boolean;
  solvedCount: number;
  createdAt: string;
  waitingSeconds: number;
  team: {
    id: string;
    name: string;
    institution: string | null;
    seat: string | null;
    room: string | null;
    site: { id: string; name: string } | null;
  };
  problem: { letter: string; name: string; colorName: string; colorHex: string };
  handledBy: { username: string; fullName: string } | null;
}

interface PrintJob {
  id: string;
  fileName: string;
  bytes: number;
  status: string;
  createdAt: string;
  team?: { name: string; seat: string | null; room: string | null; site: string | null };
}

/**
 * Painel da equipe de apoio.
 *
 * Duas filas que a organizacao precisa enxergar de longe: baloes a entregar e
 * impressoes a levar. O fluxo do balao tem um estado intermediario ("peguei")
 * de proposito -- sem ele, dois voluntarios saem com o mesmo balao, que e o
 * erro classico em competicao grande.
 */
export default function StaffPage() {
  const [tab, setTab] = useState<'baloes' | 'impressao'>('baloes');

  return (
    <Shell allow={['ADMIN', 'STAFF', 'SITE', 'JUDGE']} wide>
      <Tabs
        tabs={[
          { id: 'baloes', label: 'Balões' },
          { id: 'impressao', label: 'Impressão' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'baloes' ? <BalloonBoard /> : <PrintBoard />}
    </Shell>
  );
}

interface RespostaDeBaloes {
  summary: Record<string, number>;
  total: number;
  page: number;
  pageSize: number;
  items: BalloonItem[];
}

const ENTREGUES_POR_PAGINA = 12;

function BalloonBoard() {
  const [paginaEntregues, setPaginaEntregues] = useState(1);

  const mudouBalao = (event: { type: string }) =>
    event.type === 'BALLOON_CREATED' || event.type === 'BALLOON_UPDATED';

  /**
   * Duas consultas de naturezas opostas.
   *
   * A fila de trabalho vem inteira -- um balao que sai da vista e um time
   * esperando sem ninguem saber. Os entregues so crescem: ao fim da prova sao
   * centenas, e ninguem rola essa coluna atras de nada. Esses vao paginados e
   * do mais recente para o mais antigo, que e a ordem em que se confere.
   */
  const fila = usePolling(
    () => api.get<RespostaDeBaloes>('/balloons?statuses=PENDING,IN_TRANSIT&pageSize=200'),
    { shouldRefetch: mudouBalao },
  );
  const entregues = usePolling(
    () =>
      api.get<RespostaDeBaloes>(
        `/balloons?statuses=DELIVERED&newestFirst=true&page=${paginaEntregues}&pageSize=${ENTREGUES_POR_PAGINA}`,
      ),
    { shouldRefetch: mudouBalao, deps: [paginaEntregues] },
  );

  const balloons = {
    data: fila.data,
    live: fila.live,
    loading: fila.loading,
    reload: () => {
      fila.reload();
      entregues.reload();
    },
  };

  const [busyId, setBusyId] = useState<string | null>(null);
  // O som e o aviso do sistema agora saem da central de notificacoes, que
  // escuta os eventos em qualquer tela. Duplicar aqui faria o mesmo balao
  // tocar duas vezes; a caixa continua na tela porque e aqui que quem
  // entrega os baloes vai procurar por ela.
  const { som, definirSom } = useNotificacoes();

  async function move(id: string, status: BalloonItem['status']) {
    setBusyId(id);
    try {
      await api.post(`/balloons/${id}/status`, { status });
      balloons.reload();
    } finally {
      setBusyId(null);
    }
  }

  const naFila = fila.data?.items ?? [];
  const columns: Array<{
    status: BalloonItem['status'];
    title: string;
    hint: string;
    itens: BalloonItem[];
    total: number;
    vazio: string;
  }> = [
    {
      status: 'PENDING',
      title: 'A entregar',
      hint: 'Clique em "Peguei" ao sair com o balão',
      itens: naFila.filter((item) => item.status === 'PENDING'),
      total: balloons.data?.summary.PENDING ?? 0,
      vazio: 'Nenhum balão esperando.',
    },
    {
      status: 'IN_TRANSIT',
      title: 'Em rota',
      hint: 'Alguém já saiu com este balão',
      itens: naFila.filter((item) => item.status === 'IN_TRANSIT'),
      total: balloons.data?.summary.IN_TRANSIT ?? 0,
      vazio: 'Nada aqui.',
    },
    {
      status: 'DELIVERED',
      title: 'Entregues',
      hint: '',
      itens: entregues.data?.items ?? [],
      total: entregues.data?.total ?? 0,
      vazio: 'Nada aqui.',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-6">
          <Stat label="Aguardando" value={balloons.data?.summary.PENDING ?? 0} tone="wait" />
          <Stat label="Em rota" value={balloons.data?.summary.IN_TRANSIT ?? 0} tone="accent" />
          <Stat label="Entregues" value={balloons.data?.summary.DELIVERED ?? 0} tone="ok" />
        </div>
        <div className="ml-auto flex items-center gap-4">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-base-400">
            <input
              type="checkbox"
              className="accent-accent"
              checked={som}
              onChange={(event) => definirSom(event.target.checked)}
            />
            Avisar com som
          </label>
          <LiveDot live={balloons.live} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {columns.map((column) => {
          const columnItems = column.itens;
          return (
            <Card
              key={column.status}
              title={`${column.title} (${column.total})`}
              className="max-h-[calc(100vh-18rem)] overflow-y-auto"
            >
              {columnItems.length === 0 ? (
                <Empty>{column.vazio}</Empty>
              ) : (
                <ul className="space-y-3">
                  {columnItems.map((item) => (
                    <li
                      key={item.id}
                      className={`animate-slide-up border p-3 ${
                        item.firstToSolve
                          ? 'border-first/50 bg-first/5'
                          : 'border-base-800 bg-base-850/40'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <Balloon
                          colorHex={item.problem.colorHex}
                          letter={item.problem.letter}
                          size="lg"
                          floating={item.status === 'PENDING'}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">{item.team.name}</div>
                          <div className="text-xs text-base-400">
                            {[
                              item.team.site?.name,
                              item.team.room && `Sala ${item.team.room}`,
                              item.team.seat && `Lugar ${item.team.seat}`,
                            ]
                              .filter(Boolean)
                              .join(' - ') || 'Sem lugar cadastrado'}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="chip bg-base-800 text-base-200">
                              {item.problem.colorName}
                            </span>
                            {item.firstToSolve && (
                              <span className="chip bg-first/20 text-first">primeiro a resolver</span>
                            )}
                            <span className="chip bg-base-800 text-base-400">
                              {/* Nada de "3o": a etiqueta e caixa alta em fonte
                                  condensada, e ali o "o" vira "0" -- "10 problema
                                  do time" foi lido como o problema numero dez. */}
                              balão {item.solvedCount} do time
                            </span>
                            {item.status === 'PENDING' && (
                              <span
                                className={`chip ${
                                  item.waitingSeconds > 600
                                    ? 'bg-fail/15 text-fail'
                                    : 'bg-base-800 text-base-400'
                                }`}
                              >
                                esperando {waiting(item.waitingSeconds)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex gap-2">
                        {item.status === 'PENDING' && (
                          <button
                            type="button"
                            className="btn-primary flex-1 !py-1.5 !text-xs"
                            disabled={busyId === item.id}
                            onClick={() => void move(item.id, 'IN_TRANSIT')}
                          >
                            {busyId === item.id && <Spinner />}
                            Peguei
                          </button>
                        )}
                        {item.status === 'IN_TRANSIT' && (
                          <>
                            <button
                              type="button"
                              className="btn-ok flex-1 !py-1.5 !text-xs"
                              disabled={busyId === item.id}
                              onClick={() => void move(item.id, 'DELIVERED')}
                            >
                              Entreguei
                            </button>
                            <button
                              type="button"
                              className="btn-ghost !py-1.5 !text-xs"
                              disabled={busyId === item.id}
                              onClick={() => void move(item.id, 'PENDING')}
                              title="Devolver para a fila"
                            >
                              Devolver
                            </button>
                          </>
                        )}
                        {item.status === 'DELIVERED' && item.handledBy && (
                          <span className="text-xs text-base-400">
                            por {item.handledBy.fullName}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {column.hint && columnItems.length > 0 && (
                <p className="mt-3 text-[11px] text-base-600">{column.hint}</p>
              )}
              {column.status === 'DELIVERED' && (
                <Paginacao
                  page={entregues.data?.page ?? 1}
                  pageSize={entregues.data?.pageSize ?? ENTREGUES_POR_PAGINA}
                  total={column.total}
                  onChange={setPaginaEntregues}
                  rotulo="baloes"
                />
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function PrintBoard() {
  const [pagina, setPagina] = useState(1);
  const jobs = usePolling(
    () => api.get<{ items: PrintJob[]; total: number; page: number; pageSize: number }>(
      `/printing?page=${pagina}&pageSize=25`,
    ),
    {
      shouldRefetch: (event) =>
        event.type === 'PRINT_JOB_CREATED' || event.type === 'PRINT_JOB_UPDATED',
      deps: [pagina],
    },
  );

  async function move(id: string, status: string) {
    await api.post(`/printing/${id}/status`, { status });
    jobs.reload();
  }

  const items = jobs.data?.items ?? [];

  return (
    <Card title={`Fila de impressão (${jobs.data?.total ?? 0})`}>
      {items.length === 0 ? (
        <Empty>Nenhum pedido de impressão.</Empty>
      ) : (
        <ul className="space-y-2">
          {items.map((job) => (
            <li
              key={job.id}
              className="flex flex-wrap items-center gap-3 border border-base-800 bg-base-850/40 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{job.team?.name ?? 'Time'}</div>
                <div className="text-xs text-base-400">
                  {job.fileName}
                  {job.team?.room ? ` - Sala ${job.team.room}` : ''}
                  {job.team?.seat ? ` - Lugar ${job.team.seat}` : ''}
                </div>
              </div>

              <a
                href={`/api/printing/${job.id}/file`}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost !py-1.5 !text-xs"
              >
                Abrir para imprimir
              </a>

              {job.status === 'PENDING' && (
                <button
                  type="button"
                  className="btn-primary !py-1.5 !text-xs"
                  onClick={() => void move(job.id, 'PRINTING')}
                >
                  Imprimindo
                </button>
              )}
              {job.status === 'PRINTING' && (
                <button
                  type="button"
                  className="btn-ok !py-1.5 !text-xs"
                  onClick={() => void move(job.id, 'DELIVERED')}
                >
                  Entreguei
                </button>
              )}
              {job.status === 'DELIVERED' && (
                <span className="chip bg-ok/15 text-ok">entregue</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Paginacao
        page={jobs.data?.page ?? 1}
        pageSize={jobs.data?.pageSize ?? 25}
        total={jobs.data?.total ?? 0}
        onChange={setPagina}
        rotulo="pedidos"
      />
    </Card>
  );
}
