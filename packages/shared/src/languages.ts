/**
 * Linguagens da Maratona de Programacao / ICPC.
 *
 * Estas sao apenas as definicoes PADRAO, usadas para popular o banco na
 * primeira execucao. Depois disso a tabela `Language` e a fonte da verdade e
 * pode ser editada pelo administrador (adicionar linguagem, mudar flag de
 * compilacao, desativar, etc.) sem alterar codigo.
 *
 * Placeholders aceitos nos comandos:
 *   {src}        caminho do arquivo-fonte dentro da sandbox
 *   {exe}        caminho do binario a ser gerado
 *   {dir}        diretorio de trabalho da sandbox
 *   {main}       nome da classe/modulo principal detectado
 *   {memory_mb}  limite de memoria do problema, em MiB
 */

export interface LanguageDefinition {
  code: string;
  name: string;
  /** Extensao aceita no upload (sem ponto). A primeira e a canonica. */
  extensions: string[];
  /** Como o arquivo e gravado dentro da sandbox. */
  sourceFileName: string;
  compileCommand: string | null;
  runCommand: string;
  /** Tempo maximo de compilacao, em segundos. Kotlin precisa de bastante. */
  compileTimeLimitSeconds: number;
  /** Multiplicador aplicado ao limite de tempo do problema. */
  timeLimitMultiplier: number;
  /** MiB adicionais concedidos ao container (JVM/interpretador tem overhead). */
  memoryOverheadMb: number;
  /**
   * Aplicar RLIMIT_AS (limite de espaco de enderecamento)?
   * A JVM reserva memoria virtual muito acima do heap real, entao para
   * Java/Kotlin o limite fica a cargo do cgroup do container + -Xmx.
   */
  applyAddressSpaceLimit: boolean;
  /** Detecta a classe principal a partir do fonte (Java/Kotlin). */
  mainClassDetection: 'JAVA' | 'KOTLIN' | 'NONE';
  versionCommand: string;
  enabled: boolean;
  order: number;
}

export const DEFAULT_LANGUAGES: LanguageDefinition[] = [
  {
    code: 'c',
    name: 'C',
    extensions: ['c'],
    sourceFileName: 'main.c',
    compileCommand: 'gcc -x c -O2 -std=gnu17 -static -pipe -o {exe} {src} -lm',
    runCommand: '{exe}',
    compileTimeLimitSeconds: 30,
    timeLimitMultiplier: 1,
    memoryOverheadMb: 16,
    applyAddressSpaceLimit: true,
    mainClassDetection: 'NONE',
    versionCommand: 'gcc --version',
    enabled: true,
    order: 1,
  },
  {
    code: 'cpp',
    name: 'C++',
    extensions: ['cpp', 'cc', 'cxx', 'c++'],
    sourceFileName: 'main.cpp',
    compileCommand: 'g++ -x c++ -O2 -std=gnu++20 -static -pipe -o {exe} {src}',
    runCommand: '{exe}',
    compileTimeLimitSeconds: 40,
    timeLimitMultiplier: 1,
    memoryOverheadMb: 16,
    applyAddressSpaceLimit: true,
    mainClassDetection: 'NONE',
    versionCommand: 'g++ --version',
    enabled: true,
    order: 2,
  },
  {
    code: 'java',
    name: 'Java',
    extensions: ['java'],
    sourceFileName: '{main}.java',
    compileCommand: 'javac -encoding UTF-8 -J-Xms64m -J-Xmx1024m -d {dir} {src}',
    runCommand:
      'java -XX:+UseSerialGC -XX:-UsePerfData -Xss64m -Xms{memory_mb}m -Xmx{memory_mb}m -cp {dir} {main}',
    compileTimeLimitSeconds: 60,
    timeLimitMultiplier: 1,
    memoryOverheadMb: 256,
    applyAddressSpaceLimit: false,
    mainClassDetection: 'JAVA',
    versionCommand: 'java -version',
    enabled: true,
    order: 3,
  },
  {
    code: 'python3',
    name: 'Python 3',
    extensions: ['py', 'py3'],
    sourceFileName: 'main.py',
    // py_compile transforma erro de sintaxe em erro de compilacao (como no ICPC),
    // em vez de virar "runtime error" no meio da prova.
    compileCommand: 'python3 -W ignore -m py_compile {src}',
    runCommand: 'python3 {src}',
    compileTimeLimitSeconds: 30,
    timeLimitMultiplier: 1,
    memoryOverheadMb: 64,
    applyAddressSpaceLimit: true,
    mainClassDetection: 'NONE',
    versionCommand: 'python3 --version',
    enabled: true,
    order: 4,
  },
  {
    code: 'kotlin',
    name: 'Kotlin',
    extensions: ['kt'],
    sourceFileName: '{main}.kt',
    compileCommand: 'kotlinc -nowarn -include-runtime -d {dir}/program.jar {src}',
    runCommand: 'java -XX:+UseSerialGC -XX:-UsePerfData -Xss64m -Xmx{memory_mb}m -jar {dir}/program.jar',
    compileTimeLimitSeconds: 180,
    timeLimitMultiplier: 1,
    memoryOverheadMb: 320,
    applyAddressSpaceLimit: false,
    mainClassDetection: 'KOTLIN',
    versionCommand: 'kotlinc -version',
    enabled: true,
    order: 5,
  },
];

