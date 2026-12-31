import { mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  compareOutput,
  expandCommand,
  resolveMainClass,
  type CompareOptions,
  type Verdict,
} from '@bocadelobo/shared';
import { api, type JudgingTaskPayload } from './api-client.js';
import { config, log } from './config.js';
import { dockerSandbox, type SandboxRunner } from './sandbox-runner.js';
import {
  buildBoxrunArgs,
  describeExecution,
  parseBoxMeta,
  verdictFromExecution,
  type BoxMeta,
} from './sandbox.js';
import { splitCommand } from './shell.js';

/**
 * Julgamento de uma submissao: prepara o diretorio, sobe um container, compila
 * e roda caso a caso, parando no primeiro que falha (no ICPC o primeiro erro
 * define o veredito).
 *
 * Duas garantias: falha de infraestrutura nunca vira veredito contra o time, e
 * o container e removido em todo caminho de saida.
 */

export interface TestOutcome {
  testIndex: number;
  verdict: Verdict;
  executionTimeMs: number;
  cpuTimeMs: number;
  memoryKb: number;
  exitCode: number | null;
  signal: number | null;
  message: string | null;
}

export interface JudgeOutcome {
  verdict: Verdict;
  executionTimeMs: number | null;
  cpuTimeMs: number | null;
  memoryKb: number | null;
  failedTestIndex: number | null;
  totalTests: number;
  passedTests: number;
  compileOutput: string | null;
  judgeMessage: string | null;
  testResults: TestOutcome[];
}

/** Erro de infraestrutura: a tarefa deve voltar para a fila, nao reprovar. */
export class InfrastructureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InfrastructureError';
  }
}

const CACHE_DIR = () => join(config.JUDGE_WORK_DIR, 'cache');

