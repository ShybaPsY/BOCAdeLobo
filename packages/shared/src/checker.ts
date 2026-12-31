/**
 * Comparacao entre a saida do programa e a saida esperada.
 *
 * Logica pura, sem I/O, para poder ser testada exaustivamente -- um bug aqui
 * reprova um time que acertou o problema, que e o pior erro possivel num juiz.
 */

export type ComparisonMode = 'EXACT' | 'TOKENS' | 'FLOAT' | 'CUSTOM';

export interface CompareOptions {
  mode: ComparisonMode;
  /** Tolerancia absoluta para modo FLOAT. */
  floatAbsoluteTolerance: number;
  /** Tolerancia relativa para modo FLOAT. */
  floatRelativeTolerance: number;
  /**
   * Diferenca apenas de formatacao vira PRESENTATION_ERROR?
   * Se falso, esses casos sao aceitos (comportamento mais comum hoje no ICPC).
   */
  reportPresentationError: boolean;
  /** Comparacao sensivel a maiusculas/minusculas. */
  caseSensitive: boolean;
}

export const DEFAULT_COMPARE_OPTIONS: CompareOptions = {
  mode: 'TOKENS',
  floatAbsoluteTolerance: 1e-6,
  floatRelativeTolerance: 1e-6,
  reportPresentationError: false,
  caseSensitive: true,
};

export type CheckerVerdict = 'ACCEPTED' | 'WRONG_ANSWER' | 'PRESENTATION_ERROR';

export interface CompareResult {
  verdict: CheckerVerdict;
  /** Mensagem curta para o juiz (nunca exibida ao time durante a prova). */
  message: string;
  /** Linha (1-based) da primeira divergencia, quando aplicavel. */
  line?: number;
}

/** Normaliza fim de linha e espacos a direita; remove linhas vazias no fim. */
export function normalizeOutput(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t\v\f]+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

export function tokenize(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed === '') return [];
  return trimmed.split(/\s+/);
}

function parseNumber(token: string): number | null {
  // Aceita apenas literais numericos completos. "12abc" nao e numero.
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) return null;
  const value = Number(token);
  return Number.isFinite(value) ? value : null;
}

export function numbersMatch(
  expected: number,
  actual: number,
  absoluteTolerance: number,
  relativeTolerance: number,
): boolean {
  if (expected === actual) return true;
  if (!Number.isFinite(expected) || !Number.isFinite(actual)) return false;
  const absoluteError = Math.abs(expected - actual);
  if (absoluteError <= absoluteTolerance) return true;
  const denominator = Math.abs(expected);
  if (denominator === 0) return false;
  return absoluteError / denominator <= relativeTolerance;
}

function equalTokens(a: string, b: string, caseSensitive: boolean): boolean {
  return caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
}

/** Numero da linha (1-based) onde o token de indice `index` aparece. */
function lineOfToken(text: string, index: number): number {
  const normalized = text.replace(/\r\n?/g, '\n');
  let seen = 0;
  const lines = normalized.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const count = tokenize(lines[i] ?? '').length;
    if (seen + count > index) return i + 1;
    seen += count;
  }
  return lines.length;
}

