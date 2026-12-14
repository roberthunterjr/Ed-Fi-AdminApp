import { spawn } from 'child_process';

export type ProcessResult =
  | { kind: 'exited'; code: number | null; stderrTail: string }
  | { kind: 'timeout'; stderrTail: string }
  | { kind: 'error'; error: Error };

export interface RunProcessOptions {
  cwd: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  stderrTailChars?: number;
  stderrHeadChars?: number;
  killGraceMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_STDERR_TAIL_CHARS = 4096;
const DEFAULT_KILL_GRACE_MS = 5000;

const createStderrCollector = (headChars: number, tailChars: number) => {
  let head = '';
  let tail = '';
  let dropped = false;
  return {
    add(chunk: string) {
      const room = headChars - head.length;
      head += chunk.slice(0, room);
      const rest = tail + chunk.slice(room);
      dropped ||= rest.length > tailChars;
      tail = rest.slice(-tailChars);
    },
    text: () => (dropped && head ? `${head}\n…\n${tail}` : head + tail),
  };
};

export function runProcess(
  command: string,
  args: string[],
  {
    cwd,
    timeoutMs,
    env,
    stderrTailChars = DEFAULT_STDERR_TAIL_CHARS,
    stderrHeadChars = 0,
    killGraceMs = DEFAULT_KILL_GRACE_MS,
    signal,
  }: RunProcessOptions,
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const stderr = createStderrCollector(stderrHeadChars, stderrTailChars);
    let timedOut = false;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      // stdout is ignored, not piped: an unread pipe fills up and stalls the child.
      stdio: ['ignore', 'ignore', 'pipe'],
      signal,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      // A descendant that inherited stderr can keep 'close' from ever firing.
      graceTimer = setTimeout(() => {
        child.stderr?.destroy();
        settle({ kind: 'timeout', stderrTail: stderr.text() });
      }, killGraceMs);
    }, timeoutMs);

    const settle = (result: ProcessResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      resolve(result);
    };

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => stderr.add(chunk));

    child.on('error', (error) => settle({ kind: 'error', error }));
    child.on('close', (code) =>
      settle(
        timedOut
          ? { kind: 'timeout', stderrTail: stderr.text() }
          : { kind: 'exited', code, stderrTail: stderr.text() },
      ),
    );
  });
}