export async function judgeTask(
  task: JudgingTaskPayload,
  /**
   * Executor da sandbox. O padrao e o Docker; os testes injetam um executor
   * local para exercitar compilacao, medicao e comparacao de verdade sem
   * depender de um daemon Docker.
   */
  sandbox: SandboxRunner = dockerSandbox,
): Promise<JudgeOutcome> {
  const workDir = join(config.JUDGE_WORK_DIR, 'runs', task.submission.id);
  const containerName = `bdl-sandbox-${task.submission.id.slice(0, 12)}`;

  await rm(workDir, { recursive: true, force: true });
  await mkdir(join(workDir, 'tests'), { recursive: true });
  await mkdir(join(workDir, 'out'), { recursive: true });

  const source = Buffer.from(task.submission.source, 'base64');
  const sourceText = source.toString('utf8');
  const mainClass = resolveMainClass(task.language.mainClassDetection, sourceText);
  const sourceFileName = task.language.sourceFileName.replaceAll('{main}', mainClass);
  await writeFile(join(workDir, sourceFileName), source);

  // O sandbox roda como UID 2000; o diretorio precisa ser gravavel por ele.
  await makeWorldWritable(workDir);

  const memoryLimitKb = (task.problem.memoryLimitMb + task.language.memoryOverheadMb) * 1024;
  const containerMemoryMb = Math.max(
    config.COMPILE_MEMORY_MB,
    task.problem.memoryLimitMb + task.language.memoryOverheadMb + 64,
  );

  // O container vive o suficiente para compilar e rodar todos os casos, com
  // folga. Se estourar, o proprio Docker derruba e a tarefa volta para a fila.
  const ttlSeconds =
    task.language.compileTimeLimitSeconds +
    Math.ceil(
      (task.testCases.length *
        (task.problem.timeLimitMs * task.language.timeLimitMultiplier * config.WALL_TIME_FACTOR +
          config.WALL_TIME_EXTRA_MS)) /
        1000,
    ) +
    120;

  let containerId: string | null = null;
  try {
    containerId = await sandbox.start({
      name: containerName,
      workDir,
      memoryMb: containerMemoryMb,
      ttlSeconds,
    });

    const commandVars = {
      src: `/box/${sourceFileName}`,
      exe: '/box/program',
      dir: '/box',
      main: mainClass,
      memoryMb: task.problem.memoryLimitMb + task.language.memoryOverheadMb,
    };

    // ---------- compilacao ----------
    let compileOutput: string | null = null;
    if (task.language.compileCommand) {
      const compileCommand = splitCommand(
        expandCommand(task.language.compileCommand, commandVars),
      );
      const compileMs = task.language.compileTimeLimitSeconds * 1000;

      const args = buildBoxrunArgs({
        wallMs: compileMs,
        cpuMs: compileMs,
        // Compilador nao entra no orcamento de memoria do time.
        memoryKb: 0,
        // Vale para qualquer arquivo gravado, nao so para as mensagens: o .jar
        // do Kotlin leva a biblioteca padrao junto e passa de 4 MB.
        outputKb: 65536,
        pidsLimit: config.JUDGE_PIDS_LIMIT - 8,
        stdoutPath: '/box/out/compile.out',
        stderrPath: '/box/out/compile.err',
        metaPath: '/box/out/compile.meta',
        command: compileCommand,
      });

      const exec = await sandbox.exec(containerName, args, compileMs + 30_000);
      if (exec.timedOut) {
        throw new InfrastructureError('O docker exec da compilação travou.');
      }

      compileOutput = await readCompileOutput(workDir);
      const meta = await readMeta(join(workDir, 'out', 'compile.meta'));

      if (meta.status === 'XX') {
        throw new InfrastructureError(
          `Sandbox falhou ao compilar${meta.message ? `: ${meta.message}` : ''}.`,
        );
      }
      if (meta.status === 'TO') {
        return {
          verdict: 'COMPILATION_ERROR',
          executionTimeMs: meta.wallMs,
          cpuTimeMs: meta.cpuMs,
          memoryKb: meta.maxRssKb,
          failedTestIndex: null,
          totalTests: task.testCases.length,
          passedTests: 0,
          compileOutput: `${compileOutput ?? ''}\n\nA compilação excedeu ${task.language.compileTimeLimitSeconds}s.`,
          judgeMessage: 'Tempo de compilação excedido.',
          testResults: [],
        };
      }
      if (meta.status !== 'OK') {
        return {
          verdict: 'COMPILATION_ERROR',
          executionTimeMs: meta.wallMs,
          cpuTimeMs: meta.cpuMs,
          memoryKb: meta.maxRssKb,
          failedTestIndex: null,
          totalTests: task.testCases.length,
          passedTests: 0,
          compileOutput,
          judgeMessage: `Compilação falhou (código ${meta.exitCode}).`,
          testResults: [],
        };
      }
    }

    if (task.testCases.length === 0) {
      throw new InfrastructureError(
        `O problema ${task.problem.letter} não tem casos de teste cadastrados.`,
      );
    }

    // ---------- execucao caso a caso ----------
    const runCommand = splitCommand(expandCommand(task.language.runCommand, commandVars));
    const cpuLimitMs = Math.round(task.problem.timeLimitMs * task.language.timeLimitMultiplier);
    const wallLimitMs = Math.round(cpuLimitMs * config.WALL_TIME_FACTOR + config.WALL_TIME_EXTRA_MS);

    const compareOptions: CompareOptions = {
      mode: task.problem.comparisonMode === 'CUSTOM' ? 'TOKENS' : task.problem.comparisonMode,
      floatAbsoluteTolerance: task.problem.floatAbsoluteTolerance,
      floatRelativeTolerance: task.problem.floatRelativeTolerance,
      reportPresentationError: task.problem.reportPresentationError,
      caseSensitive: task.problem.caseSensitive,
    };

    const testResults: TestOutcome[] = [];
    let worstTimeMs = 0;
    let worstCpuMs = 0;
    let worstMemoryKb = 0;
    let passedTests = 0;

    for (const testCase of task.testCases) {
      const label = String(testCase.index).padStart(4, '0');
      const inputPath = join(workDir, 'tests', `${label}.in`);
      const expected = await fetchTestCase(testCase, inputPath);

      const args = buildBoxrunArgs({
        wallMs: wallLimitMs,
        cpuMs: cpuLimitMs,
        memoryKb: task.language.applyAddressSpaceLimit ? memoryLimitKb : 0,
        outputKb: task.problem.outputLimitKb,
        pidsLimit: config.JUDGE_PIDS_LIMIT - 8,
        stdinPath: `/box/tests/${label}.in`,
        stdoutPath: `/box/out/${label}.out`,
        stderrPath: `/box/out/${label}.err`,
        metaPath: `/box/out/${label}.meta`,
        command: runCommand,
      });

      const exec = await sandbox.exec(containerName, args, wallLimitMs + 30_000);
      if (exec.timedOut) {
        throw new InfrastructureError(`O docker exec do caso ${testCase.index} travou.`);
      }

      const meta = await readMeta(join(workDir, 'out', `${label}.meta`));
      worstTimeMs = Math.max(worstTimeMs, meta.wallMs);
      worstCpuMs = Math.max(worstCpuMs, meta.cpuMs);
      worstMemoryKb = Math.max(worstMemoryKb, meta.maxRssKb);

      const executionVerdict = verdictFromExecution(meta, {
        timeLimitMs: cpuLimitMs,
        memoryLimitKb,
      });

      if (executionVerdict === 'JUDGING_ERROR') {
        throw new InfrastructureError(
          `Sandbox falhou no caso ${testCase.index}${meta.message ? `: ${meta.message}` : ''}.`,
        );
      }

      if (executionVerdict) {
        testResults.push(toOutcome(testCase.index, executionVerdict, meta, describeExecution(meta, testCase.index)));
        return finish(executionVerdict, testCase.index);
      }

      // Programa terminou bem: compara a saida.
      const actual = await readOutput(join(workDir, 'out', `${label}.out`));
      const comparison = compareOutput(expected.toString('utf8'), actual, compareOptions);

      if (comparison.verdict !== 'ACCEPTED') {
        testResults.push(
          toOutcome(testCase.index, comparison.verdict, meta, comparison.message),
        );
        return finish(comparison.verdict, testCase.index);
      }

      passedTests += 1;
      testResults.push(toOutcome(testCase.index, 'ACCEPTED', meta, null));
    }

    return finish('ACCEPTED', null);

    function finish(verdict: Verdict, failedTestIndex: number | null): JudgeOutcome {
      return {
        verdict,
        executionTimeMs: worstTimeMs,
        cpuTimeMs: worstCpuMs,
        memoryKb: worstMemoryKb,
        failedTestIndex,
        totalTests: task.testCases.length,
        passedTests,
        compileOutput,
        judgeMessage:
          failedTestIndex === null
            ? `Passou nos ${task.testCases.length} casos de teste.`
            : (testResults[testResults.length - 1]?.message ??
              `Falhou no caso ${failedTestIndex + 1}.`),
        testResults,
      };
    }
  } finally {
    if (containerId) await sandbox.remove(containerName);
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function toOutcome(
  testIndex: number,
  verdict: Verdict,
  meta: BoxMeta,
  message: string | null,
): TestOutcome {
  return {
    testIndex,
    verdict,
    executionTimeMs: meta.wallMs,
    cpuTimeMs: meta.cpuMs,
    memoryKb: meta.maxRssKb,
    exitCode: meta.exitCode,
    signal: meta.signal || null,
    message: message ? message.slice(0, 2000) : null,
  };
}

/**
 * Baixa entrada e saida esperada, com cache por hash.
 * Numa prova, os mesmos casos de teste sao baixados centenas de vezes; o cache
 * evita saturar a rede entre autojudge e API.
 */
async function fetchTestCase(
  testCase: { id: string; inputHash: string; expectedHash: string },
  inputDestination: string,
): Promise<Buffer> {
  await mkdir(CACHE_DIR(), { recursive: true });

  const input = await cached(testCase.inputHash, () => api.testCaseInput(testCase.id));
  const expected = await cached(testCase.expectedHash, () => api.testCaseExpected(testCase.id));

  await writeFile(inputDestination, input);
  await makeWorldReadable(inputDestination);
  return expected;
}

async function cached(hash: string, fetcher: () => Promise<Buffer>): Promise<Buffer> {
  const path = join(CACHE_DIR(), hash);
  try {
    const info = await stat(path);
    if (info.isFile()) return await readFile(path);
  } catch {
    // Nao esta em cache: busca.
  }
  const data = await fetcher();
  await writeFile(path, data).catch(() => undefined);
  return data;
}

async function readMeta(path: string): Promise<BoxMeta> {
  try {
    return parseBoxMeta(await readFile(path, 'utf8'));
  } catch {
    // Sem arquivo de metadados nao ha como julgar: e falha de infraestrutura.
    return { status: 'XX', exitCode: -1, signal: 0, wallMs: 0, cpuMs: 0, maxRssKb: 0, timedOut: false, message: 'metadados ausentes' };
  }
}

async function readOutput(path: string): Promise<string> {
  try {
    const info = await stat(path);
    if (info.size > config.MAX_OUTPUT_BYTES) {
      // Nao carrega na memoria uma saida gigante: ja e resposta errada.
      const handle = await readFile(path);
      return handle.subarray(0, config.MAX_OUTPUT_BYTES).toString('utf8');
    }
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

async function readCompileOutput(workDir: string): Promise<string | null> {
  const parts: string[] = [];
  for (const name of ['compile.out', 'compile.err']) {
    const content = await readFile(join(workDir, 'out', name), 'utf8').catch(() => '');
    if (content.trim()) parts.push(content);
  }
  if (parts.length === 0) return null;
  const joined = parts.join('\n');
  return joined.length > 40000 ? `${joined.slice(0, 40000)}\n[...saida truncada...]` : joined;
}

async function makeWorldWritable(path: string): Promise<void> {
  const { chmod } = await import('node:fs/promises');
  await chmod(path, 0o777).catch(() => undefined);
  for (const sub of ['tests', 'out']) {
    await chmod(join(path, sub), 0o777).catch(() => undefined);
  }
  log.debug(`Permissões ajustadas em ${path}`);
}

async function makeWorldReadable(path: string): Promise<void> {
  const { chmod } = await import('node:fs/promises');
  await chmod(path, 0o644).catch(() => undefined);
}
