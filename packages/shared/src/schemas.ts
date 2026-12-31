import { z } from 'zod';
import { ROLES } from './roles.js';
import { VERDICTS } from './verdicts.js';

/** Vereditos que um juiz humano pode aplicar manualmente. */
export const manualVerdictSchema = z.enum([
  'ACCEPTED',
  'WRONG_ANSWER',
  'PRESENTATION_ERROR',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
  'COMPILATION_ERROR',
  'CONTACT_STAFF',
]);

export const verdictSchema = z.enum(VERDICTS);
export const roleSchema = z.enum(ROLES);

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Informe o usuário').max(64),
  password: z.string().min(1, 'Informe a senha').max(256),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z
    .string()
    .min(8, 'A senha precisa de pelo menos 8 caracteres')
    .max(256),
});

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use uma cor no formato #RRGGBB');

export const contestInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  startsAt: z.coerce.date(),
  durationSeconds: z.number().int().min(60).max(60 * 60 * 24),
  freezeDurationSeconds: z.number().int().min(0).max(60 * 60 * 24).default(3600),
  blindDurationSeconds: z.number().int().min(0).max(60 * 60 * 24).default(0),
  penaltyMinutesPerWrongAnswer: z.number().int().min(0).max(1440).default(20),
  penalizeCompilationError: z.boolean().default(true),
  judgingMode: z.enum(['REVIEW', 'AUTO']).default('REVIEW'),
  maxSourceSizeBytes: z.number().int().min(1024).max(10 * 1024 * 1024).default(200 * 1024),
  allowClarifications: z.boolean().default(true),
  allowPrinting: z.boolean().default(true),
  scoreboardPublic: z.boolean().default(true),
  active: z.boolean().default(false),
});

export const problemInputSchema = z.object({
  letter: z
    .string()
    .trim()
    .regex(/^[A-Z]{1,2}$/, 'Use uma letra maiúscula (A-Z)'),
  name: z.string().trim().min(1).max(160),
  colorName: z.string().trim().max(40).default('Sem cor'),
  colorHex: hexColor.default('#64748b'),
  timeLimitMs: z.number().int().min(100).max(60000).default(1000),
  memoryLimitMb: z.number().int().min(16).max(4096).default(256),
  outputLimitKb: z.number().int().min(64).max(1024 * 1024).default(64 * 1024),
  comparisonMode: z.enum(['EXACT', 'TOKENS', 'FLOAT', 'CUSTOM']).default('TOKENS'),
  floatAbsoluteTolerance: z.number().min(0).max(1).default(1e-6),
  floatRelativeTolerance: z.number().min(0).max(1).default(1e-6),
  reportPresentationError: z.boolean().default(false),
  caseSensitive: z.boolean().default(true),
  visible: z.boolean().default(true),
  order: z.number().int().min(0).max(999).default(0),
});

export const userInputSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Use letras, números, ponto, hífen ou underline'),
  password: z.string().min(6).max(256).optional(),
  role: roleSchema,
  fullName: z.string().trim().min(1).max(160),
  teamName: z.string().trim().max(160).optional().nullable(),
  institution: z.string().trim().max(160).optional().nullable(),
  siteId: z.string().uuid().optional().nullable(),
  seat: z.string().trim().max(40).optional().nullable(),
  room: z.string().trim().max(80).optional().nullable(),
  enabled: z.boolean().default(true),
  unofficial: z.boolean().default(false),
  allowedIp: z.string().trim().max(64).optional().nullable(),
});

export const submissionInputSchema = z.object({
  problemId: z.string().uuid(),
  languageId: z.string().uuid(),
});

export const judgeDecisionSchema = z.object({
  verdict: manualVerdictSchema,
  judgeComment: z.string().max(4000).optional().nullable(),
  /** Enviar a resposta ao time imediatamente. */
  release: z.boolean().default(true),
});

export const clarificationQuestionSchema = z.object({
  problemId: z.string().uuid().optional().nullable(),
  question: z.string().trim().min(3).max(4000),
});

export const clarificationAnswerSchema = z.object({
  answer: z.string().trim().min(1).max(4000),
  /** Enviar para todos os times (broadcast) ou apenas para quem perguntou. */
  broadcast: z.boolean().default(false),
});

export const balloonStatusSchema = z.enum(['PENDING', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED']);

export const languageInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-z0-9+_-]+$/, 'Use letras minúsculas, números, +, _ ou -'),
  name: z.string().trim().min(1).max(64),
  extensions: z.array(z.string().trim().min(1).max(10)).min(1),
  sourceFileName: z.string().trim().min(1).max(120),
  compileCommand: z.string().trim().max(1000).optional().nullable(),
  runCommand: z.string().trim().min(1).max(1000),
  compileTimeLimitSeconds: z.number().int().min(5).max(600).default(60),
  timeLimitMultiplier: z.number().min(0.5).max(10).default(1),
  memoryOverheadMb: z.number().int().min(0).max(2048).default(0),
  applyAddressSpaceLimit: z.boolean().default(true),
  mainClassDetection: z.enum(['JAVA', 'KOTLIN', 'NONE']).default('NONE'),
  enabled: z.boolean().default(true),
  order: z.number().int().min(0).max(999).default(0),
});

export const siteInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  active: z.boolean().default(true),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ContestInput = z.infer<typeof contestInputSchema>;
export type ProblemInput = z.infer<typeof problemInputSchema>;
export type UserInput = z.infer<typeof userInputSchema>;
export type JudgeDecisionInput = z.infer<typeof judgeDecisionSchema>;
export type LanguageInput = z.infer<typeof languageInputSchema>;
export type BalloonStatus = z.infer<typeof balloonStatusSchema>;
