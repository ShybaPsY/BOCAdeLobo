import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { api, sleep } from './api-client.js';
import { config, log } from './config.js';
import { judgeHostname, nomeFixadoPeloOperador, setJudgeHostname } from './identity.js';
import { checkDockerAvailable, readSandboxVersions } from './docker.js';
import { InfrastructureError, judgeTask } from './judge.js';

/**
 * Laco principal do autojudge.
 *
 * Pede trabalho a API, julga, devolve o resultado. Nunca acessa o banco: da
 * para rodar autojudges em outras maquinas da sala sem expor o Postgres.
 *
 * Podem existir varios autojudges em paralelo -- a fila usa SKIP LOCKED, entao
 * cada submissao vai para um so.
 */

const VERSION = '1.0.0';
let running = true;
let currentTaskId: string | null = null;

async function main(): Promise<void> {
  log.info(`BOCAdeLobo autojudge ${VERSION}`);
  log.info(`API: ${config.API_URL} | imagem: ${config.SANDBOX_IMAGE}`);

  await mkdir(join(config.JUDGE_WORK_DIR, 'runs'), { recursive: true });
  await mkdir(join(config.JUDGE_WORK_DIR, 'cache'), { recursive: true });

  const docker = await checkDockerAvailable();
  if (!docker.ok) {
    log.error(docker.message);
    log.error('O autojudge não pode julgar sem Docker. Encerrando.');
    process.exit(1);
  }
  log.info(docker.message);

  const versions = await readSandboxVersions().catch(() => 'versões indisponíveis');
  log.info(`Linguagens no sandbox:\n${versions}`);

  // Espera a API subir: em docker compose o autojudge costuma vencer a corrida.
  for (let attempt = 1; ; attempt += 1) {
    try {
      // Sem nome definido pelo operador, pede uma vaga: assim um restart volta
      // como "autojudge-01" em vez de abrir mais uma linha no painel.
      if (!nomeFixadoPeloOperador) {
        const vaga = await api.slot(VERSION, versions);
        setJudgeHostname(vaga.hostname);
        log.info(vaga.reused ? `Assumi a vaga ${vaga.hostname}.` : `Nova vaga ${vaga.hostname}.`);
      }

      const registered = await api.register(VERSION, versions);
      if (!registered.enabled) {
        log.warn('Este autojudge está desabilitado no painel. Aguardando liberação.');
      }
      break;
    } catch (error) {
      log.warn(`API ainda não respondeu (tentativa ${attempt}): ${(error as Error).message}`);
      await sleep(Math.min(5000 * attempt, 30_000));
    }
  }
  log.info(`Registrado na API como "${judgeHostname()}". Aguardando submissões.`);

  // Heartbeat separado do julgamento: mantem o lease vivo enquanto um problema
  // com muitos casos de teste demora, e avisa o painel que estamos vivos.
  const heartbeat = setInterval(() => {
    void api
      .heartbeat(currentTaskId ?? undefined)
      .catch((error: Error) => log.debug(`heartbeat falhou: ${error.message}`));
  }, 20_000);
  heartbeat.unref();

  let idleSince = Date.now();

  while (running) {
    let claimed: Awaited<ReturnType<typeof api.claim>> | null = null;
    try {
      claimed = await api.claim();
    } catch (error) {
      log.warn(`Falha ao pedir trabalho: ${(error as Error).message}`);
      await sleep(3000);
      continue;
    }

    const task = claimed.task;
    if (!task) {
      if (claimed.reason) {
        log.warn(claimed.reason);
        await sleep(10_000);
        continue;
      }
      // Fila vazia: espera curta o bastante para o time nao sentir atraso.
      if (Date.now() - idleSince > 300_000) {
        log.debug('Fila vazia.');
        idleSince = Date.now();
      }
      await sleep(config.POLL_INTERVAL_MS);
      continue;
    }

    idleSince = Date.now();
    currentTaskId = task.id;
    const started = Date.now();

    log.info(
      `Julgando run #${task.submission.number} (${task.language.name}, problema ${task.problem.letter}, ${task.testCases.length} casos)`,
    );

    try {
      const outcome = await judgeTask(task);

      await api.reportResult({
        taskId: task.id,
        submissionId: task.submission.id,
        verdict: outcome.verdict,
        executionTimeMs: outcome.executionTimeMs,
        cpuTimeMs: outcome.cpuTimeMs,
        memoryKb: outcome.memoryKb,
        failedTestIndex: outcome.failedTestIndex,
        totalTests: outcome.totalTests,
        passedTests: outcome.passedTests,
        compileOutput: outcome.compileOutput,
        judgeMessage: outcome.judgeMessage,
        testResults: outcome.testResults,
      });

      log.info(
        `Run #${task.submission.number}: ${outcome.verdict} (${Date.now() - started} ms, ${outcome.passedTests}/${outcome.totalTests} casos)`,
      );
    } catch (error) {
      const message = (error as Error).message ?? String(error);

      if (error instanceof InfrastructureError) {
        // Problema nosso, nao do time: devolve para a fila.
        log.error(`Falha de infraestrutura na run #${task.submission.number}: ${message}`);
        await api.abandon(task.id, message, false).catch(() => undefined);
      } else {
        // Erro inesperado. Tambem devolvemos a fila -- depois de esgotar as
        // tentativas a API marca a submissao para atencao de um juiz humano,
        // que e melhor do que reprovar o time por um bug nosso.
        log.error(`Erro inesperado na run #${task.submission.number}: ${message}`);
        log.debug(error);
        await api.abandon(task.id, message, false).catch(() => undefined);
      }
    } finally {
      currentTaskId = null;
    }
  }

  clearInterval(heartbeat);
  await soltarVaga();
}

/**
 * Devolve a vaga no painel.
 *
 * Depois do trabalho, nunca antes: o heartbeat de uma submissao ainda em curso
 * marcaria a vaga como viva de novo e desfaria a devolucao. Roda uma vez so --
 * o laco e o sinal podem chegar aqui os dois.
 */
let vagaDevolvida = false;
async function soltarVaga(): Promise<void> {
  if (vagaDevolvida) return;
  vagaDevolvida = true;
  await api
    .release()
    .catch((error: Error) => log.debug(`não consegui devolver a vaga: ${error.message}`));
}

function shutdown(signal: string): void {
  log.info(`Recebi ${signal}, encerrando depois da submissão atual.`);
  running = false;
  // Se estiver ocioso, sai logo; se estiver julgando, o laco termina o ciclo.
  setTimeout(
    () => {
      void soltarVaga().finally(() => process.exit(0));
    },
    currentTaskId ? 60_000 : 1500,
  ).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  log.error('Promessa rejeitada sem tratamento:', reason);
});

main().catch((error) => {
  log.error('Autojudge morreu:', error);
  process.exit(1);
});
