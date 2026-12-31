import { VERDICT_LABEL_PT, VERDICT_SHORT, type Verdict } from '@bocadelobo/shared';

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((value) => String(value).padStart(2, '0')).join(':');
}

/** Tempo curto usado nas celulas do placar (minutos de prova). */
export function minutes(seconds: number | null): string {
  if (seconds === null) return '';
  return String(Math.floor(seconds / 60));
}

export function verdictLabel(verdict: string): string {
  return VERDICT_LABEL_PT[verdict as Verdict] ?? verdict;
}

export function verdictShort(verdict: string): string {
  return VERDICT_SHORT[verdict as Verdict] ?? verdict;
}

/** Cor semantica de um veredito, usada em chips e bordas. */
export function verdictTone(verdict: string): 'ok' | 'fail' | 'wait' | 'neutral' {
  if (verdict === 'ACCEPTED') return 'ok';
  if (verdict === 'PENDING' || verdict === 'JUDGING') return 'wait';
  if (verdict === 'CONTACT_STAFF' || verdict === 'JUDGING_ERROR') return 'neutral';
  return 'fail';
}

export function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function relativeTime(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

export function waiting(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

/**
 * Escolhe texto preto ou branco sobre a cor do balao, pela luminancia.
 * Sem isso, um balao amarelo com texto branco fica ilegivel no painel do staff.
 */
export function contrastingText(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  return luminance > 0.45 ? '#0b0f17' : '#ffffff';
}
