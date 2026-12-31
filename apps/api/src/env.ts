import { z } from 'zod';

/**
 * Configuracao por variavel de ambiente, validada na subida.
 * Se algo obrigatorio faltar, o processo morre agora e nao no meio da prova.
 */
const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((value) =>
    typeof value === 'boolean' ? value : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase()),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),

  /** Assina o cookie de sessao. Trocar invalida todas as sessoes abertas. */
  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET precisa de pelo menos 32 caracteres'),
  /** Token compartilhado com os autojudges. */
  JUDGE_TOKEN: z.string().min(16, 'JUDGE_TOKEN precisa de pelo menos 16 caracteres'),

  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(24),

  STORAGE_DIR: z.string().default('/data/storage'),
  BACKUP_DIR: z.string().default('/data/backups'),

  /** Origem do frontend, separada por virgula. */
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  COOKIE_SECURE: booleanish.default(false),
  TRUST_PROXY: booleanish.default(false),

  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(32 * 1024 * 1024),

  /** Quantos segundos uma tarefa pode ficar com um judge antes de voltar a fila. */
  JUDGING_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  /** Tentativas de julgamento antes de marcar a submissao como falha interna. */
  JUDGING_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),

  /** Limite de submissoes por time por minuto (anti-flood). */
  SUBMISSION_RATE_PER_MINUTE: z.coerce.number().int().min(1).max(120).default(12),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuração inválida:\n${issues}`);
  }
  return parsed.data;
}

export const env = load();

export const corsOrigins = env.CORS_ORIGIN.split(',')
  .map((value) => value.trim())
  .filter(Boolean);
