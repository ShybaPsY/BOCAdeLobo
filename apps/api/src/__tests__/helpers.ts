import { randomBytes } from 'node:crypto';

/**
 * Monta um corpo multipart/form-data para usar com app.inject().
 * Existe para os testes exercitarem a MESMA rota de upload que os times usam,
 * em vez de gravar no banco por dentro e fingir que o upload funcionou.
 */
export function multipart(
  fields: Record<string, string>,
  files: Array<{ field: string; filename: string; content: string | Buffer; contentType?: string }> = [],
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----bdl${randomBytes(12).toString('hex')}`;
  const parts: Buffer[] = [];

  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }

  for (const file of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\n` +
          `Content-Type: ${file.contentType ?? 'application/octet-stream'}\r\n\r\n`,
      ),
    );
    parts.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content));
    parts.push(Buffer.from('\r\n'));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));

  return {
    payload: Buffer.concat(parts),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

/** Extrai o cookie de sessao de uma resposta de login. */
export function sessionCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
  const match = /bdl_session=([^;]+)/.exec(raw);
  if (!match) throw new Error('Cookie de sessao nao encontrado na resposta de login.');
  return `bdl_session=${match[1]}`;
}
