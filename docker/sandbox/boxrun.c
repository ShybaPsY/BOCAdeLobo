/*
 * boxrun -- executor com limites para o autojudge do BOCAdeLobo.
 *
 * Roda um comando com limite de tempo de CPU, tempo de parede, memoria e
 * tamanho de saida, e escreve num arquivo de metadados o que aconteceu:
 * tempo gasto, pico de memoria, codigo de saida e sinal.
 *
 * Este programa roda DENTRO do container do sandbox. O isolamento forte
 * (sem rede, sem privilegio, sistema de arquivos somente leitura, limite de
 * processos) vem do proprio container; o boxrun cuida da medicao precisa e
 * dos limites por processo, que o container nao consegue expressar por
 * execucao individual.
 *
 * Uso:
 *   boxrun -t <ms parede> -c <ms cpu> -m <KB memoria> -f <KB saida>
 *          -p <max processos> [-i entrada] [-o saida] [-e erro]
 *          -M <arquivo de metadados> -- comando args...
 *
 * Saida do arquivo de metadados (uma chave por linha):
 *   status=OK|RE|SG|TO|OL|XX
 *   exitcode=<int>   signal=<int>
 *   wall_ms=<int>    cpu_ms=<int>   max_rss_kb=<int>
 *
 * Compilar: gcc -O2 -Wall -Wextra -o boxrun boxrun.c
 */

#define _GNU_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t timed_out = 0;
static volatile pid_t child_pid = 0;

static void on_alarm(int signum) {
  (void)signum;
  timed_out = 1;
  if (child_pid > 0) {
    /* Mata o grupo inteiro: um programa que criou filhos nao pode sobreviver
     * ao seu proprio limite de tempo segurando a CPU do julgamento. */
    kill(-child_pid, SIGKILL);
    kill(child_pid, SIGKILL);
  }
}

static long long monotonic_ms(void) {
  struct timespec ts;
  if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0;
  return (long long)ts.tv_sec * 1000LL + ts.tv_nsec / 1000000LL;
}

static void die(const char *meta_path, const char *message) {
  if (meta_path != NULL) {
    FILE *meta = fopen(meta_path, "w");
    if (meta != NULL) {
      fprintf(meta, "status=XX\nmessage=%s\n", message);
      fclose(meta);
    }
  }
  fprintf(stderr, "boxrun: %s: %s\n", message, strerror(errno));
  exit(2);
}

static void apply_limit(int resource, rlim_t soft, rlim_t hard) {
  struct rlimit limit;
  limit.rlim_cur = soft;
  limit.rlim_max = hard;
  if (setrlimit(resource, &limit) != 0) {
    fprintf(stderr, "boxrun: setrlimit(%d) falhou: %s\n", resource, strerror(errno));
    _exit(3);
  }
}

static int redirect(const char *path, int flags, int target_fd, mode_t mode) {
  if (path == NULL) return 0;
  int fd = open(path, flags, mode);
  if (fd < 0) return -1;
  if (dup2(fd, target_fd) < 0) {
    close(fd);
    return -1;
  }
  if (fd != target_fd) close(fd);
  return 0;
}

