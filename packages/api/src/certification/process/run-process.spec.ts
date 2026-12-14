import * as os from 'os';
import * as path from 'path';
import childProcess from 'child_process';
import { runProcess } from './run-process';

const runNode = (
  script: string,
  options: {
    timeoutMs?: number;
    stderrTailChars?: number;
    stderrHeadChars?: number;
    signal?: AbortSignal;
  } = {},
) =>
  runProcess(process.execPath, ['-e', script], {
    cwd: os.tmpdir(),
    timeoutMs: options.timeoutMs ?? 10000,
    stderrTailChars: options.stderrTailChars,
    stderrHeadChars: options.stderrHeadChars,
    signal: options.signal,
  });

describe('runProcess', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('resolves exited with code 0 on success', async () => {
    await expect(runNode('')).resolves.toMatchObject({ kind: 'exited', code: 0 });
  });

  it('resolves exited with the non-zero code and stderr tail', async () => {
    const result = await runNode('process.stderr.write("boom"); process.exit(3)');

    expect(result).toMatchObject({ kind: 'exited', code: 3 });
    expect(result.kind === 'exited' && result.stderrTail).toContain('boom');
  });

  it('keeps only the stderr tail', async () => {
    const result = await runNode('process.stderr.write("a".repeat(10000) + "END")', {
      stderrTailChars: 100,
    });

    expect(result.kind).toBe('exited');
    const tail = result.kind === 'exited' ? result.stderrTail : '';
    expect(tail.length).toBeLessThanOrEqual(100);
    expect(tail.endsWith('END')).toBe(true);
  });

  it('keeps the stderr head too when asked, marking the gap', async () => {
    const result = await runProcess(
      process.execPath,
      ['-e', 'for (const part of ["START", "a".repeat(10000), "END"]) process.stderr.write(part)'],
      { cwd: os.tmpdir(), timeoutMs: 10000, stderrHeadChars: 50, stderrTailChars: 50 },
    );

    const stderr = result.kind === 'exited' ? result.stderrTail : '';
    expect(stderr.startsWith('START')).toBe(true);
    expect(stderr.endsWith('END')).toBe(true);
    expect(stderr).toContain('…');
    expect(stderr.length).toBeLessThanOrEqual(110);
  });

  it('keeps short stderr whole when a head is kept', async () => {
    const result = await runNode('process.stderr.write("short")', {
      stderrHeadChars: 50,
      stderrTailChars: 50,
    });

    expect(result.kind === 'exited' && result.stderrTail).toBe('short');
  });

  it('kills the process and resolves error when the signal aborts', async () => {
    const controller = new AbortController();
    const run = runNode('setTimeout(() => {}, 60000)', { signal: controller.signal });
    controller.abort();

    const result = await run;
    expect(result.kind).toBe('error');
    expect(result.kind === 'error' && result.error.name).toBe('AbortError');
  });

  it('does not stall on large stdout', async () => {
    const result = await runNode('process.stdout.write("x".repeat(5000000))');

    expect(result).toMatchObject({ kind: 'exited', code: 0 });
  });

  it('kills the process and resolves timeout', async () => {
    const result = await runNode('setInterval(() => {}, 1000)', { timeoutMs: 200 });

    expect(result.kind).toBe('timeout');
  });

  it('resolves timeout when a descendant keeps stderr open after the kill', async () => {
    const holdStderrInGrandchild =
      'require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], ' +
      '{ stdio: ["ignore", "ignore", "inherit"] }); setInterval(() => {}, 1000)';
    const startedAt = Date.now();

    const result = await runProcess(process.execPath, ['-e', holdStderrInGrandchild], {
      cwd: os.tmpdir(),
      timeoutMs: 500,
      killGraceMs: 200,
    });

    expect(result.kind).toBe('timeout');
    expect(Date.now() - startedAt).toBeLessThan(2500);
  });

  it('resolves error when the command cannot be spawned', async () => {
    const result = await runProcess(path.join(os.tmpdir(), 'no-such-binary-ac706'), [], {
      cwd: os.tmpdir(),
      timeoutMs: 10000,
    });

    expect(result.kind).toBe('error');
    expect(result.kind === 'error' && result.error.message).toContain('ENOENT');
  });

  it('gives the child only the env it is passed', async () => {
    const result = await runProcess(
      process.execPath,
      [
        '-e',
        'process.exit(process.env.ONLY_VAR === "yes" && process.env.JEST_WORKER_ID === undefined ? 0 : 1)',
      ],
      { cwd: os.tmpdir(), timeoutMs: 10000, env: { ONLY_VAR: 'yes' } },
    );

    expect(result).toMatchObject({ kind: 'exited', code: 0 });
  });

  it('spawns without a shell and hides the window', async () => {
    const spawn = jest.spyOn(childProcess, 'spawn');
    const cwd = os.tmpdir();

    await runProcess(process.execPath, ['-e', ''], { cwd, timeoutMs: 10000 });

    expect(spawn.mock.calls[0][2]).toMatchObject({ shell: false, windowsHide: true, cwd });
  });
});
