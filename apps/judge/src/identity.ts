import { NOME_LOCAL, config } from './config.js';

/**
 * Nome com que este processo aparece no painel. JUDGE_HOSTNAME, quando
 * definido, manda; senao a API entrega uma vaga na subida e ela e gravada aqui.
 */
let atual = config.JUDGE_HOSTNAME ?? NOME_LOCAL;

export const nomeFixadoPeloOperador = config.JUDGE_HOSTNAME !== undefined;

export function judgeHostname(): string {
  return atual;
}

export function setJudgeHostname(nome: string): void {
  atual = nome;
}
