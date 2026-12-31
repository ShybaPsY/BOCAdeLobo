import { execInContainer, removeContainer, startContainer } from './docker.js';

/**
 * Contrato do executor de sandbox.
 *
 * Existe para o julgamento nao ficar amarrado ao Docker: em producao o
 * executor e o Docker; nos testes e um executor local que roda o mesmo boxrun
 * direto, permitindo verificar compilacao, medicao de tempo e comparacao de
 * saida sem precisar de um daemon.
 */
export interface SandboxRunner {
  start(options: {
    name: string;
    workDir: string;
    memoryMb: number;
    ttlSeconds: number;
  }): Promise<string>;
  exec(
    name: string,
    argv: string[],
    timeoutMs: number,
  ): Promise<{ timedOut: boolean; code: number | null }>;
  remove(name: string): Promise<void>;
}

export const dockerSandbox: SandboxRunner = {
  start: (options) => startContainer(options),
  exec: async (name, argv, timeoutMs) => {
    const result = await execInContainer(name, argv, timeoutMs);
    return { timedOut: result.timedOut, code: result.code };
  },
  remove: (name) => removeContainer(name),
};
