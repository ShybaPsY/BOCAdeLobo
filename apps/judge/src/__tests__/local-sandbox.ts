import { spawn } from 'node:child_process';
import type { SandboxRunner } from '../sandbox-runner.js';

/**
 * Executor de sandbox usado apenas nos testes.
 *
 * Roda o boxrun direto no host, traduzindo os caminhos "/box/..." para o
 * diretorio de trabalho real. Serve para exercitar o julgamento completo --
 * compilacao de verdade, execucao com limites de verdade, medicao de verdade
 * e comparacao de saida -- sem precisar de um daemon Docker no ambiente de CI.
 *
 * Nao substitui o teste com Docker: o que ele NAO cobre e o isolamento
 * (rede, cgroups, usuario), que e responsabilidade do container.
 */
export function createLocalSandbox(boxrunPath: string): SandboxRunner {
  const workDirs = new Map<string, string>();

  return {
    async start(options) {
      workDirs.set(options.name, options.workDir);
      return `local-${options.name}`;
    },

    async exec(name, argv, timeoutMs) {
      const workDir = workDirs.get(name);
      if (!workDir) throw new Error(`sandbox "${name}" nao foi iniciada`);

      const translated = argv.map((arg) =>
        arg === 'boxrun' ? boxrunPath : arg.replaceAll('/box', workDir),
      );

      return new Promise((resolve, reject) => {
        const child = spawn(translated[0]!, translated.slice(1), {
          cwd: workDir,
          stdio: ['ignore', 'ignore', 'pipe'],
        });

        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, timeoutMs);

        child.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ timedOut, code });
        });
      });
    },

    async remove(name) {
      workDirs.delete(name);
    },
  };
}
