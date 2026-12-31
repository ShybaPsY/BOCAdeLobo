#!/bin/sh
# Reporta as versoes reais das linguagens dentro do sandbox.
# O autojudge chama isto na subida e publica na tela de submissao, para o time
# saber exatamente contra qual compilador esta competindo.
set -e
echo "gcc: $(gcc -dumpfullversion 2>/dev/null || gcc --version | head -1)"
echo "g++: $(g++ -dumpfullversion 2>/dev/null || g++ --version | head -1)"
echo "java: $(java -version 2>&1 | head -1)"
echo "python3: $(python3 --version 2>&1)"
echo "kotlin: $(kotlinc -version 2>&1 | head -1 || echo indisponivel)"
