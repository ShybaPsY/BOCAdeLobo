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
      // Porta fechada de proposito: se o julgamento tentar falar com a API
      // durante o teste, ele falha rapido em vez de mascarar o problema.
      API_URL: 'http://127.0.0.1:9',
      LOG_LEVEL: 'error',
    },
  },
});
