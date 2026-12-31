/**
 * Traducao da DATABASE_URL do Prisma para uma URL que o libpq entende.
 *
 * O Prisma aceita parametros que as ferramentas nativas do PostgreSQL nao
 * conhecem -- `schema` e o mais comum. Passar a URL crua para o `pg_dump`
 * falha com "invalid URI query parameter".
 *
 * Vale o cuidado: o backup so e exercitado quando alguem clica em "gerar
 * backup", o que na pratica acontece pela primeira vez durante a prova.
 */

/** Parametros que o libpq conhece; o resto e especifico do Prisma. */
const LIBPQ_PARAMS = new Set([
  'application_name',
  'channel_binding',
  'client_encoding',
  'connect_timeout',
  'fallback_application_name',
  'gssencmode',
  'hostaddr',
  'keepalives',
  'keepalives_count',
  'keepalives_idle',
  'keepalives_interval',
  'options',
  'passfile',
  'requirepeer',
  'service',
  'sslcert',
  'sslcompression',
  'sslcrl',
  'sslkey',
  'sslmode',
  'sslrootcert',
  'target_session_attrs',
  'tcp_user_timeout',
]);

export interface PostgresConnectionInfo {
  /** URL aceita por pg_dump, psql e pg_restore. */
  url: string;
  /** Schema informado na URL do Prisma, quando houver. */
  schema: string | null;
}

export function toNativePostgresUrl(databaseUrl: string): PostgresConnectionInfo {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    // Formato desconhecido (connection string key=value, por exemplo):
    // devolve como esta e deixa a ferramenta nativa decidir.
    return { url: databaseUrl, schema: null };
  }

  const schema = parsed.searchParams.get('schema');

  for (const key of [...parsed.searchParams.keys()]) {
    if (!LIBPQ_PARAMS.has(key)) parsed.searchParams.delete(key);
  }

  // Prisma aceita "postgres://" e "postgresql://"; as ferramentas nativas
  // aceitam os dois, entao o protocolo fica como esta.
  return { url: parsed.toString(), schema: schema && schema.length > 0 ? schema : null };
}
