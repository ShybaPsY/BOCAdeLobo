/**
 * Divisao de uma linha de comando em argumentos, no estilo do shell.
 *
 * Os comandos de compilacao e execucao vem do banco (o administrador pode
 * edita-los), mas nao passam por um shell: sao entregues direto ao execvp
 * dentro do sandbox. Isso remove qualquer possibilidade de um nome de arquivo
 * virar injecao de comando, ao custo de precisar dividir os argumentos aqui.
 */
export function splitCommand(command: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasContent = false;

  for (let i = 0; i < command.length; i += 1) {
    const char = command[i]!;

    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === '\\' && quote === '"' && i + 1 < command.length) {
        i += 1;
        current += command[i];
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      hasContent = true;
      continue;
    }

    if (char === '\\' && i + 1 < command.length) {
      i += 1;
      current += command[i];
      hasContent = true;
      continue;
    }

    if (/\s/.test(char)) {
      if (current.length > 0 || hasContent) {
        args.push(current);
        current = '';
        hasContent = false;
      }
      continue;
    }

    current += char;
    hasContent = true;
  }

  if (quote) throw new Error(`Comando com aspas não fechadas: ${command}`);
  if (current.length > 0 || hasContent) args.push(current);

  return args;
}
