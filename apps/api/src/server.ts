import { buildApp } from './app.js';
import { prisma } from './db.js';
import { env } from './env.js';
import { ensureStorage } from './lib/storage.js';
import { purgeExpiredSessions } from './services/auth.service.js';
import { realtime } from './services/events.js';
import { requeueExpired } from './services/queue.service.js';

async function main(): Promise<void> {
  await ensureStorage();
  await prisma.$connect();
  await realtime.start();

  const app = await buildApp();

  // Manutencao periodica: devolve tarefas orfas para a fila e limpa sessoes
  // vencidas. Intervalo curto porque perder um autojudge no meio da prova nao
  // pode travar submissao de ninguem.
  const maintenance = setInterval(() => {
    void (async () => {
      try {
        const requeued = await requeueExpired();
        if (requeued > 0) app.log.warn({ requeued }, 'tarefas de julgamento devolvidas a fila');
        await purgeExpiredSessions();
      } catch (error) {
        app.log.error({ err: error }, 'falha na manutenção periódica');
      }
    })();
  }, 30_000);
  maintenance.unref();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'encerrando');
    clearInterval(maintenance);
    await app.close().catch(() => undefined);
    await realtime.stop().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info(`BOCAdeLobo API ouvindo em ${env.HOST}:${env.PORT}`);
}

main().catch((error) => {
  console.error('Falha ao iniciar a API:', error);
  process.exit(1);
});
