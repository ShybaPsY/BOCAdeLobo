import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANGUAGES,
  detectJavaMainClass,
  detectKotlinMainClass,
  expandCommand,
} from '../languages.js';

describe('linguagens padrao', () => {
  it('traz o conjunto oficial da Maratona', () => {
    expect(DEFAULT_LANGUAGES.map((l) => l.code).sort()).toEqual(
      ['c', 'cpp', 'java', 'kotlin', 'python3'].sort(),
    );
  });

  it('todas tem comando de execucao e codigo unico', () => {
    const codes = new Set<string>();
    for (const language of DEFAULT_LANGUAGES) {
      expect(language.runCommand.length).toBeGreaterThan(0);
      expect(codes.has(language.code)).toBe(false);
      codes.add(language.code);
    }
  });

  it('linguagens de JVM nao aplicam RLIMIT_AS', () => {
    for (const code of ['java', 'kotlin']) {
      const language = DEFAULT_LANGUAGES.find((l) => l.code === code)!;
      expect(language.applyAddressSpaceLimit).toBe(false);
    }
  });
});

describe('deteccao da classe principal em Java', () => {
  it('encontra a classe publica', () => {
    expect(detectJavaMainClass('public class Solucao { public static void main(String[] a){} }')).toBe(
      'Solucao',
    );
  });

  it('encontra classe publica final', () => {
    expect(detectJavaMainClass('public final class Foo {}')).toBe('Foo');
  });

  it('usa Main quando nao ha classe publica', () => {
    expect(detectJavaMainClass('class Helper {}')).toBe('Main');
  });

  it('encontra a classe com main quando nenhuma e publica', () => {
    const source = 'class Aux {}\nclass Programa { public static void main(String[] args) {} }';
    expect(detectJavaMainClass(source)).toBe('Programa');
  });

  it('ignora ocorrencias em comentarios', () => {
    const source = '// public class Falsa\npublic class Verdadeira {}';
    expect(detectJavaMainClass(source)).toBe('Verdadeira');
  });

  it('ignora ocorrencias em comentario de bloco', () => {
    const source = '/* public class Falsa */ public class Verdadeira {}';
    expect(detectJavaMainClass(source)).toBe('Verdadeira');
  });

  it('lida com import antes da classe', () => {
    const source = 'import java.util.*;\n\npublic class Main {\n  public static void main(String[] a){}\n}';
    expect(detectJavaMainClass(source)).toBe('Main');
  });
});

describe('deteccao da classe principal em Kotlin', () => {
  it('main de topo vira MainKt', () => {
    expect(detectKotlinMainClass('fun main() { println(1) }')).toBe('MainKt');
  });

  it('object Main vira Main', () => {
    expect(detectKotlinMainClass('object Main { @JvmStatic fun main(args: Array<String>) {} }')).toBe(
      'Main',
    );
  });
});

describe('expansao de comandos', () => {
  it('substitui todos os placeholders', () => {
    const command = expandCommand('java -Xmx{memory_mb}m -cp {dir} {main}', {
      src: '/box/Main.java',
      exe: '/box/program',
      dir: '/box',
      main: 'Main',
      memoryMb: 256,
    });
    expect(command).toBe('java -Xmx256m -cp /box Main');
  });

  it('substitui ocorrencias repetidas', () => {
    expect(
      expandCommand('{dir} {dir}', {
        src: 's',
        exe: 'e',
        dir: '/box',
        main: 'm',
        memoryMb: 1,
      }),
    ).toBe('/box /box');
  });
});
