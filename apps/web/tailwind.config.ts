import type { Config } from 'tailwindcss';

/**
 * Direcao visual: placar de estadio / boletim impresso de competicao.
 *
 * Duas decisoes sustentam o resto:
 *
 * 1. Os neutros sao QUENTES (carvao e papel-osso), nao o cinza-azulado de
 *    painel administrativo. Isso sozinho ja tira o ar de template.
 * 2. Cor com saturacao pertence aos DADOS, nao a decoracao. Verde e acerto,
 *    ouro e primeiro a resolver, vermelho e erro, ambar e pendente. Botao
 *    primario e tinta solida, nao uma pilula colorida -- assim a unica coisa
 *    berrante na tela e a informacao que decide a competicao.
 */
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: {
          950: 'rgb(var(--base-950) / <alpha-value>)',
          900: 'rgb(var(--base-900) / <alpha-value>)',
          850: 'rgb(var(--base-850) / <alpha-value>)',
          800: 'rgb(var(--base-800) / <alpha-value>)',
          700: 'rgb(var(--base-700) / <alpha-value>)',
          600: 'rgb(var(--base-600) / <alpha-value>)',
          400: 'rgb(var(--base-400) / <alpha-value>)',
          200: 'rgb(var(--base-200) / <alpha-value>)',
          100: 'rgb(var(--base-100) / <alpha-value>)',
        },
        accent: 'rgb(var(--accent) / <alpha-value>)',
        ok: 'rgb(var(--ok) / <alpha-value>)',
        fail: 'rgb(var(--fail) / <alpha-value>)',
        wait: 'rgb(var(--wait) / <alpha-value>)',
        first: 'rgb(var(--first) / <alpha-value>)',
      },
      fontFamily: {
        // Todas embarcadas no pacote: o servidor da competicao pode estar
        // sem internet, entao nada de fonte vinda de CDN.
        sans: ['Barlow', 'system-ui', 'sans-serif'],
        // Condensada para placar, cronometro e titulos: cabe mais time na
        // tela e tem a energia de tabela de campeonato.
        display: ['"Barlow Condensed"', 'Barlow', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        // Quase reto. Card arredondado com sombra e a assinatura do template
        // generico; aqui a estrutura vem de reguas e blocos.
        DEFAULT: '2px',
        sm: '1px',
        md: '2px',
        lg: '3px',
        xl: '3px',
        '2xl': '4px',
      },
      letterSpacing: {
        title: '-0.015em',
        caps: '0.09em',
      },
      boxShadow: {
        // Elevacao por regua, nao por borrao.
        panel: '0 1px 0 0 rgb(var(--rule) / 1)',
        lift: '0 2px 0 0 rgb(var(--rule) / 1)',
      },
      keyframes: {
        'pulse-ok': {
          '0%': { boxShadow: '0 0 0 0 rgb(var(--ok) / 0.55)' },
          '70%': { boxShadow: '0 0 0 12px rgb(var(--ok) / 0)' },
          '100%': { boxShadow: '0 0 0 0 rgb(var(--ok) / 0)' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        // Sino balancando: chama o olho de quem passou o dia sem olhar a tela.
        swing: {
          '0%,60%,100%': { transform: 'rotate(0deg)' },
          '10%,30%,50%': { transform: 'rotate(11deg)' },
          '20%,40%': { transform: 'rotate(-11deg)' },
        },
        // Balao atravessando a sala, de baixo para cima.
        subir: {
          from: { transform: 'translateY(0)' },
          to: { transform: 'translateY(-128vh)' },
        },
        // Deriva lateral independente da subida: sem ela os baloes sobem em
        // linha reta e a cena parece um elevador, nao um salao.
        derivar: {
          '0%,100%': { transform: 'translateX(-10px) rotate(-5deg)' },
          '50%': { transform: 'translateX(10px) rotate(5deg)' },
        },
        // Negativa curta do formulario quando a senha nao confere.
        negar: {
          '0%,100%': { transform: 'translateX(0)' },
          '20%,60%': { transform: 'translateX(-6px)' },
          '40%,80%': { transform: 'translateX(6px)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0) rotate(-3deg)' },
          '50%': { transform: 'translateY(-5px) rotate(3deg)' },
        },
        // Piscada curta de quem acabou de mudar de posicao no placar.
        flash: {
          '0%': { backgroundColor: 'rgb(var(--first) / 0.22)' },
          '100%': { backgroundColor: 'transparent' },
        },
        ticker: {
          from: { transform: 'translateX(0)' },
          to: { transform: 'translateX(-50%)' },
        },
      },
      animation: {
        'pulse-ok': 'pulse-ok 1.4s ease-out 2',
        'slide-up': 'slide-up 0.22s ease-out',
        float: 'float 3.2s ease-in-out infinite',
        flash: 'flash 1.6s ease-out',
        ticker: 'ticker 40s linear infinite',
        swing: 'swing 2.4s ease-in-out infinite',
        subir: 'subir linear infinite',
        derivar: 'derivar 6s ease-in-out infinite',
        negar: 'negar 0.4s ease-in-out',
      },
    },
  },
  plugins: [],
} satisfies Config;
