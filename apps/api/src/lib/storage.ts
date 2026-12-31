import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { env } from '../env.js';
import { AppError, badRequest } from './errors.js';

/**
 * Armazenamento de arquivos (fontes submetidos, casos de teste, enunciados,
 * impressoes) num volume no disco. O banco guarda apenas caminhos relativos.
 */

const ROOT = resolve(env.STORAGE_DIR);

export async function ensureStorage(): Promise<void> {
  for (const folder of ['submissions', 'problems', 'prints', 'tmp']) {
    await mkdir(join(ROOT, folder), { recursive: true });
  }
  await mkdir(resolve(env.BACKUP_DIR), { recursive: true });
}

/**
 * Resolve um caminho relativo dentro do volume, recusando qualquer tentativa
 * de escapar do diretorio raiz (path traversal).
 */
export function resolveStoragePath(relativePath: string): string {
  const normalized = normalize(relativePath).replace(/^([./\\])+/, '');
  const absolute = resolve(ROOT, normalized);
  if (absolute !== ROOT && !absolute.startsWith(ROOT + sep)) {
    throw badRequest('Caminho de arquivo inválido.');
  }
  return absolute;
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export interface StoredFile {
  relativePath: string;
  hash: string;
  bytes: number;
}

export async function storeFile(relativePath: string, data: Buffer): Promise<StoredFile> {
  const absolute = resolveStoragePath(relativePath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, data);
  return { relativePath, hash: sha256(data), bytes: data.byteLength };
}

/**
 * Le um arquivo do volume.
 *
 * Arquivo ausente vira um erro explicado, nao um ENOENT cru virando 500. Isso
 * acontece de verdade: restauracao de backup so do banco, volume nao montado,
 * disco trocado. No meio da prova, o juiz precisa ler "o arquivo sumiu do
 * volume" e nao "erro interno" -- e a tela que ele estava usando nao pode
 * parar de funcionar por causa de uma submissao.
 */
export async function readStoredFile(relativePath: string): Promise<Buffer> {
  try {
    return await readFile(resolveStoragePath(relativePath));
  } catch (error) {
    throw asStorageError(error, relativePath);
  }
}

export function streamStoredFile(relativePath: string): NodeJS.ReadableStream {
  return createReadStream(resolveStoragePath(relativePath));
}

/** Garante que o arquivo existe antes de comecar a transmitir. */
export async function requireStoredFile(relativePath: string): Promise<string> {
  const absolute = resolveStoragePath(relativePath);
  try {
    const info = await stat(absolute);
    if (!info.isFile()) throw new Error('não é arquivo');
    return absolute;
  } catch (error) {
    throw asStorageError(error, relativePath);
  }
}

function asStorageError(error: unknown, relativePath: string): AppError {
  if (error instanceof AppError) return error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return new AppError(
      410,
      'ARQUIVO_AUSENTE',
      `O arquivo "${relativePath}" não está no volume de armazenamento. ` +
        'Isso costuma indicar backup restaurado sem os arquivos ou volume não montado.',
    );
  }
  return new AppError(500, 'ERRO_ARMAZENAMENTO', `Falha ao ler "${relativePath}".`);
}

export async function storedFileExists(relativePath: string): Promise<boolean> {
  try {
    const info = await stat(resolveStoragePath(relativePath));
    return info.isFile();
  } catch {
    return false;
  }
}

export async function removeStoredPath(relativePath: string): Promise<void> {
  await rm(resolveStoragePath(relativePath), { recursive: true, force: true });
}

/** Sanitiza um nome de arquivo enviado pelo usuario. */
export function safeFileName(name: string, fallback = 'arquivo'): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

export const submissionPath = (submissionId: string, fileName: string) =>
  join('submissions', submissionId, fileName);
export const testCaseInputPath = (problemId: string, index: number) =>
  join('problems', problemId, 'tests', `${String(index).padStart(4, '0')}.in`);
export const testCaseOutputPath = (problemId: string, index: number) =>
  join('problems', problemId, 'tests', `${String(index).padStart(4, '0')}.out`);
export const statementPath = (problemId: string, fileName: string) =>
  join('problems', problemId, 'statement', fileName);
export const printJobPath = (jobId: string, fileName: string) =>
  join('prints', jobId, fileName);
export const problemFolder = (problemId: string) => join('problems', problemId);
export const storageRoot = () => ROOT;
