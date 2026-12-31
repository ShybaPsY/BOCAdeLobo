'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { clock } from '@/lib/format';
import { homeForRole, useSession, type SessionUser } from '@/lib/session';
import { Balloon, Spinner, Wordmark } from '@/components/ui';

/**
 * Porta de entrada do sistema. Mostra o estado real da prova (falta quanto, ja
 * comecou, congelou, acabou) antes de pedir senha.
 *
 * A cena e toda CSS e SVG: o servidor da prova pode estar sem internet.
 */

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, contest, clockSkewMs, refresh } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [verSenha, setVerSenha] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Contador que sobe a cada erro: e a chave que reinicia a animacao de
  // negativa, senao o segundo erro seguido nao mexeria em nada na tela.
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (user) router.replace(params.get('destino') ?? homeForRole(user.role));
  }, [user, router, params]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await api.post<{ user: SessionUser }>('/auth/login', {
        username: username.trim(),
        password,
      });
      await refresh();
      router.replace(params.get('destino') ?? homeForRole(response.user.role));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Não consegui entrar. Tente novamente.');
      setTentativa((valor) => valor + 1);
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen lg:grid lg:grid-cols-[1.15fr_1fr]">
      <Arena contest={contest} clockSkewMs={clockSkewMs} />

      {/* ---------- coluna do formulario ---------- */}
      <div className="relative z-10 flex flex-col bg-base-950 px-6 py-10 sm:px-12 lg:border-l lg:border-base-800 lg:px-14">
        <div className="lg:hidden">
          <Wordmark />
        </div>

        <div className="flex flex-1 flex-col justify-center py-10">
          <div key={tentativa} className={`w-full max-w-[23rem] ${error ? 'animate-negar' : ''}`}>
            <p className="eyebrow">Entrar no sistema</p>
            <h2 className="mt-2 font-display text-[2rem] font-bold uppercase leading-[0.95] tracking-title">
              Usuário e senha
              <br />
              da sua equipe
            </h2>
            <p className="mt-3 text-sm leading-snug text-base-400">
              A organização entrega os dois no início da prova. Perdeu? Chame um professor da sala.
            </p>

            <form onSubmit={handleSubmit} className="mt-8 space-y-5">
              <div>
                <label className="label" htmlFor="usuario">
                  Usuário
                </label>
                <input
                  id="usuario"
                  className="input font-mono !py-2.5"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  autoFocus
                  required
                />
              </div>

              <div>
                <label className="label" htmlFor="senha">
                  Senha
                </label>
                <div className="relative">
                  <input
                    id="senha"
                    type={verSenha ? 'text' : 'password'}
                    className="input font-mono !py-2.5 pr-16"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    // O Caps Lock ligado e a explicacao mais comum para "a
                    // senha que o professor me deu nao funciona".
                    onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
                    onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setVerSenha((valor) => !valor)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 font-display text-[0.65rem] font-semibold uppercase tracking-caps text-base-400 transition-colors hover:text-base-100"
                    tabIndex={-1}
                  >
                    {verSenha ? 'ocultar' : 'ver'}
                  </button>
                </div>
                {capsLock && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-wait">
                    <span className="chip bg-wait/15 text-wait">Caps Lock</span>
                    está ligado
                  </p>
                )}
              </div>

              {error && (
                <div className="border-l-2 border-fail bg-fail/10 px-3 py-2 text-sm text-fail">
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="btn-primary w-full !py-3 !text-[0.9rem]"
                disabled={submitting}
              >
                {submitting && <Spinner />}
                {submitting ? 'Entrando' : 'Entrar'}
              </button>
            </form>

            <div className="mt-7 border-t border-base-800 pt-5">
              <a
                href="/placar"
                className="group font-display text-[0.8rem] font-semibold uppercase tracking-caps text-base-400 transition-colors hover:text-accent"
              >
                Ver o placar sem entrar
                <span className="ml-1 inline-block transition-transform group-hover:translate-x-1">
                  →
                </span>
              </a>

              {/* Legenda das cores. Serve de decoracao e de explicacao ao mesmo
                  tempo: quem nunca viu uma maratona entende, antes de entrar,
                  que cada letra tem uma cor e que a cor e o balao. */}
              <div className="mt-7">
                <p className="eyebrow">Um problema, uma cor</p>
                <div className="mt-2.5 flex flex-wrap items-end gap-1.5">
                  {LEGENDA.map((problema) => (
                    <Balloon
                      key={problema.letra}
                      colorHex={problema.cor}
                      letter={problema.letra}
                      size="sm"
                      title={`Problema ${problema.letra}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-base-600">
          BOCAdeLobo · juiz para competições no formato ICPC
        </p>
      </div>
    </div>
  );
}

/** As mesmas cores das celulas do placar, na ordem das letras. */
const LEGENDA = [
  { letra: 'A', cor: '#d04e3e' },
  { letra: 'B', cor: '#2a9da8' },
  { letra: 'C', cor: '#4aa86c' },
  { letra: 'D', cor: '#e0b236' },
  { letra: 'E', cor: '#c98bd0' },
  { letra: 'F', cor: '#e08a3c' },
  { letra: 'G', cor: '#7c6fd0' },
  { letra: 'H', cor: '#5aa9d6' },
  { letra: 'I', cor: '#d0526f' },
  { letra: 'J', cor: '#8fbf3f' },
  { letra: 'K', cor: '#3fb5a0' },
  { letra: 'L', cor: '#b57a4a' },
];

/* ------------------------------------------------------------------ */
/* A arena                                                             */
/* ------------------------------------------------------------------ */

interface ContestDaSessao {
  name: string;
  startsAt: string;
  durationSeconds: number;
  status: { phase: string; elapsedSeconds: number; remainingSeconds: number };
}

/**
 * Lado esquerdo: o salao.
 *
 * Os baloes SOBEM continuamente, nao ficam boiando no lugar. E a imagem do
 * momento em que a prova acontece de verdade -- alguem acertou, o balao sai da
 * mesa e atravessa a sala -- e da a tela um movimento que nao depende de
 * nenhum recurso baixado.
 */
function Arena({
  contest,
  clockSkewMs,
}: {
  contest: ContestDaSessao | null;
  clockSkewMs: number;
}) {
  const palco = useRef<HTMLDivElement>(null);

  // Paralaxe pelo ponteiro. Escrito direto na variavel CSS dentro de um
  // requestAnimationFrame: passar por estado do React re-renderizaria a cena
  // inteira a cada pixel de mouse.
  useEffect(() => {
    const elemento = palco.current;
    if (!elemento) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let pedido = 0;
    const mover = (evento: PointerEvent) => {
      if (pedido) return;
      pedido = requestAnimationFrame(() => {
        pedido = 0;
        const x = evento.clientX / window.innerWidth - 0.5;
        const y = evento.clientY / window.innerHeight - 0.5;
        elemento.style.setProperty('--px', String(x));
        elemento.style.setProperty('--py', String(y));
      });
    };

    window.addEventListener('pointermove', mover);
    return () => {
      window.removeEventListener('pointermove', mover);
      if (pedido) cancelAnimationFrame(pedido);
    };
  }, []);

  return (
    <aside
      ref={palco}
      className="relative flex min-h-[26rem] flex-col justify-between overflow-hidden bg-base-900 px-6 py-10 sm:px-12 lg:min-h-screen lg:px-14 lg:py-12"
      style={{ ['--px' as string]: '0', ['--py' as string]: '0' }}
    >
      {/* Luz de palco atras de tudo. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 80% at 50% 118%, rgb(var(--accent) / 0.16), transparent 62%)',
        }}
      />
      {/* Malha fina de placar: a mesma grade das celulas do placar de verdade. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.5]"
        style={{
          backgroundImage:
            'linear-gradient(rgb(var(--rule) / 0.55) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--rule) / 0.55) 1px, transparent 1px)',
          backgroundSize: '72px 72px',
          maskImage: 'radial-gradient(90% 70% at 50% 40%, black, transparent 78%)',
          WebkitMaskImage: 'radial-gradient(90% 70% at 50% 40%, black, transparent 78%)',
        }}
      />

      <SalaoDeBaloes />

      {/*
        Veu entre os baloes e o texto.
        Sem ele um balao passando atras do titulo deixa a palavra ilegivel por
        alguns segundos -- e o titulo tem que ser legivel SEMPRE, nao na maior
        parte do tempo.
      */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[82%] lg:h-[66%]"
        style={{
          background:
            'linear-gradient(to top, rgb(var(--base-900)) 8%, rgb(var(--base-900) / 0.94) 30%, rgb(var(--base-900) / 0.72) 55%, rgb(var(--base-900) / 0.3) 80%, transparent 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-28"
        style={{
          background:
            'linear-gradient(to bottom, rgb(var(--base-900) / 0.9), transparent)',
        }}
      />

      <div className="relative z-10 hidden lg:block">
        <Wordmark />
      </div>

      <div className="relative z-10 mt-auto">
        <h1 className="font-display text-[clamp(2.6rem,6.2vw,4.6rem)] font-bold uppercase leading-[0.86] tracking-title">
          <span className="block text-base-100">Um balão</span>
          <span className="block text-base-100">por problema</span>
          <span className="block text-accent">resolvido</span>
        </h1>

        <PainelDaCompeticao contest={contest} clockSkewMs={clockSkewMs} />
      </div>

      <div className="relative z-10 mt-8 flex flex-wrap gap-x-6 gap-y-1 border-t border-base-800 pt-4 font-display text-[0.72rem] font-semibold uppercase tracking-caps text-base-600">
        <span>Formato ICPC</span>
        <span>Cinco horas</span>
        <span>20 min de penalidade por erro</span>
        <span>C · C++ · Java · Python · Kotlin</span>
      </div>
    </aside>
  );
}

/**
 * Faixa de estado da prova, ao vivo.
 *
 * Esta e a informacao que a pessoa abriu a pagina para saber, mesmo sem
 * perceber: falta quanto para comecar. O relogio segue o servidor -- a maquina
 * do laboratorio pode estar com a hora errada, e ninguem pode ver "faltam 10
 * minutos" quando faltam cinco.
 */
function PainelDaCompeticao({
  contest,
  clockSkewMs,
}: {
  contest: ContestDaSessao | null;
  clockSkewMs: number;
}) {
  const [agora, setAgora] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!contest) {
    return (
      <p className="mt-6 max-w-md text-sm leading-relaxed text-base-400">
        Nenhuma competição ativa no momento. Entre para preparar a próxima.
      </p>
    );
  }

  const servidor = agora + clockSkewMs;
  const inicio = new Date(contest.startsAt).getTime();
  const paraComecar = Math.floor((inicio - servidor) / 1000);
  const fase = contest.status.phase;

  const painel = (() => {
    switch (fase) {
      case 'BEFORE':
        return { rotulo: 'Começa em', valor: clock(paraComecar), cor: 'text-accent', vivo: true };
      case 'PAUSED':
        return { rotulo: 'Competição pausada', valor: 'EM ESPERA', cor: 'text-fail', vivo: false };
      case 'FROZEN':
        return {
          rotulo: 'Placar congelado · restam',
          valor: clock(contest.status.remainingSeconds - (servidor - agora) / 1000),
          cor: 'text-first',
          vivo: true,
        };
      case 'ENDED':
        return { rotulo: 'Competição encerrada', valor: 'FIM', cor: 'text-base-400', vivo: false };
      default:
        return {
          rotulo: 'Em prova · restam',
          valor: clock(contest.status.remainingSeconds),
          cor: 'text-ok',
          vivo: true,
        };
    }
  })();

  return (
    <div className="mt-7 inline-flex flex-wrap items-end gap-x-7 gap-y-3 border-l-2 border-base-700 pl-4">
      <div>
        <p className="flex items-center gap-2 font-display text-[0.72rem] font-semibold uppercase tracking-caps text-base-400">
          {painel.vivo && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ok" />}
          {painel.rotulo}
        </p>
        <p className={`tabular font-display text-[2.4rem] font-bold leading-none ${painel.cor}`}>
          {painel.valor}
        </p>
      </div>
      <div className="pb-1">
        <p className="font-display text-[0.72rem] font-semibold uppercase tracking-caps text-base-400">
          Competição
        </p>
        <p className="max-w-[18rem] truncate font-display text-lg font-semibold uppercase leading-tight tracking-title text-base-200">
          {contest.name}
        </p>
      </div>
    </div>
  );
}

/**
 * Os baloes subindo, em tres camadas de profundidade com velocidades
 * diferentes. O atraso e negativo para a tela ja abrir com a cena cheia.
 *
 * As posicoes sao fixas e escolhidas a mao: sorteio agrupa, deixa buracos e
 * ainda quebraria a hidratacao do Next.
 */
function SalaoDeBaloes() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {CAMADAS.map((camada) => (
        <div
          key={camada.profundidade}
          className="absolute inset-0"
          style={{
            // Quanto mais perto, mais o balao anda com o ponteiro.
            transform: `translate3d(calc(var(--px) * ${camada.paralaxe}px), calc(var(--py) * ${
              camada.paralaxe * 0.6
            }px), 0)`,
            transition: 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
            filter: camada.desfoque ? `blur(${camada.desfoque}px)` : undefined,
            opacity: camada.opacidade,
          }}
        >
          {camada.baloes.map((balao, indice) => {
            const duracao = camada.duracao + (indice % 3) * 2.4;
            return (
              <span
                key={`${camada.profundidade}-${balao.letra}`}
                className="animate-subir absolute bottom-[-16vh]"
                style={{
                  left: `${balao.x}%`,
                  transform: `scale(${camada.escala})`,
                  animationDuration: `${duracao}s`,
                  animationDelay: `-${(balao.avanco * duracao).toFixed(1)}s`,
                }}
              >
                <span
                  className="animate-derivar block"
                  style={{ animationDelay: `-${(balao.avanco * 6).toFixed(1)}s` }}
                >
                  <Balloon colorHex={balao.cor} letter={balao.letra} size="lg" />
                </span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * Cores iguais as que o placar usa nas celulas dos problemas.
 * `avanco` e a fracao da travessia ja percorrida quando a pagina abre.
 */
const CAMADAS = [
  {
    profundidade: 'fundo',
    escala: 0.5,
    opacidade: 0.28,
    desfoque: 1.6,
    paralaxe: 8,
    duracao: 30,
    baloes: [
      { letra: 'E', cor: '#c98bd0', x: 6, avanco: 0.12 },
      { letra: 'F', cor: '#e08a3c', x: 24, avanco: 0.58 },
      { letra: 'G', cor: '#7c6fd0', x: 41, avanco: 0.31 },
      { letra: 'H', cor: '#5aa9d6', x: 59, avanco: 0.74 },
      { letra: 'L', cor: '#b57a4a', x: 76, avanco: 0.44 },
      { letra: 'M', cor: '#6f9bd0', x: 91, avanco: 0.86 },
    ],
  },
  {
    profundidade: 'meio',
    escala: 0.85,
    opacidade: 0.6,
    desfoque: 0.5,
    paralaxe: 18,
    duracao: 22,
    baloes: [
      { letra: 'C', cor: '#4aa86c', x: 14, avanco: 0.66 },
      { letra: 'D', cor: '#e0b236', x: 35, avanco: 0.22 },
      { letra: 'J', cor: '#8fbf3f', x: 55, avanco: 0.9 },
      { letra: 'K', cor: '#3fb5a0', x: 71, avanco: 0.38 },
      { letra: 'N', cor: '#d07ba0', x: 87, avanco: 0.06 },
    ],
  },
  {
    profundidade: 'frente',
    escala: 1.3,
    opacidade: 0.92,
    desfoque: 0,
    paralaxe: 34,
    duracao: 17,
    baloes: [
      { letra: 'A', cor: '#d04e3e', x: 10, avanco: 0.42 },
      { letra: 'B', cor: '#2a9da8', x: 46, avanco: 0.78 },
      { letra: 'I', cor: '#d0526f', x: 82, avanco: 0.16 },
    ],
  },
];

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-base-400">
          Carregando...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