int main(int argc, char **argv) {
  long long wall_ms_limit = 10000;
  long long cpu_ms_limit = 10000;
  long long memory_kb_limit = 0;  /* 0 = sem RLIMIT_AS (caso da JVM) */
  long long output_kb_limit = 65536;
  long long process_limit = 64;

  const char *stdin_path = NULL;
  const char *stdout_path = NULL;
  const char *stderr_path = NULL;
  const char *meta_path = NULL;

  int option;
  while ((option = getopt(argc, argv, "t:c:m:f:p:i:o:e:M:")) != -1) {
    switch (option) {
      case 't': wall_ms_limit = atoll(optarg); break;
      case 'c': cpu_ms_limit = atoll(optarg); break;
      case 'm': memory_kb_limit = atoll(optarg); break;
      case 'f': output_kb_limit = atoll(optarg); break;
      case 'p': process_limit = atoll(optarg); break;
      case 'i': stdin_path = optarg; break;
      case 'o': stdout_path = optarg; break;
      case 'e': stderr_path = optarg; break;
      case 'M': meta_path = optarg; break;
      default:
        fprintf(stderr, "boxrun: opcao desconhecida\n");
        return 2;
    }
  }

  if (optind >= argc) {
    fprintf(stderr, "boxrun: nenhum comando informado\n");
    return 2;
  }
  if (wall_ms_limit <= 0 || cpu_ms_limit <= 0) {
    fprintf(stderr, "boxrun: limites de tempo precisam ser positivos\n");
    return 2;
  }

  struct sigaction action;
  memset(&action, 0, sizeof(action));
  action.sa_handler = on_alarm;
  sigemptyset(&action.sa_mask);
  /* Sem SA_RESTART de proposito: o alarme precisa interromper o wait4. */
  action.sa_flags = 0;
  if (sigaction(SIGALRM, &action, NULL) != 0) die(meta_path, "sigaction");

  long long started_at = monotonic_ms();

  pid_t pid = fork();
  if (pid < 0) die(meta_path, "fork");

  if (pid == 0) {
    /* ---------- filho ---------- */
    if (setpgid(0, 0) != 0) _exit(3);

    if (redirect(stdin_path, O_RDONLY, STDIN_FILENO, 0) != 0) _exit(4);
    if (redirect(stdout_path, O_WRONLY | O_CREAT | O_TRUNC, STDOUT_FILENO, 0644) != 0) _exit(4);
    if (redirect(stderr_path, O_WRONLY | O_CREAT | O_TRUNC, STDERR_FILENO, 0644) != 0) _exit(4);

    /* O limite de CPU do kernel e em segundos inteiros; arredondamos para
     * cima e deixamos a decisao fina de TLE para a medicao em milissegundos.
     * Ele existe como rede de seguranca caso o alarme do pai falhe. */
    rlim_t cpu_seconds = (rlim_t)((cpu_ms_limit + 999) / 1000);
    apply_limit(RLIMIT_CPU, cpu_seconds, cpu_seconds + 1);

    if (memory_kb_limit > 0) {
      rlim_t bytes = (rlim_t)memory_kb_limit * 1024;
      apply_limit(RLIMIT_AS, bytes, bytes);
      apply_limit(RLIMIT_DATA, bytes, bytes);
    }

    if (output_kb_limit > 0) {
      rlim_t bytes = (rlim_t)output_kb_limit * 1024;
      apply_limit(RLIMIT_FSIZE, bytes, bytes);
    }

    if (process_limit > 0) {
      apply_limit(RLIMIT_NPROC, (rlim_t)process_limit, (rlim_t)process_limit);
    }

    /* Sem despejo de nucleo: um segfault nao pode encher o disco do judge. */
    /* 1 e nao 0: quando o host manda o core para um programa (o caso do
     * systemd-coredump), o kernel ignora o 0 e chama o programa a cada tempo
     * excedido. Com 1 ele desiste antes. */
    apply_limit(RLIMIT_CORE, 1, 1);

    execvp(argv[optind], &argv[optind]);
    /* Se chegou aqui, o exec falhou (binario inexistente, por exemplo). */
    _exit(127);
  }

  /* ---------- pai ---------- */
  child_pid = pid;
  /* Garante o grupo tambem do lado do pai, contra corrida com o filho. */
  setpgid(pid, pid);

  struct itimerval timer;
  memset(&timer, 0, sizeof(timer));
  timer.it_value.tv_sec = (time_t)(wall_ms_limit / 1000);
  timer.it_value.tv_usec = (suseconds_t)((wall_ms_limit % 1000) * 1000);
  if (setitimer(ITIMER_REAL, &timer, NULL) != 0) die(meta_path, "setitimer");

  int status = 0;
  struct rusage usage;
  memset(&usage, 0, sizeof(usage));

  pid_t waited;
  do {
    waited = wait4(pid, &status, 0, &usage);
  } while (waited < 0 && errno == EINTR && !timed_out);

  if (waited < 0 && timed_out) {
    /* O alarme ja mandou SIGKILL; agora o wait retorna de verdade. */
    while ((waited = wait4(pid, &status, 0, &usage)) < 0 && errno == EINTR) {
      /* repete ate colher o filho */
    }
  }

  long long wall_ms = monotonic_ms() - started_at;
  if (wall_ms < 0) wall_ms = 0;

  /* Varre o grupo de processos.
   *
   * O processo direto pode ter terminado deixando netos vivos (um fork bomb
   * faz exatamente isso). RLIMIT_NPROC nao resolve: ele conta processos por
   * UID, entao os orfaos continuam girando e consomem a capacidade do judge
   * para as submissoes seguintes. O container tambem tem --pids-limit, mas a
   * limpeza aqui garante que o proximo caso de teste comece com a casa vazia
   * mesmo quando varios testes compartilham o mesmo container. */
  kill(-pid, SIGKILL);
  while (waitpid(-pid, NULL, WNOHANG) > 0) {
    /* colhe os que ja morreram */
  }

  if (waited < 0) die(meta_path, "wait4");

  long long cpu_ms = (long long)usage.ru_utime.tv_sec * 1000LL +
                     usage.ru_utime.tv_usec / 1000LL +
                     (long long)usage.ru_stime.tv_sec * 1000LL +
                     usage.ru_stime.tv_usec / 1000LL;
  long long max_rss_kb = (long long)usage.ru_maxrss;

  const char *result = "OK";
  int exit_code = -1;
  int signal_number = 0;

  if (WIFEXITED(status)) {
    exit_code = WEXITSTATUS(status);
    result = (exit_code == 0) ? "OK" : "RE";
  } else if (WIFSIGNALED(status)) {
    signal_number = WTERMSIG(status);
    if (signal_number == SIGXFSZ) {
      result = "OL"; /* estourou o limite de saida */
    } else if (signal_number == SIGXCPU) {
      /* O kernel so envia SIGXCPU quando o RLIMIT_CPU foi atingido. Isso e
       * estouro de tempo por definicao, nunca erro de execucao.
       *
       * A comparacao em milissegundos abaixo NAO basta para este caso: o
       * RLIMIT_CPU trabalha em segundos inteiros, entao com um limite de
       * 1000 ms (ou 2000, 3000 -- os valores usuais da Maratona) o sinal
       * chega com o tempo medido exatamente igual ao limite, e "maior que o
       * limite" da falso. O mesmo programa era classificado ora como tempo
       * excedido, ora como erro de execucao, dependendo do arredondamento. */
      result = "TO";
    } else if (signal_number == SIGKILL) {
      /* SIGKILL sem alarme do pai costuma ser o cgroup matando por memoria;
       * quem decide e o judge, comparando o pico de RSS com o limite. */
      result = timed_out ? "TO" : "SG";
    } else {
      result = "SG";
    }
  }

  /* O tempo tambem decide: um programa pode terminar sozinho logo depois de
   * ultrapassar o limite, e isso continua sendo estouro de tempo. */
  if (timed_out || wall_ms > wall_ms_limit || cpu_ms > cpu_ms_limit) {
    result = "TO";
  }

  if (meta_path != NULL) {
    FILE *meta = fopen(meta_path, "w");
    if (meta == NULL) die(NULL, "abrir arquivo de metadados");
    fprintf(meta, "status=%s\n", result);
    fprintf(meta, "exitcode=%d\n", exit_code);
    fprintf(meta, "signal=%d\n", signal_number);
    fprintf(meta, "wall_ms=%lld\n", wall_ms);
    fprintf(meta, "cpu_ms=%lld\n", cpu_ms);
    fprintf(meta, "max_rss_kb=%lld\n", max_rss_kb);
    fprintf(meta, "timed_out=%d\n", timed_out ? 1 : 0);
    fclose(meta);
  }

  return 0;
}
