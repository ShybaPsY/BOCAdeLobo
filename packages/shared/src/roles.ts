/**
 * Perfis de usuario. Mesma divisao do BOCA, para que a equipe que ja opera
 * uma regional nao precise reaprender quem faz o que.
 */
export const ROLES = ['ADMIN', 'JUDGE', 'STAFF', 'SCORE', 'SITE', 'TEAM'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL_PT: Record<Role, string> = {
  ADMIN: 'Administrador',
  JUDGE: 'Juiz',
  STAFF: 'Equipe de apoio (balões e impressão)',
  SCORE: 'Placar (somente leitura)',
  SITE: 'Coordenador de sede',
  TEAM: 'Time',
};

/**
 * Papeis que enxergam o placar real mesmo depois do congelamento e que veem
 * submissoes de todos os times.
 */
export const PRIVILEGED_ROLES: readonly Role[] = ['ADMIN', 'JUDGE', 'SITE'];

export function canSeeUnfrozenScoreboard(role: Role): boolean {
  return PRIVILEGED_ROLES.includes(role);
}

export function canJudge(role: Role): boolean {
  return role === 'ADMIN' || role === 'JUDGE';
}

export function canAdminister(role: Role): boolean {
  return role === 'ADMIN';
}

export function canHandleBalloons(role: Role): boolean {
  return role === 'ADMIN' || role === 'STAFF' || role === 'SITE';
}
