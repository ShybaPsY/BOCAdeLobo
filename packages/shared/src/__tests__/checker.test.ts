import { describe, expect, it } from 'vitest';
import {
  compareOutput,
  DEFAULT_COMPARE_OPTIONS,
  normalizeOutput,
  numbersMatch,
  tokenize,
  type CompareOptions,
} from '../checker.js';

function opts(overrides: Partial<CompareOptions> = {}): CompareOptions {
  return { ...DEFAULT_COMPARE_OPTIONS, ...overrides };
}

describe('normalizacao de saida', () => {
  it('remove espacos a direita e linhas vazias no fim', () => {
    expect(normalizeOutput('a  \nb\t\n\n\n')).toBe('a\nb');
  });

  it('trata CRLF como LF', () => {
    expect(normalizeOutput('a\r\nb\r\n')).toBe('a\nb');
  });

  it('preserva linhas vazias no meio', () => {
    expect(normalizeOutput('a\n\nb\n')).toBe('a\n\nb');
  });
});

describe('modo TOKENS (padrao)', () => {
  it('aceita saida identica', () => {
    expect(compareOutput('42\n', '42\n', opts()).verdict).toBe('ACCEPTED');
  });

  it('aceita diferenca de fim de linha final', () => {
    expect(compareOutput('42\n', '42', opts()).verdict).toBe('ACCEPTED');
  });

  it('aceita espacos a direita', () => {
    expect(compareOutput('1 2 3\n', '1 2 3   \n', opts()).verdict).toBe('ACCEPTED');
  });

  it('aceita CRLF do Windows', () => {
    expect(compareOutput('1\n2\n', '1\r\n2\r\n', opts()).verdict).toBe('ACCEPTED');
  });

  it('rejeita valor diferente', () => {
    const result = compareOutput('42\n', '43\n', opts());
    expect(result.verdict).toBe('WRONG_ANSWER');
    expect(result.message).toContain('42');
  });

  it('rejeita saida incompleta', () => {
    const result = compareOutput('1\n2\n3\n', '1\n2\n', opts());
    expect(result.verdict).toBe('WRONG_ANSWER');
    expect(result.message).toContain('incompleta');
  });

  it('rejeita saida com valores a mais', () => {
    const result = compareOutput('1\n', '1\n2\n', opts());
    expect(result.verdict).toBe('WRONG_ANSWER');
    expect(result.message).toContain('excedente');
  });

  it('rejeita saida vazia quando algo era esperado', () => {
    expect(compareOutput('42\n', '', opts()).verdict).toBe('WRONG_ANSWER');
  });

  it('aceita saida vazia quando nada era esperado', () => {
    expect(compareOutput('', '\n\n', opts()).verdict).toBe('ACCEPTED');
  });

  it('quebra de linha diferente e aceita por padrao', () => {
    expect(compareOutput('1 2\n', '1\n2\n', opts()).verdict).toBe('ACCEPTED');
  });

  it('quebra de linha diferente vira PE quando configurado', () => {
    const result = compareOutput('1 2\n', '1\n2\n', opts({ reportPresentationError: true }));
    expect(result.verdict).toBe('PRESENTATION_ERROR');
  });

  it('respeita maiusculas quando caseSensitive', () => {
    expect(compareOutput('Sim\n', 'sim\n', opts()).verdict).toBe('WRONG_ANSWER');
    expect(compareOutput('Sim\n', 'sim\n', opts({ caseSensitive: false })).verdict).toBe('ACCEPTED');
  });

  it('reporta a linha da divergencia', () => {
    const result = compareOutput('1\n2\n3\n', '1\n9\n3\n', opts());
    expect(result.line).toBe(2);
  });
});

describe('modo EXACT', () => {
  it('exige igualdade byte a byte', () => {
    expect(compareOutput('42\n', '42\n', opts({ mode: 'EXACT' })).verdict).toBe('ACCEPTED');
    expect(compareOutput('42\n', '42', opts({ mode: 'EXACT' })).verdict).toBe('WRONG_ANSWER');
    expect(compareOutput('42\n', '42 \n', opts({ mode: 'EXACT' })).verdict).toBe('WRONG_ANSWER');
  });
});

describe('modo FLOAT', () => {
  const floatOpts = opts({ mode: 'FLOAT' });

  it('aceita dentro da tolerancia', () => {
    expect(compareOutput('1.000000\n', '0.9999999\n', floatOpts).verdict).toBe('ACCEPTED');
  });

  it('rejeita fora da tolerancia', () => {
    expect(compareOutput('1.000000\n', '1.1\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });

  it('aceita notacao cientifica equivalente', () => {
    expect(compareOutput('1000\n', '1e3\n', floatOpts).verdict).toBe('ACCEPTED');
  });

  it('usa tolerancia relativa em numeros grandes', () => {
    expect(compareOutput('1000000000\n', '1000000001\n', floatOpts).verdict).toBe('ACCEPTED');
    expect(compareOutput('1000000000\n', '1100000000\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });

  it('compara tokens nao numericos como texto', () => {
    expect(compareOutput('impossivel\n', 'impossivel\n', floatOpts).verdict).toBe('ACCEPTED');
    expect(compareOutput('impossivel\n', 'possivel\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });

  it('nao aceita numero onde se esperava texto', () => {
    expect(compareOutput('nan\n', '0\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });

  it('exige a mesma quantidade de valores', () => {
    expect(compareOutput('1.0 2.0\n', '1.0\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });

  it('nao trata "12abc" como numero', () => {
    expect(compareOutput('12\n', '12abc\n', floatOpts).verdict).toBe('WRONG_ANSWER');
  });
});

describe('comparacao numerica', () => {
  it('zero esperado exige tolerancia absoluta', () => {
    expect(numbersMatch(0, 1e-9, 1e-6, 1e-6)).toBe(true);
    expect(numbersMatch(0, 0.5, 1e-6, 1e-6)).toBe(false);
  });

  it('valores identicos sempre batem', () => {
    expect(numbersMatch(3, 3, 0, 0)).toBe(true);
  });

  it('negativos funcionam', () => {
    expect(numbersMatch(-5, -5.0000001, 1e-6, 1e-6)).toBe(true);
  });
});

describe('tokenizacao', () => {
  it('ignora espacos multiplos e tabulacoes', () => {
    expect(tokenize('  a \t b \n c ')).toEqual(['a', 'b', 'c']);
  });

  it('texto vazio nao gera tokens', () => {
    expect(tokenize('   \n\t ')).toEqual([]);
  });
});
