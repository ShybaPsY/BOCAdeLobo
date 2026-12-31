# Imagem de sandbox do BOCAdeLobo.
#
# Contem os compiladores/interpretadores das linguagens da Maratona de
# Programacao e o executor boxrun. Nenhuma submissao roda fora desta imagem.
#
# Decisao: uma unica imagem com todas as linguagens, em vez de uma imagem por
# linguagem. Fica maior (~1,5 GB), mas garante que todo mundo compete no mesmo
# ambiente e evita o cenario de "a imagem do Kotlin nao subiu" no dia da prova.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8

# Versao do Kotlin como argumento: trocar de versao nao exige editar o corpo.
ARG KOTLIN_VERSION=2.1.0

RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      gcc \
      g++ \
      openjdk-21-jdk-headless \
      python3 \
      python3-dev \
      ca-certificates \
      curl \
      unzip \
      procps \
      tzdata \
    && rm -rf /var/lib/apt/lists/*

# Kotlin: o compilador oficial da JetBrains. Se a rede da faculdade bloquear o
# download, a competicao ainda sobe -- basta desabilitar a linguagem Kotlin no
# painel do administrador.
RUN curl -fsSL -o /tmp/kotlin.zip \
      "https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip" \
    && unzip -q /tmp/kotlin.zip -d /opt \
    && rm /tmp/kotlin.zip \
    && ln -s /opt/kotlinc/bin/kotlinc /usr/local/bin/kotlinc \
    && ln -s /opt/kotlinc/bin/kotlin /usr/local/bin/kotlin

ENV KOTLIN_HOME=/opt/kotlinc
ENV JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
ENV PATH="${JAVA_HOME}/bin:${KOTLIN_HOME}/bin:${PATH}"

# O executor com limites.
COPY boxrun.c /tmp/boxrun.c
RUN gcc -O2 -Wall -Wextra -o /usr/local/bin/boxrun /tmp/boxrun.c \
    && rm /tmp/boxrun.c \
    && chmod 0755 /usr/local/bin/boxrun

# Usuario sem privilegio para executar as submissoes. UID fixo para o judge
# poder ajustar a permissao do diretorio de trabalho do lado de fora.
RUN groupadd -g 2000 boxgroup \
    && useradd -u 2000 -g 2000 -M -s /usr/sbin/nologin boxuser \
    && mkdir -p /box \
    && chown boxuser:boxgroup /box

# Aquece o cache de classes da JVM: sem isso a primeira submissao Java da
# prova paga alguns segundos a mais do que as seguintes, e um time seria
# reprovado por tempo por causa de uma diferenca que nao e dele.
RUN printf 'public class Aquecer { public static void main(String[] a){ System.out.print(""); } }\n' > /tmp/Aquecer.java \
    && javac -d /tmp /tmp/Aquecer.java \
    && java -cp /tmp Aquecer \
    && rm -f /tmp/Aquecer.java /tmp/Aquecer.class

WORKDIR /box
USER boxuser

# A imagem nunca roda sozinha: o autojudge sempre passa um comando explicito.
CMD ["sleep", "infinity"]
