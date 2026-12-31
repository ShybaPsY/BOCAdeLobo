import { hostname } from 'node:os';
import { z } from 'zod';

const schema = z.object({
  /** Endereco da API. O autojudge nao fala com o banco. */
  API_URL: z.string().url().default('http://localhost:4000'),
  JUDGE_TOKEN: z.string().min(16),
  /**
   * Nome fixo desta maquina no painel. Deixe em branco em container: sem ele o
   * autojudge pede uma vaga a API (autojudge-01, autojudge-02, ...).
   */
  JUDGE_HOSTNAME: z.string().min(1).max(120).optional(),

  SANDBOX_IMAGE: z.string().min(1).default('bocadelobo/sandbox:latest'),

  /**
   * Diretorio de trabalho. Em container precisa ser o mesmo caminho no host e
   * dentro dele, porque quem interpreta o `docker run` do sandbox e o daemon
   * do host. O compose ja monta assim.
   */
  JUDGE_WORK_DIR: z.string().default('/var/lib/bocadelobo/judge'),

  /** Nucleos de CPU por submissao. Manter em 1 deixa o tempo reproduzivel. */
  JUDGE_CPUS: z.coerce.number().min(0.5).max(8).default(1),
  JUDGE_PIDS_LIMIT: z.coerce.number().int().min(16).max(4096).default(128),

  /** Memoria concedida a compilacao (kotlinc e faminto). */
  COMPILE_MEMORY_MB: z.coerce.number().int().min(256).max(8192).default(1536),

  /** Multiplicador do tempo de parede sobre o limite de CPU do problema. */
  WALL_TIME_FACTOR: z.coerce.number().min(1).max(10).default(2),
  /** Folga fixa somada ao tempo de parede, para subida da JVM. */
  WALL_TIME_EXTRA_MS: z.coerce.number().int().min(0).max(30000).default(2000),

  POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(10000).default(800),
  /** Quanto da saida do programa e lido para comparacao. */
  MAX_OUTPUT_BYTES: z.coerce.number().int().min(1024).default(64 * 1024 * 1024),

  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type JudgeConfig = z.infer<typeof schema>;

function load(): JudgeConfig {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuração do autojudge inválida:\n${issues}`);
  }
  return parsed.data;
}

export const config = load();

/** Usado enquanto a API nao respondeu com uma vaga. */
export const NOME_LOCAL = hostname();

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;

export const log = {
  debug: (...args: unknown[]) => emit('debug', args),
  info: (...args: unknown[]) => emit('info', args),
  warn: (...args: unknown[]) => emit('warn', args),
  error: (...args: unknown[]) => emit('error', args),
};

function emit(level: keyof typeof LEVELS, args: unknown[]): void {
  if (LEVELS[level] < LEVELS[config.LOG_LEVEL]) return;
  const stamp = new Date().toISOString();
  console[level === 'debug' ? 'log' : level](`[${stamp}] [${level}]`, ...args);
}
