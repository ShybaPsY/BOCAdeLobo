import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Os testes de integracao compartilham o mesmo banco: rodar em serie
    // evita que um limpe as tabelas enquanto o outro esta no meio do fluxo.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgresql://bdl@127.0.0.1:55432/bocadelobo?schema=public',
      SESSION_SECRET: 'teste-secreto-teste-secreto-teste-secreto',
      JUDGE_TOKEN: 'token-de-teste-do-autojudge',
      STORAGE_DIR: '/tmp/bocadelobo-test/storage',
      BACKUP_DIR: '/tmp/bocadelobo-test/backups',
      LOG_LEVEL: 'fatal',
      SUBMISSION_RATE_PER_MINUTE: '100',
    },
  },
});