export function compareOutput(
  expected: string,
  actual: string,
  options: CompareOptions = DEFAULT_COMPARE_OPTIONS,
): CompareResult {
  if (options.mode === 'EXACT') {
    if (expected === actual) return { verdict: 'ACCEPTED', message: 'Saída idêntica.' };
    return {
      verdict: 'WRONG_ANSWER',
      message: 'Saída diferente da esperada (comparação byte a byte).',
    };
  }

  if (options.mode === 'FLOAT') {
    return compareAsFloats(expected, actual, options);
  }

  // Modo TOKENS (padrao) e fallback do modo CUSTOM quando nao ha checker.
  const normalizedExpected = normalizeOutput(expected);
  const normalizedActual = normalizeOutput(actual);
  if (
    options.caseSensitive
      ? normalizedExpected === normalizedActual
      : normalizedExpected.toLowerCase() === normalizedActual.toLowerCase()
  ) {
    return { verdict: 'ACCEPTED', message: 'Saída correta.' };
  }

  const expectedTokens = tokenize(expected);
  const actualTokens = tokenize(actual);

  if (expectedTokens.length !== actualTokens.length) {
    const shorter = Math.min(expectedTokens.length, actualTokens.length);
    for (let i = 0; i < shorter; i += 1) {
      if (!equalTokens(expectedTokens[i]!, actualTokens[i]!, options.caseSensitive)) {
        return {
          verdict: 'WRONG_ANSWER',
          message: `Divergência no token ${i + 1}: esperado "${truncate(expectedTokens[i]!)}", recebido "${truncate(actualTokens[i]!)}".`,
          line: lineOfToken(actual, i),
        };
      }
    }
    return {
      verdict: 'WRONG_ANSWER',
      message:
        actualTokens.length < expectedTokens.length
          ? `Saída incompleta: esperados ${expectedTokens.length} valores, recebidos ${actualTokens.length}.`
          : `Saída excedente: esperados ${expectedTokens.length} valores, recebidos ${actualTokens.length}.`,
    };
  }

  for (let i = 0; i < expectedTokens.length; i += 1) {
    if (!equalTokens(expectedTokens[i]!, actualTokens[i]!, options.caseSensitive)) {
      return {
        verdict: 'WRONG_ANSWER',
        message: `Divergência no token ${i + 1}: esperado "${truncate(expectedTokens[i]!)}", recebido "${truncate(actualTokens[i]!)}".`,
        line: lineOfToken(actual, i),
      };
    }
  }

  // Todos os tokens batem, mas o texto normalizado nao: e so formatacao.
  return options.reportPresentationError
    ? {
        verdict: 'PRESENTATION_ERROR',
        message: 'Os valores estão corretos, mas a formatação difere da esperada.',
      }
    : { verdict: 'ACCEPTED', message: 'Saída correta (diferença apenas de formatação).' };
}

function compareAsFloats(
  expected: string,
  actual: string,
  options: CompareOptions,
): CompareResult {
  const expectedTokens = tokenize(expected);
  const actualTokens = tokenize(actual);

  if (expectedTokens.length !== actualTokens.length) {
    return {
      verdict: 'WRONG_ANSWER',
      message: `Quantidade de valores diferente: esperados ${expectedTokens.length}, recebidos ${actualTokens.length}.`,
    };
  }

  for (let i = 0; i < expectedTokens.length; i += 1) {
    const expectedToken = expectedTokens[i]!;
    const actualToken = actualTokens[i]!;
    const expectedNumber = parseNumber(expectedToken);
    const actualNumber = parseNumber(actualToken);

    if (expectedNumber === null || actualNumber === null) {
      if (!equalTokens(expectedToken, actualToken, options.caseSensitive)) {
        return {
          verdict: 'WRONG_ANSWER',
          message: `Divergência no token ${i + 1}: esperado "${truncate(expectedToken)}", recebido "${truncate(actualToken)}".`,
          line: lineOfToken(actual, i),
        };
      }
      continue;
    }

    if (
      !numbersMatch(
        expectedNumber,
        actualNumber,
        options.floatAbsoluteTolerance,
        options.floatRelativeTolerance,
      )
    ) {
      return {
        verdict: 'WRONG_ANSWER',
        message: `Valor ${i + 1} fora da tolerância: esperado ${expectedToken}, recebido ${actualToken}.`,
        line: lineOfToken(actual, i),
      };
    }
  }

  return { verdict: 'ACCEPTED', message: 'Saída correta dentro da tolerância numérica.' };
}

function truncate(value: string, max = 60): string {
  return value.length <= max ? value : `${value.slice(0, max)}...`;
}

/**
 * Codigos de saida de um checker externo, seguindo a convencao do testlib
 * (usada pelo Codeforces/Polygon, que e de onde vem a maioria dos problemas).
 */
export function checkerExitCodeToVerdict(exitCode: number): CheckerVerdict | 'JUDGING_ERROR' {
  switch (exitCode) {
    case 0:
      return 'ACCEPTED';
    case 1:
      return 'WRONG_ANSWER';
    case 2:
      return 'PRESENTATION_ERROR';
    default:
      return 'JUDGING_ERROR';
  }
}
