/**
 * Vereditos suportados pelo juiz.
 *
 * O conjunto espelha as respostas do BOCA (o juiz oficial da Maratona de
 * Programacao) acrescido de alguns vereditos que o autojudge sabe distinguir
 * com precisao (MEMORY_LIMIT_EXCEEDED e OUTPUT_LIMIT_EXCEEDED). Quem opera a
 * competicao pode desativar os vereditos extras e mapea-los para
 * RUNTIME_ERROR / WRONG_ANSWER na configuracao da competicao, para ficar
 * identico ao comportamento do BOCA.
 */
export const VERDICTS = [
  'PENDING',
  'JUDGING',
  'ACCEPTED',
  'WRONG_ANSWER',
  'PRESENTATION_ERROR',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
  'COMPILATION_ERROR',
  'CONTACT_STAFF',
  'JUDGING_ERROR',
] as const;

export type Verdict = (typeof VERDICTS)[number];

/** Vereditos que o autojudge pode produzir (os demais sao estados ou manuais). */
export const AUTOJUDGE_VERDICTS: readonly Verdict[] = [
  'ACCEPTED',
  'WRONG_ANSWER',
  'PRESENTATION_ERROR',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'OUTPUT_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
  'COMPILATION_ERROR',
  'JUDGING_ERROR',
];

/** Estados que indicam que a submissao ainda nao tem resposta definitiva. */
export const NON_FINAL_VERDICTS: readonly Verdict[] = ['PENDING', 'JUDGING'];

export function isFinalVerdict(verdict: Verdict): boolean {
  return !NON_FINAL_VERDICTS.includes(verdict);
}

export function isAccepted(verdict: Verdict): boolean {
  return verdict === 'ACCEPTED';
}

/** Texto curto exibido para os times, no estilo BOCA ("YES" / "NO - ..."). */
export const VERDICT_BOCA_LABEL: Record<Verdict, string> = {
  PENDING: 'Aguardando julgamento',
  JUDGING: 'Em julgamento',
  ACCEPTED: 'YES',
  WRONG_ANSWER: 'NO - Wrong answer',
  PRESENTATION_ERROR: 'NO - Presentation error',
  TIME_LIMIT_EXCEEDED: 'NO - Time limit exceeded',
  MEMORY_LIMIT_EXCEEDED: 'NO - Memory limit exceeded',
  OUTPUT_LIMIT_EXCEEDED: 'NO - Output limit exceeded',
  RUNTIME_ERROR: 'NO - Runtime error',
  COMPILATION_ERROR: 'NO - Compilation error',
  CONTACT_STAFF: 'NO - Contact staff',
  JUDGING_ERROR: 'NO - Contact staff',
};

export const VERDICT_LABEL_PT: Record<Verdict, string> = {
  PENDING: 'Aguardando julgamento',
  JUDGING: 'Em julgamento',
  ACCEPTED: 'Aceito',
  WRONG_ANSWER: 'Resposta errada',
  PRESENTATION_ERROR: 'Erro de apresentação',
  TIME_LIMIT_EXCEEDED: 'Tempo limite excedido',
  MEMORY_LIMIT_EXCEEDED: 'Memória excedida',
  OUTPUT_LIMIT_EXCEEDED: 'Saída excedida',
  RUNTIME_ERROR: 'Erro de execução',
  COMPILATION_ERROR: 'Erro de compilação',
  CONTACT_STAFF: 'Procure a equipe de apoio',
  JUDGING_ERROR: 'Falha no julgamento',
};

/** Sigla curta usada nas telas densas (fila do juiz, historico do time). */
export const VERDICT_SHORT: Record<Verdict, string> = {
  PENDING: '...',
  JUDGING: '...',
  ACCEPTED: 'AC',
  WRONG_ANSWER: 'WA',
  PRESENTATION_ERROR: 'PE',
  TIME_LIMIT_EXCEEDED: 'TLE',
  MEMORY_LIMIT_EXCEEDED: 'MLE',
  OUTPUT_LIMIT_EXCEEDED: 'OLE',
  RUNTIME_ERROR: 'RTE',
  COMPILATION_ERROR: 'CE',
  CONTACT_STAFF: 'CS',
  JUDGING_ERROR: 'ERR',
};
