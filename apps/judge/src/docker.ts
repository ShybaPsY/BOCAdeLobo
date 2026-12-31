import { spawn } from 'node:child_process';
import { config, log } from './config.js';

/**
 * Camada fina sobre o CLI do Docker.
 *
 * Usamos o CLI em vez da API HTTP de proposito: e o mesmo comando que a
 * organizacao vai digitar para depurar as 2h da manha, e nao adiciona uma
 * biblioteca cliente que pode ficar incompativel com a versao do daemon.
 */

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export async function runProcess(
  command: string,
  args: string[],
  options: { timeoutMs?: number; input?: string } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timeout = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeoutMs)
      : null;

    child.stdout.on('data', (chunk: Buffer) => {
      // Limita o que guardamos: a saida util do docker e sempre curta.
      if (stdout.length < 1_000_000) stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 1_000_000) stderr += chunk.toString();
    });

    child.on('error', (error) => {
      if (timeout) clearTimeout(timeout);
      reject(error);
    });

    child.on('close', (code, signal) => {
      if (timeout) clearTimeout(timeout);
      resolve({ code, signal, stdout, stderr, timedOut });
    });

    if (options.input !== undefined) {
      child.stdin.end(options.input);
    } else {
      child.stdin.end();
    }
  });
}

export interface ContainerOptions {
  name: string;
  workDir: string;
  memoryMb: number;
  ttlSeconds: number;
}

/**
 * Sobe um container que fica vivo durante o julgamento de UMA submissao.
 *
 * Um container por submissao (em vez de um por caso de teste) porque o custo
 * de subir container e alto: com 40 casos de teste seriam 20 segundos so de
 * sobrecarga. Cada caso roda por `docker exec`, que custa poucos milissegundos.
 */
export async function startContainer(options: ContainerOptions): Promise<string> {
  const args = [
    'run',
    '--detach',
    '--name',
    options.name,
    // Sem rede: a submissao nao fala com o mundo nem com a API.
    '--network',
    'none',
    // Sem swap: memory-swap igual a memory desliga a troca para disco, que
    // deixaria o tempo de execucao imprevisivel.
    `--memory=${options.memoryMb}m`,
    `--memory-swap=${options.memoryMb}m`,
    `--cpus=${config.JUDGE_CPUS}`,
    // Defesa principal contra fork bomb: RLIMIT_NPROC e por UID e nao basta.
    `--pids-limit=${config.JUDGE_PIDS_LIMIT}`,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--ulimit',
    // 1 e nao 0: ver o RLIMIT_CORE no boxrun.c.
    'core=1',
    // Raiz somente leitura; o unico lugar gravavel e /box e um /tmp pequeno.
    '--read-only',
    '--tmpfs',
    '/tmp:rw,size=64m,mode=1777',
    '--volume',
    `${options.workDir}:/box`,
    '--workdir',
    '/box',
    '--user',
    '2000:2000',
    config.SANDBOX_IMAGE,
    'sleep',
    String(options.ttlSeconds),
  ];

  const result = await runProcess('docker', args, { timeoutMs: 60_000 });
  if (result.code !== 0) {
    throw new Error(`Falha ao subir o sandbox: ${result.stderr.trim() || result.stdout.trim()}`);
  }
  return result.stdout.trim();
}

export async function removeContainer(name: string): Promise<void> {
  const result = await runProcess('docker', ['rm', '--force', '--volumes', name], {
    timeoutMs: 30_000,
  });
  if (result.code !== 0) {
    log.warn(`Não consegui remover o container ${name}: ${result.stderr.trim()}`);
  }
}

/** Executa um comando dentro do container ja em pe. */
export async function execInContainer(
  containerName: string,
  argv: string[],
  timeoutMs: number,
): Promise<RunResult> {
  return runProcess(
    'docker',
    ['exec', '--user', '2000:2000', '--workdir', '/box', containerName, ...argv],
    { timeoutMs },
  );
}

/** Verifica se o Docker responde e se a imagem do sandbox existe. */
export async function checkDockerAvailable(): Promise<{ ok: boolean; message: string }> {
  try {
    const version = await runProcess('docker', ['version', '--format', '{{.Server.Version}}'], {
      timeoutMs: 15_000,
    });
    if (version.code !== 0) {
      return { ok: false, message: `Docker não respondeu: ${version.stderr.trim()}` };
    }

    const image = await runProcess('docker', ['image', 'inspect', config.SANDBOX_IMAGE], {
      timeoutMs: 20_000,
    });
    if (image.code !== 0) {
      return {
        ok: false,
        message: `Imagem de sandbox "${config.SANDBOX_IMAGE}" não encontrada. Rode: docker compose build sandbox`,
      };
    }

    return { ok: true, message: `Docker ${version.stdout.trim()} pronto.` };
  } catch (error) {
    return { ok: false, message: `Docker indisponível: ${(error as Error).message}` };
  }
}

/** Le as versoes reais das linguagens dentro do sandbox. */
export async function readSandboxVersions(): Promise<string> {
  const result = await runProcess(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'none',
      '--entrypoint',
      'sh',
      config.SANDBOX_IMAGE,
      '-c',
      'gcc -dumpfullversion 2>/dev/null | sed "s/^/gcc /"; ' +
        'g++ -dumpfullversion 2>/dev/null | sed "s/^/g++ /"; ' +
        'java -version 2>&1 | head -1; ' +
        'python3 --version 2>&1; ' +
        'kotlinc -version 2>&1 | head -1',
    ],
    { timeoutMs: 120_000 },
  );
  return result.stdout.trim() || 'versões indisponíveis';
}
