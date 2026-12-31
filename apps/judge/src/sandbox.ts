import type { Verdict } from '@bocadelobo/shared';

/**
 * Interpretacao do resultado do boxrun.
 *
 * Funcoes puras, separadas da orquestracao, para poderem ser testadas sem
 * Docker: e aqui que se decide se o time levou TLE ou MLE.
 */

export interface BoxMeta {
  status: 'OK' | 'RE' | 'SG' | 'TO' | 'OL' | 'XX';
  exitCode: number;
  signal: number;
  wallMs: number;
  cpuMs: number;
  maxRssKb: number;
  timedOut: boolean;
  message?: string;
}

export function parseBoxMeta(text: string): BoxMeta {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const separator = line.indexOf('=');
    if (separator <= 0) continue;
    values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }

  const status = values.get('status') ?? 'XX';
  const meta: BoxMeta = {
    status: isBoxStatus(status) ? status : 'XX',
    exitCode: toInt(values.get('exitcode'), -1),
    signal: toInt(values.get('signal'), 0),
    wallMs: toInt(values.get('wall_ms'), 0),
    cpuMs: toInt(values.get('cpu_ms'), 0),
    maxRssKb: toInt(values.get('max_rss_kb'), 0),
    timedOut: values.get('timed_out') === '1',
  };
  const message = values.get('message');
  if (message) meta.message = message;
  return meta;
}

function isBoxStatus(value: string): value is BoxMeta['status'] {
  return ['OK', 'RE', 'SG', 'TO', 'OL', 'XX'].includes(value);
}

function toInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface ExecutionLimits {
  /** Limite de tempo do problema ja multiplicado pela linguagem, em ms. */
  timeLimitMs: number;
  /** Teto de RSS aceito: limite do problema + folga da linguagem, em KB. */
  memoryLimitKb: number;
}

/**
 * Converte o resultado de UMA execucao em veredito.
 * Devolve null quando o programa terminou normalmente e a resposta ainda
 * precisa ser comparada com a saida esperada.
 */
export function verdictFromExecution(meta: BoxMeta, limits: ExecutionLimits): Verdict | null {
  if (meta.status === 'XX') return 'JUDGING_ERROR';
  if (meta.status === 'OL') return 'OUTPUT_LIMIT_EXCEEDED';
  if (meta.status === 'TO') return 'TIME_LIMIT_EXCEEDED';

  // Memoria estourada aparece de duas formas: o processo e morto pelo cgroup
  // (SIGKILL sem timeout) ou termina reportando pico acima do teto. As duas
  // viram MLE, que e mais informativo para o time do que "runtime error".
  if (meta.maxRssKb > limits.memoryLimitKb) return 'MEMORY_LIMIT_EXCEEDED';

  if (meta.status === 'SG') {
    // SIGKILL sem estouro de tempo: quase sempre o cgroup matando por memoria.
    if (meta.signal === 9 && !meta.timedOut) return 'MEMORY_LIMIT_EXCEEDED';
    return 'RUNTIME_ERROR';
  }

  if (meta.status === 'RE') return 'RUNTIME_ERROR';
  return null;
}

/** Descricao curta do que aconteceu, para o juiz ler na fila. */
export function describeExecution(meta: BoxMeta, testIndex: number): string {
  const time = `${meta.cpuMs} ms de CPU, ${meta.wallMs} ms de relogio, pico ${meta.maxRssKb} KB`;
  switch (meta.status) {
    case 'OK':
      return `Caso ${testIndex + 1}: terminou normalmente (${time}).`;
    case 'RE':
      return `Caso ${testIndex + 1}: terminou com código ${meta.exitCode} (${time}).`;
    case 'SG':
      return `Caso ${testIndex + 1}: morto pelo sinal ${meta.signal} (${time}).`;
    case 'TO':
      return `Caso ${testIndex + 1}: estourou o tempo (${time}).`;
    case 'OL':
      return `Caso ${testIndex + 1}: escreveu mais do que o limite de saída.`;
    default:
      return `Caso ${testIndex + 1}: falha interna do sandbox${meta.message ? ` (${meta.message})` : ''}.`;
  }
}

/** Monta a linha de comando do boxrun para uma execucao. */
export function buildBoxrunArgs(options: {
  wallMs: number;
  cpuMs: number;
  /** 0 desliga o RLIMIT_AS (caso da JVM). */
  memoryKb: number;
  outputKb: number;
  pidsLimit: number;
  stdinPath?: string;
  stdoutPath?: string;
  stderrPath?: string;
  metaPath: string;
  command: string[];
}): string[] {
  const args = [
    'boxrun',
    '-t',
    String(Math.max(1, Math.round(options.wallMs))),
    '-c',
    String(Math.max(1, Math.round(options.cpuMs))),
    '-m',
    String(Math.max(0, Math.round(options.memoryKb))),
    '-f',
    String(Math.max(1, Math.round(options.outputKb))),
    '-p',
    String(options.pidsLimit),
    '-M',
    options.metaPath,
  ];

  if (options.stdinPath) args.push('-i', options.stdinPath);
  if (options.stdoutPath) args.push('-o', options.stdoutPath);
  if (options.stderrPath) args.push('-e', options.stderrPath);

  args.push('--', ...options.command);
  return args;
}
