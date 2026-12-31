'use client';

import { useEffect, useState } from 'react';

type Tema = 'escuro' | 'claro';
const CHAVE = 'bocadelobo:tema';

/**
 * Alterna entre arquibancada (escuro) e papel (claro).
 *
 * Existe por um motivo pratico: auditorio com projetor fraco ou muita luz
 * natural come o tema escuro, e o placar precisa ser legivel do fundo da sala.
 * A escolha fica no navegador de quem opera, nao no servidor -- cada tela da
 * competicao pode querer uma coisa.
 */
export function TemaToggle() {
  const [tema, setTema] = useState<Tema>('escuro');

  useEffect(() => {
    try {
      const guardado = window.localStorage.getItem(CHAVE);
      if (guardado === 'claro' || guardado === 'escuro') aplicar(guardado);
    } catch {
      // Navegador bloqueando armazenamento: segue no padrao.
    }
  }, []);

  function aplicar(proximo: Tema) {
    setTema(proximo);
    document.documentElement.dataset.tema = proximo === 'claro' ? 'claro' : '';
    try {
      window.localStorage.setItem(CHAVE, proximo);
    } catch {
      // Preferencia vale so para esta sessao.
    }
  }

  return (
    <button
      type="button"
      onClick={() => aplicar(tema === 'claro' ? 'escuro' : 'claro')}
      title={tema === 'claro' ? 'Mudar para o tema escuro' : 'Mudar para o tema claro'}
      aria-label="Alternar tema"
      className="text-base-600 transition-colors hover:text-base-200"
    >
      {tema === 'claro' ? (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
          <circle cx="12" cy="12" r="4.2" fill="currentColor" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angulo) => (
            <rect
              key={angulo}
              x="11.2"
              y="1.4"
              width="1.6"
              height="3.4"
              fill="currentColor"
              transform={`rotate(${angulo} 12 12)`}
            />
          ))}
        </svg>
      )}
    </button>
  );
}
