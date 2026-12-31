import { describe, expect, it } from 'vitest';
import {
  buildBoxrunArgs,
  parseBoxMeta,
  verdictFromExecution,
  type BoxMeta,
} from '../sandbox.js';
import { splitCommand } from '../shell.js';

const limits = { timeLimitMs: 1000, memoryLimitKb: 262144 };

function meta(overrides: Partial<BoxMeta> = {}): BoxMeta {
  return {
    status: 'OK',
    exitCode: 0,
    signal: 0,
    wallMs: 10,
    cpuMs: 8,
    maxRssKb: 2048,
    timedOut: false,
    ...overrides,
  };
}

describe('leitura dos metadados do boxrun', () => {
  it('interpreta uma execucao normal', () => {
    const parsed = parseBoxMeta(
      'status=OK\nexitcode=0\nsignal=0\nwall_ms=42\ncpu_ms=40\nmax_rss_kb=1700\ntimed_out=0\n',
    );
    expect(parsed).toEqual({
      status: 'OK',
      exitCode: 0,
      signal: 0,
      wallMs: 42,
      cpuMs: 40,
      maxRssKb: 1700,
      timedOut: false,
    });
  });

  it('interpreta estouro de tempo', () => {
    const parsed = parseBoxMeta('status=TO\nexitcode=-1\nsignal=9\nwall_ms=1000\ntimed_out=1\n');
    expect(parsed.status).toBe('TO');
    expect(parsed.timedOut).toBe(true);
  });

  it('arquivo corrompido vira falha interna, nao veredito errado', () => {
    expect(parseBoxMeta('lixo aleatorio').status).toBe('XX');
    expect(parseBoxMeta('').status).toBe('XX');
    expect(parseBoxMeta('status=BANANA').status).toBe('XX');
  });

  it('ignora linhas sem separador', () => {
    const parsed = parseBoxMeta('status=OK\nlinha solta\ncpu_ms=5\n');
    expect(parsed.status).toBe('OK');
    expect(parsed.cpuMs).toBe(5);
  });
});

describe('traducao para veredito', () => {
  it('execucao normal fica pendente de comparacao', () => {
    expect(verdictFromExecution(meta(), limits)).toBeNull();
  });

  it('estouro de tempo', () => {
    expect(verdictFromExecution(meta({ status: 'TO' }), limits)).toBe('TIME_LIMIT_EXCEEDED');
  });

  it('estouro de saida', () => {
    expect(verdictFromExecution(meta({ status: 'OL' }), limits)).toBe('OUTPUT_LIMIT_EXCEEDED');
  });

  it('codigo de saida diferente de zero', () => {
    expect(verdictFromExecution(meta({ status: 'RE', exitCode: 1 }), limits)).toBe('RUNTIME_ERROR');
  });

  it('segfault', () => {
    expect(verdictFromExecution(meta({ status: 'SG', signal: 11 }), limits)).toBe('RUNTIME_ERROR');
  });

  it('pico de memoria acima do teto vira MLE', () => {
    expect(verdictFromExecution(meta({ maxRssKb: 300000 }), limits)).toBe(
      'MEMORY_LIMIT_EXCEEDED',
    );
  });

  it('SIGKILL sem timeout e tratado como memoria (cgroup matou)', () => {
    expect(verdictFromExecution(meta({ status: 'SG', signal: 9 }), limits)).toBe(
      'MEMORY_LIMIT_EXCEEDED',
    );
  });

  it('SIGKILL com timeout continua sendo tempo', () => {
    expect(verdictFromExecution(meta({ status: 'TO', signal: 9, timedOut: true }), limits)).toBe(
      'TIME_LIMIT_EXCEEDED',
    );
  });

  it('falha do sandbox nunca reprova o time', () => {
    expect(verdictFromExecution(meta({ status: 'XX' }), limits)).toBe('JUDGING_ERROR');
  });

  it('memoria exatamente no limite ainda passa', () => {
    expect(verdictFromExecution(meta({ maxRssKb: 262144 }), limits)).toBeNull();
  });
});

describe('montagem da linha de comando', () => {
  it('inclui todos os limites e o comando depois de --', () => {
    const args = buildBoxrunArgs({
      wallMs: 2000,
      cpuMs: 1000,
      memoryKb: 262144,
      outputKb: 65536,
      pidsLimit: 64,
      stdinPath: '/box/tests/0000.in',
      stdoutPath: '/box/out/0000.out',
      metaPath: '/box/out/0000.meta',
      command: ['/box/program'],
    });

    expect(args[0]).toBe('boxrun');
    expect(args).toContain('-t');
    expect(args[args.indexOf('-t') + 1]).toBe('2000');
    expect(args[args.indexOf('-c') + 1]).toBe('1000');
    expect(args.slice(args.indexOf('--') + 1)).toEqual(['/box/program']);
  });

  it('omite entrada e saida quando nao informadas', () => {
    const args = buildBoxrunArgs({
      wallMs: 1000,
      cpuMs: 1000,
      memoryKb: 0,
      outputKb: 1024,
      pidsLimit: 64,
      metaPath: '/box/compile.meta',
      command: ['g++', 'main.cpp'],
    });
    expect(args).not.toContain('-i');
  });

  it('arredonda milissegundos fracionados', () => {
    const args = buildBoxrunArgs({
      wallMs: 1500.7,
      cpuMs: 1000.2,
      memoryKb: 1024.9,
      outputKb: 100,
      pidsLimit: 32,
      metaPath: '/box/m',
      command: ['x'],
    });
    expect(args[args.indexOf('-t') + 1]).toBe('1501');
    expect(args[args.indexOf('-c') + 1]).toBe('1000');
  });
});

describe('divisao da linha de comando', () => {
  it('divide por espacos', () => {
    expect(splitCommand('g++ -O2 -o /box/program /box/main.cpp')).toEqual([
      'g++',
      '-O2',
      '-o',
      '/box/program',
      '/box/main.cpp',
    ]);
  });

  it('respeita aspas duplas', () => {
    expect(splitCommand('java -cp "/box/meu diretorio" Main')).toEqual([
      'java',
      '-cp',
      '/box/meu diretorio',
      'Main',
    ]);
  });

  it('respeita aspas simples', () => {
    expect(splitCommand("python3 -c 'print(1)'")).toEqual(['python3', '-c', 'print(1)']);
  });

  it('preserva argumento vazio entre aspas', () => {
    expect(splitCommand('cmd "" fim')).toEqual(['cmd', '', 'fim']);
  });

  it('ignora espacos repetidos', () => {
    expect(splitCommand('  a   b  ')).toEqual(['a', 'b']);
  });

  it('recusa aspas nao fechadas em vez de adivinhar', () => {
    expect(() => splitCommand('java -cp "aberto')).toThrow(/aspas/);
  });

  it('nao interpreta metacaracteres de shell', () => {
    // O ; e o && ficam como argumentos literais: nada de injecao de comando,
    // porque o comando vai direto para execvp, sem shell.
    expect(splitCommand('prog ; rm -rf /')).toEqual(['prog', ';', 'rm', '-rf', '/']);
    expect(splitCommand('prog && evil')).toEqual(['prog', '&&', 'evil']);
  });
});
