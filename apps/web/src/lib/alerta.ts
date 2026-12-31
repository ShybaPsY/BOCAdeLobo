'use client';

/**
 * Aviso sonoro. Este arquivo so emite som; quem decide o que merece alerta e
 * `lib/notificacoes.tsx`.
 *
 * O som e sintetizado com a Web Audio API em vez de vir de um arquivo: o
 * servidor da competicao pode estar sem internet.
 */

const CHAVE_SOM = 'bocadelobo:som';

/**
 * Um unico contexto de audio, destravado no primeiro clique e mantido vivo.
 * Criar um novo a cada aviso falha em aba de segundo plano, que e justamente
 * quando o alerta precisa tocar.
 */
let contexto: AudioContext | null = null;

function obterContexto(): AudioContext | null {
  try {
    const Contexto =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Contexto) return null;
    contexto ??= new Contexto();
    // Fica suspenso enquanto o navegador nao viu nenhum gesto do usuario.
    if (contexto.state === 'suspended') void contexto.resume().catch(() => undefined);
    return contexto;
  } catch {
    return null;
  }
}

/** Chame no primeiro gesto da pessoa: e quando da para destravar o audio. */
export function destravarAudio(): void {
  obterContexto();
}

/** Dois tons curtos, agradaveis o bastante para tocar dezenas de vezes. */
function tocar(frequencias: number[], volume = 0.18): void {
  const ctx = obterContexto();
  if (!ctx) return;

  try {
    frequencias.forEach((frequencia, indice) => {
      const oscilador = ctx.createOscillator();
      const ganho = ctx.createGain();
      oscilador.type = 'sine';
      oscilador.frequency.value = frequencia;

      const inicio = ctx.currentTime + indice * 0.14;
      const fim = inicio + 0.13;
      // Envelope suave: sem o fade, o som estala.
      ganho.gain.setValueAtTime(0, inicio);
      ganho.gain.linearRampToValueAtTime(volume, inicio + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.001, fim);

      oscilador.connect(ganho);
      ganho.connect(ctx.destination);
      oscilador.start(inicio);
      oscilador.stop(fim + 0.02);
    });
  } catch {
    // Sem audio disponivel: o aviso visual continua funcionando.
  }
}

export type TipoDeAlerta = 'balao' | 'duvida' | 'veredito' | 'aviso';

// Subindo e coisa boa (balao, veredito); descendo e alguem esperando por voce.
const TONS: Record<TipoDeAlerta, number[]> = {
  balao: [660, 880],
  duvida: [880, 620],
  veredito: [740, 990],
  aviso: [560],
};

export function tocarAlerta(tipo: TipoDeAlerta): void {
  tocar(TONS[tipo]);
}
