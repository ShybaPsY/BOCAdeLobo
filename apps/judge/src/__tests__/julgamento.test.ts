import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JudgingTaskPayload } from '../api-client.js';
import { config } from '../config.js';
import { judgeTask } from '../judge.js';
import { createLocalSandbox } from './local-sandbox.js';

/**
 * Julgamento de ponta a ponta com compilacao e execucao reais.
 *
 * Cobre os casos que decidem a vida de um time: acerto, resposta errada,
 * estouro de tempo, erro de compilacao, erro de execucao, saida grande demais
 * e diferencas de formatacao que NAO podem reprovar.
 */

// Precisa ser o mesmo diretorio que o modulo de configuracao leu na
// importacao: o cache de casos de teste e procurado la.
const workRoot = config.JUDGE_WORK_DIR;
let sandbox: ReturnType<typeof createLocalSandbox>;
const boxrunPath = join(tmpdir(), `boxrun-teste-${process.pid}`);
const hasCompiler = (() => {
  try {
    execFileSync('gcc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

beforeAll(async () => {
  await rm(workRoot, { recursive: true, force: true });
  await mkdir(join(workRoot, 'runs'), { recursive: true });
  await mkdir(join(workRoot, 'cache'), { recursive: true });

  const source = resolve(process.cwd(), '../../docker/sandbox/boxrun.c');
  execFileSync('gcc', ['-O2', '-Wall', '-Wextra', '-o', boxrunPath, source]);
  sandbox = createLocalSandbox(boxrunPath);
});

afterAll(async () => {
  await rm(workRoot, { recursive: true, force: true });
  await rm(boxrunPath, { force: true });
});

/**
 * Monta uma tarefa de julgamento equivalente a que a API entrega, com os
 * casos de teste ja em cache (o cache e por hash do conteudo, entao gravar
 * o arquivo com o hash certo dispensa a rede).
 */
async function buildTask(options: {
  source: string;
  tests: Array<{ input: string; expected: string }>;
  timeLimitMs?: number;
  memoryLimitMb?: number;
  outputLimitKb?: number;
  comparisonMode?: 'EXACT' | 'TOKENS' | 'FLOAT';
  reportPresentationError?: boolean;
}): Promise<JudgingTaskPayload> {
  const { createHash } = await import('node:crypto');
  const { writeFile } = await import('node:fs/promises');
  const submissionId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const testCases = [];
  for (const [index, test] of options.tests.entries()) {
    const inputHash = createHash('sha256').update(test.input).digest('hex');
    const expectedHash = createHash('sha256').update(test.expected).digest('hex');
    await writeFile(join(workRoot, 'cache', inputHash), test.input);
    await writeFile(join(workRoot, 'cache', expectedHash), test.expected);
    testCases.push({
      id: `test-${index}`,
      index,
      inputHash,
      expectedHash,
      inputBytes: test.input.length,
      expectedBytes: test.expected.length,
    });
  }

  return {
    id: `task-${submissionId}`,
    attempts: 1,
    submission: {
      id: submissionId,
      number: 1,
      sourceFileName: 'main.c',
      sourceHash: 'x',
      source: Buffer.from(options.source).toString('base64'),
    },
    language: {
      code: 'c',
      name: 'C',
      sourceFileName: 'main.c',
      compileCommand: 'gcc -x c -O2 -std=gnu17 -o {exe} {src} -lm',
      runCommand: '{exe}',
      compileTimeLimitSeconds: 30,
      timeLimitMultiplier: 1,
      memoryOverheadMb: 16,
      applyAddressSpaceLimit: true,
      mainClassDetection: 'NONE',
    },
    problem: {
      id: 'problema',
      letter: 'A',
      timeLimitMs: options.timeLimitMs ?? 2000,
      memoryLimitMb: options.memoryLimitMb ?? 256,
      outputLimitKb: options.outputLimitKb ?? 65536,
      comparisonMode: options.comparisonMode ?? 'TOKENS',
      floatAbsoluteTolerance: 1e-6,
      floatRelativeTolerance: 1e-6,
      reportPresentationError: options.reportPresentationError ?? false,
      caseSensitive: true,
      checkerSource: null,
    },
    testCases,
  };
}

const SOMA = `#include <stdio.h>
int main(void){int a,b;while(scanf("%d %d",&a,&b)==2)printf("%d\\n",a+b);return 0;}
`;

describe.skipIf(!hasCompiler)('julgamento com compilacao e execucao reais', () => {
  it('aceita programa compilado com mais de 4 MB, como o .jar do Kotlin', async () => {
    const task = await buildTask({
      source: `#include <stdio.h>
static char grande[6 * 1024 * 1024] = {1};
int main(void){int a,b;if(scanf("%d %d",&a,&b)!=2)return 1;printf("%d\\n",a+b+grande[5]);return 0;}
`,
      tests: [{ input: '2 3\n', expected: '5\n' }],
    });
    const result = await judgeTask(task, sandbox);
    expect(result.verdict).toBe('ACCEPTED');
  });

  it('aceita a solucao correta', async () => {
    const task = await buildTask({
      source: SOMA,
      tests: [
        { input: '2 3\n', expected: '5\n' },
        { input: '10 20\n', expected: '30\n' },
      ],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('ACCEPTED');
    expect(outcome.passedTests).toBe(2);
    expect(outcome.totalTests).toBe(2);
    expect(outcome.failedTestIndex).toBeNull();
    expect(outcome.cpuTimeMs).toBeGreaterThanOrEqual(0);
  });

  it('reprova resposta errada apontando o caso', async () => {
    const task = await buildTask({
      source: SOMA,
      tests: [
        { input: '2 3\n', expected: '5\n' },
        { input: '10 20\n', expected: '31\n' },
      ],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('WRONG_ANSWER');
    expect(outcome.failedTestIndex).toBe(1);
    expect(outcome.passedTests).toBe(1);
    expect(outcome.judgeMessage).toContain('31');
  });

  it('para no primeiro caso que falha', async () => {
    const task = await buildTask({
      source: SOMA,
      tests: [
        { input: '1 1\n', expected: '9\n' },
        { input: '2 2\n', expected: '4\n' },
        { input: '3 3\n', expected: '6\n' },
      ],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('WRONG_ANSWER');
    expect(outcome.failedTestIndex).toBe(0);
    expect(outcome.testResults).toHaveLength(1);
  });

  it('nao reprova por espaco ou quebra de linha a mais', async () => {
    const task = await buildTask({
      source: `#include <stdio.h>
int main(void){printf("1 2 3   \\n\\n\\n");return 0;}
`,
      tests: [{ input: '', expected: '1 2 3\n' }],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('ACCEPTED');
  });

  it('detecta estouro de tempo', async () => {
    const task = await buildTask({
      source: `int main(void){volatile long x=0;for(;;)x++;return 0;}
`,
      tests: [{ input: '', expected: '' }],
      timeLimitMs: 500,
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('TIME_LIMIT_EXCEEDED');
    expect(outcome.failedTestIndex).toBe(0);
  });

  /**
   * Regressao encontrada num ensaio: o mesmo programa em laco infinito era
   * classificado ora como tempo excedido, ora como erro de execucao.
   *
   * Causa: o RLIMIT_CPU do kernel trabalha em segundos inteiros, entao com um
   * limite de 1000 ms o SIGXCPU chega com o tempo medido EXATAMENTE igual ao
   * limite, e a comparacao "maior que o limite" dava falso. Como os limites da
   * Maratona sao justamente segundos redondos, isso atingiria a prova inteira.
   *
   * O teste roda varias vezes de proposito: o defeito dependia de
   * arredondamento e nao aparecia numa execucao unica.
   */
  it.each([1000, 2000])(
    'limite de %d ms sempre da tempo excedido, nunca erro de execucao',
    async (timeLimitMs) => {
      for (let tentativa = 0; tentativa < 4; tentativa += 1) {
        const task = await buildTask({
          source: `int main(void){volatile long long x=0;for(;;)x++;return 0;}\n`,
          tests: [{ input: '', expected: '' }],
          timeLimitMs,
        });

        const outcome = await judgeTask(task, sandbox);
        expect(outcome.verdict).toBe('TIME_LIMIT_EXCEEDED');
      }
    },
  );

  it('detecta erro de compilacao e guarda a mensagem do compilador', async () => {
    const task = await buildTask({
      source: 'int main(void){ isto nao e C valido }\n',
      tests: [{ input: '', expected: '' }],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('COMPILATION_ERROR');
    expect(outcome.compileOutput).toBeTruthy();
    expect(outcome.compileOutput).toMatch(/error|erro/i);
    expect(outcome.totalTests).toBe(1);
    expect(outcome.passedTests).toBe(0);
  });

  it('detecta erro de execucao', async () => {
    const task = await buildTask({
      source: `int main(void){int *p=0;*p=1;return 0;}
`,
      tests: [{ input: '', expected: '' }],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('RUNTIME_ERROR');
  });

  it('detecta codigo de saida diferente de zero', async () => {
    const task = await buildTask({
      source: `int main(void){return 3;}
`,
      tests: [{ input: '', expected: '' }],
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('RUNTIME_ERROR');
    expect(outcome.testResults[0]?.exitCode).toBe(3);
  });

  it('detecta saida maior que o limite', async () => {
    const task = await buildTask({
      source: `#include <stdio.h>
int main(void){for(long i=0;i<10000000;i++)printf("uma linha bem comprida %ld\\n",i);return 0;}
`,
      tests: [{ input: '', expected: 'nada\n' }],
      outputLimitKb: 64,
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('OUTPUT_LIMIT_EXCEEDED');
  });

  it('detecta estouro de memoria', async () => {
    const task = await buildTask({
      source: `#include <stdlib.h>
#include <string.h>
int main(void){
  for(int i=0;i<400;i++){
    char *p = malloc(4*1024*1024);
    if(!p) return 1;
    memset(p,1,4*1024*1024);
  }
  return 0;
}
`,
      tests: [{ input: '', expected: '' }],
      memoryLimitMb: 64,
      timeLimitMs: 5000,
    });

    const outcome = await judgeTask(task, sandbox);
    // Com RLIMIT_AS o malloc falha e o programa sai com 1; sem ele o pico de
    // RSS ultrapassa o teto. Os dois caminhos sao aceitaveis, desde que o time
    // nao receba "resposta errada" por um problema de memoria.
    expect(['MEMORY_LIMIT_EXCEEDED', 'RUNTIME_ERROR']).toContain(outcome.verdict);
  });

  it('comparacao de ponto flutuante aceita dentro da tolerancia', async () => {
    const task = await buildTask({
      source: `#include <stdio.h>
int main(void){printf("0.3333333333\\n");return 0;}
`,
      tests: [{ input: '', expected: '0.333333\n' }],
      comparisonMode: 'FLOAT',
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('ACCEPTED');
  });

  it('presentation error quando o problema pede', async () => {
    const task = await buildTask({
      source: `#include <stdio.h>
int main(void){printf("1\\n2\\n");return 0;}
`,
      tests: [{ input: '', expected: '1 2\n' }],
      reportPresentationError: true,
    });

    const outcome = await judgeTask(task, sandbox);
    expect(outcome.verdict).toBe('PRESENTATION_ERROR');
  });

  it('limpa o diretorio de trabalho depois de julgar', async () => {
    const task = await buildTask({
      source: SOMA,
      tests: [{ input: '1 1\n', expected: '2\n' }],
    });

    await judgeTask(task, sandbox);
    expect(existsSync(join(workRoot, 'runs', task.submission.id))).toBe(false);
  });

  it('problema sem casos de teste vira falha de infraestrutura, nao veredito', async () => {
    const task = await buildTask({ source: SOMA, tests: [] });
    await expect(judgeTask(task, sandbox)).rejects.toThrow(/casos de teste/);
  });
});
