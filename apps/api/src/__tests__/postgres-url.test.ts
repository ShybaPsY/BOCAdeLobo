import { describe, expect, it } from 'vitest';
import { toNativePostgresUrl } from '../lib/postgres-url.js';

/**
 * O backup roda pg_dump com a URL do banco. Como o Prisma usa parametros que
 * o libpq nao conhece, a traducao precisa estar certa -- caso contrario o
 * backup so falha quando alguem tenta usar, no meio da competicao.
 */
describe('traducao da URL do Postgres', () => {
  it('remove o parametro schema, que o pg_dump nao aceita', () => {
    const info = toNativePostgresUrl(
      'postgresql://usuario:senha@servidor:5432/banco?schema=public',
    );
    expect(info.url).not.toContain('schema');
    expect(info.url).toBe('postgresql://usuario:senha@servidor:5432/banco');
    expect(info.schema).toBe('public');
  });

  it('remove parametros de pool do Prisma', () => {
    const info = toNativePostgresUrl(
      'postgresql://u@h:5432/b?schema=public&connection_limit=10&pool_timeout=20&pgbouncer=true',
    );
    expect(info.url).toBe('postgresql://u@h:5432/b');
  });

  it('preserva parametros que o libpq entende', () => {
    const info = toNativePostgresUrl(
      'postgresql://u@h:5432/b?schema=public&sslmode=require&connect_timeout=10',
    );
    expect(info.url).toContain('sslmode=require');
    expect(info.url).toContain('connect_timeout=10');
    expect(info.url).not.toContain('schema=');
  });

  it('URL sem parametros fica intacta', () => {
    const url = 'postgresql://u:p@h:5432/b';
    expect(toNativePostgresUrl(url).url).toBe(url);
    expect(toNativePostgresUrl(url).schema).toBeNull();
  });

  it('aceita o esquema postgres://', () => {
    const info = toNativePostgresUrl('postgres://u@h/b?schema=app');
    expect(info.url).toBe('postgres://u@h/b');
    expect(info.schema).toBe('app');
  });

  it('preserva senha com caracteres especiais', () => {
    const info = toNativePostgresUrl('postgresql://u:s%40nha%3A1@h:5432/b?schema=public');
    expect(info.url).toContain('s%40nha%3A1');
  });

  it('string em formato desconhecido passa adiante sem quebrar', () => {
    const legado = 'host=servidor port=5432 dbname=banco';
    expect(toNativePostgresUrl(legado).url).toBe(legado);
  });

  it('schema vazio e tratado como ausente', () => {
    expect(toNativePostgresUrl('postgresql://u@h/b?schema=').schema).toBeNull();
  });
});
