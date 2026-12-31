import { config, log } from './config.js';
import { judgeHostname } from './identity.js';

/**
 * Cliente HTTP da API. Toda chamada carrega o token do autojudge.
 *
 * Repete em falha de rede: um cabo solto no switch da sala nao pode fazer o
 * autojudge desistir de uma submissao ja julgada.
 */

export interface TaskLanguage {
  code: string;
  name: string;
  sourceFileName: string;
  compileCommand: string | null;
  runCommand: string;
  compileTimeLimitSeconds: number;
  timeLimitMultiplier: number;
  memoryOverheadMb: number;
  applyAddressSpaceLimit: boolean;
  mainClassDetection: 'JAVA' | 'KOTLIN' | 'NONE';
}

export interface TaskProblem {
  id: string;
  letter: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  outputLimitKb: number;
  comparisonMode: 'EXACT' | 'TOKENS' | 'FLOAT' | 'CUSTOM';
  floatAbsoluteTolerance: number;
  floatRelativeTolerance: number;
  reportPresentationError: boolean;
  caseSensitive: boolean;
  checkerSource: string | null;
}

export interface TaskTestCase {
  id: string;
  index: number;
  inputHash: string;
  expectedHash: string;
  inputBytes: number;
  expectedBytes: number;
}

export interface JudgingTaskPayload {
  id: string;
  attempts: number;
  submission: {
    id: string;
    number: number;
    sourceFileName: string;
    sourceHash: string;
    source: string;
  };
  language: TaskLanguage;
  problem: TaskProblem;
  testCases: TaskTestCase[];
}

async function request<T>(
  path: string,
  init: RequestInit & { retries?: number } = {},
): Promise<T> {
  const retries = init.retries ?? 3;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(`${config.API_URL}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${config.JUDGE_TOKEN}`,
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
        },
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        // Erro 4xx e problema nosso: repetir nao ajuda.
        if (response.status >= 400 && response.status < 500) {
          throw new Error(`API respondeu ${response.status}: ${text.slice(0, 400)}`);
        }
        throw new Error(`API respondeu ${response.status}: ${text.slice(0, 200)}`);
      }

      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (error instanceof Error && error.message.includes('API respondeu 4')) throw error;
      if (attempt < retries) {
        const delay = Math.min(2000 * 2 ** attempt, 15000);
        log.warn(`Falha ao chamar ${path} (tentativa ${attempt + 1}): ${(error as Error).message}`);
        await sleep(delay);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function requestBuffer(path: string, retries = 3): Promise<Buffer> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(`${config.API_URL}${path}`, {
        headers: { authorization: `Bearer ${config.JUDGE_TOKEN}` },
      });
      if (!response.ok) throw new Error(`API respondeu ${response.status} em ${path}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(Math.min(1000 * 2 ** attempt, 8000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const api = {
  /** Pede uma vaga fixa no painel. So usado quando o operador nao nomeou a maquina. */
  slot: (version: string, languages: string) =>
    request<{ hostname: string; enabled: boolean; reused: boolean }>('/internal/judge/slot', {
      method: 'POST',
      body: JSON.stringify({ version, languages }),
      retries: 2,
    }),

  /** Devolve a vaga no desligamento, para a proxima subida reaproveitar o nome. */
  release: () =>
    request<{ ok: boolean }>('/internal/judge/release', {
      method: 'POST',
      body: JSON.stringify({ hostname: judgeHostname() }),
      retries: 0,
    }),

  register: (version: string, languages: string) =>
    request<{ ok: boolean; enabled: boolean }>('/internal/judge/register', {
      method: 'POST',
      body: JSON.stringify({ hostname: judgeHostname(), version, languages }),
    }),

  claim: () =>
    request<{ task: JudgingTaskPayload | null; reason?: string }>('/internal/judge/claim', {
      method: 'POST',
      body: JSON.stringify({ hostname: judgeHostname() }),
      retries: 1,
    }),

  heartbeat: (taskId?: string) =>
    request<{ ok: boolean; keepGoing: boolean }>('/internal/judge/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ hostname: judgeHostname(), taskId }),
      retries: 1,
    }),

  testCaseInput: (testCaseId: string) =>
    requestBuffer(`/internal/judge/testcase/${testCaseId}/input`),

  testCaseExpected: (testCaseId: string) =>
    requestBuffer(`/internal/judge/testcase/${testCaseId}/expected`),

  reportResult: (payload: Record<string, unknown>) =>
    request<{ ok: boolean }>('/internal/judge/result', {
      method: 'POST',
      body: JSON.stringify({ ...payload, hostname: judgeHostname() }),
      // Vale insistir: perder um resultado deixa o time sem resposta.
      retries: 8,
    }),

  abandon: (taskId: string, error: string, permanent = false) =>
    request<{ ok: boolean }>('/internal/judge/abandon', {
      method: 'POST',
      body: JSON.stringify({
        hostname: judgeHostname(),
        taskId,
        error: error.slice(0, 2000),
        permanent,
      }),
      retries: 3,
    }),
};