/**
 * Descobre a classe publica de um fonte Java. O compilador exige que o arquivo
 * tenha o mesmo nome da classe publica, entao precisamos disso antes de gravar
 * o arquivo na sandbox. Se nao houver classe publica, qualquer nome serve e
 * usamos "Main".
 */
export function detectJavaMainClass(source: string): string {
  const withoutComments = stripComments(source);
  const publicClass = /\bpublic\s+(?:final\s+|abstract\s+|strictfp\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(
    withoutComments,
  );
  if (publicClass?.[1]) return publicClass[1];

  // Sem classe publica: a classe dona do main e a ultima declarada antes dele.
  const mainIndex = withoutComments.search(/public\s+static\s+void\s+main\s*\(/);
  if (mainIndex >= 0) {
    const declaration = /\b(?:class|record|enum|interface)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
    let owner: string | null = null;
    let match: RegExpExecArray | null;
    while ((match = declaration.exec(withoutComments)) !== null) {
      if (match.index >= mainIndex) break;
      owner = match[1] ?? owner;
    }
    if (owner) return owner;
  }
  return 'Main';
}

/**
 * Nome da classe gerada por um fonte Kotlin. Um `fun main` no topo do arquivo
 * `Main.kt` vira a classe `MainKt`; um `object Main` com @JvmStatic vira `Main`.
 * Como sempre gravamos o fonte como Main.kt, o resultado e um dos dois -- o
 * judge confirma olhando os .class realmente gerados.
 */
export function detectKotlinMainClass(source: string): string {
  const withoutComments = stripComments(source);
  if (/\bobject\s+Main\b/.test(withoutComments)) return 'Main';
  return 'MainKt';
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

export function resolveMainClass(
  detection: LanguageDefinition['mainClassDetection'],
  source: string,
): string {
  switch (detection) {
    case 'JAVA':
      return detectJavaMainClass(source);
    case 'KOTLIN':
      return detectKotlinMainClass(source);
    default:
      return 'main';
  }
}

/** Substitui os placeholders de um comando de compilacao/execucao. */
export function expandCommand(
  template: string,
  vars: { src: string; exe: string; dir: string; main: string; memoryMb: number },
): string {
  return template
    .replaceAll('{src}', vars.src)
    .replaceAll('{exe}', vars.exe)
    .replaceAll('{dir}', vars.dir)
    .replaceAll('{main}', vars.main)
    .replaceAll('{memory_mb}', String(vars.memoryMb));
}
