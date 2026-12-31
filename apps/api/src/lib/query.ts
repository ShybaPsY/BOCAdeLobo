import { z } from 'zod';

/**
 * Booleano vindo da query string.
 *
 * Nao troque por `z.coerce.boolean()`: ele aplica `Boolean(valor)` e, como
 * toda query string e texto, "false" viraria `true`. Valor desconhecido e
 * recusado em vez de adivinhado.
 */
export const booleanQuery = z
  .union([
    z.boolean(),
    z
      .string()
      .transform((valor) => valor.trim().toLowerCase())
      .pipe(z.enum(['true', 'false', '1', '0', 'sim', 'nao', 'yes', 'no', '']))
      .transform((valor) => valor === 'true' || valor === '1' || valor === 'sim' || valor === 'yes'),
  ])
  .describe('booleano de query string');

/** Pagina e tamanho de pagina, com o mesmo teto em toda a API. */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};

export function paginacao(query: { page: number; pageSize: number }): {
  skip: number;
  take: number;
} {
  return { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
}
