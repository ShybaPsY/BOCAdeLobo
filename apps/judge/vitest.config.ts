import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Compilar C de verdade em cada caso leva alguns segundos.
    testTimeout: 60000,
    hookTimeout: 60000,
    env: {
      JUDGE_TOKEN: 'token-de-teste-do-autojudge',
      JUDGE_WORK_DIR: '/tmp/bocadelobo-judge-test',
      // O RLIMIT_NPROC conta os processos do usuario inteiro. No container ele e
      // um usuario proprio; aqui e o de quem roda o teste, que ja passa dos 128
      // do padrao, e ai o gcc nem consegue abrir.
      JUDGE_PIDS_LIMIT: '4096',
      // Porta fechada de proposito: se o julgamento tentar falar com a API
      // durante o teste, ele falha rapido em vez de mascarar o problema.
      API_URL: 'http://127.0.0.1:9',
      LOG_LEVEL: 'error',
    },
  },
});
