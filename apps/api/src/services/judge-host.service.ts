import { prisma } from '../db.js';

/**
 * Identidade dos autojudges.
 *
 * Em container o nome de host e o id do container e muda a cada subida, entao
 * registrar por ele enchia o painel de linhas mortas. O autojudge sem nome
 * fixo pede uma vaga a API (autojudge-01, autojudge-02, ...), que volta a
 * ficar livre no desligamento limpo ou depois de um minuto sem sinal.
 */

const PREFIXO = 'autojudge-';

/** Mesmo limite que o painel usa para dizer "sem resposta". */
export const SILENCIO_MS = 60_000;

function nomeDaVaga(numero: number): string {
  return `${PREFIXO}${String(numero).padStart(2, '0')}`;
}

function numeroDaVaga(hostname: string): number | null {
  if (!hostname.startsWith(PREFIXO)) return null;
  const resto = hostname.slice(PREFIXO.length);
  if (!/^\d+$/.test(resto)) return null;
  return Number.parseInt(resto, 10);
}

export interface VagaAlocada {
  hostname: string;
  enabled: boolean;
  reused: boolean;
}

/**
 * Entrega uma vaga a um autojudge que esta subindo: reaproveita a menor livre
 * ou cria a proxima. O advisory lock evita que dois autojudges subindo juntos
 * (o normal com `--scale judge=4`) recebam o mesmo nome.
 */
export async function allocateJudgeSlot(input: {
  version?: string | null;
  languages?: string | null;
}): Promise<VagaAlocada> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bocadelobo:vaga-autojudge'))`;

    const hosts = await tx.judgeHost.findMany();
    const vagas = hosts
      .map((host) => ({ host, numero: numeroDaVaga(host.hostname) }))
      .filter((item): item is { host: (typeof hosts)[number]; numero: number } => item.numero !== null)
      .sort((a, b) => a.numero - b.numero);

    const limite = new Date(Date.now() - SILENCIO_MS);
    const livre = vagas.find(
      (item) => item.host.stoppedAt !== null || item.host.lastSeenAt.getTime() < limite.getTime(),
    );

    const dados = {
      lastSeenAt: new Date(),
      stoppedAt: null,
      activeTaskId: null,
      version: input.version ?? null,
      languages: input.languages ?? null,
    };

    if (livre) {
      // `enabled` nao entra aqui de proposito: se a organizacao desabilitou
      // esta vaga, a decisao continua valendo depois do restart.
      const host = await tx.judgeHost.update({ where: { id: livre.host.id }, data: dados });
      return { hostname: host.hostname, enabled: host.enabled, reused: true };
    }

    const ocupados = new Set(vagas.map((item) => item.numero));
    let numero = 1;
    while (ocupados.has(numero)) numero += 1;

    const host = await tx.judgeHost.create({
      data: { hostname: nomeDaVaga(numero), ...dados },
    });
    return { hostname: host.hostname, enabled: host.enabled, reused: false };
  });
}

/**
 * Devolve a vaga no desligamento limpo. Marca como parada em vez de apagar,
 * para a linha aparecer em cinza no painel e nao como alarme.
 */
export async function releaseJudgeSlot(hostname: string): Promise<boolean> {
  const { count } = await prisma.judgeHost.updateMany({
    where: { hostname },
    data: { stoppedAt: new Date(), activeTaskId: null },
  });
  return count > 0;
}

/** Apaga do painel os autojudges que nao estao respondendo. */
export async function pruneJudgeHosts(): Promise<number> {
  const { count } = await prisma.judgeHost.deleteMany({
    where: {
      OR: [
        { stoppedAt: { not: null } },
        { lastSeenAt: { lt: new Date(Date.now() - SILENCIO_MS) } },
      ],
    },
  });
  return count;
}
