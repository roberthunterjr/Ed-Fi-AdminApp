import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import AdmZip from 'adm-zip';
import { createHash } from 'crypto';
import { ArtifactRuntimeState, ArtifactService } from './artifact.service';
import { resolveNpmCommand } from './npm-command';
import { ProcessResult, runProcess } from '../process/run-process';

jest.mock('./npm-command');
const mockResolveNpmCommand = jest.mocked(resolveNpmCommand);
jest.mock('../process/run-process');
const mockRunProcess = jest.mocked(runProcess);
jest.mock('os', () => {
  const actual = jest.requireActual('os');
  return { ...actual, tmpdir: jest.fn(actual.tmpdir) };
});

jest.mock('config', () => ({
  __esModule: true,
  get CERT_BRUNO_SRC_REF() {
    return process.env.CERT_BRUNO_SRC_REF;
  },
  get CERT_BRUNO_SRC_CHECKSUM() {
    return process.env.CERT_BRUNO_SRC_CHECKSUM;
  },
  get CERT_BRUNO_ON_DOWNLOAD_ERROR() {
    return process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR;
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeZipBuffer(): Buffer {
  // Real checksum of an empty-ish buffer - we only test the hash comparison
  // logic, not actual ZIP extraction, so any non-empty buffer works here.
  return Buffer.from('fake-zip-content');
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

// Mirrors the private surface of ArtifactService that these tests exercise
// directly. Kept structurally compatible so we can access private members
// without resorting to `any`.
type ArtifactServiceInternal = {
  targetDownloadRef: string | undefined;
  expectedChecksum: string | undefined;
  onDownloadError: string;
  runtimeRoot: string;
  runtimeState: ArtifactRuntimeState;
  handleDownloadError(message: string): void;
  extractArtifact(zip: Buffer): Promise<void>;
  logger: { warn(message: string): void };
  downloadArtifact(): Promise<Buffer | null>;
  ensureRuntime(): Promise<void>;
  installRuntimeDependencies(): Promise<void>;
  ensureEnvironmentFiles(): void;
};

const asInternal = (svc: ArtifactService): ArtifactServiceInternal =>
  svc as unknown as ArtifactServiceInternal;

const VALID_ENV: NodeJS.ProcessEnv = {
  CERT_BRUNO_SRC_REF: 'v2.1.0',
  CERT_BRUNO_SRC_CHECKSUM: 'aabbcc',
  CERT_BRUNO_ON_DOWNLOAD_ERROR: 'error',
};

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  // Clear all CERT_ variables before each test
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('CERT_')) delete process.env[key];
  }
});

afterEach(() => {
  // Restore original environment
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('CERT_')) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Constructor validation
// ---------------------------------------------------------------------------

describe('ArtifactService: constructor validation', () => {
  it('throws when source ref is not configured (error mode)', () => {
    process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR = 'error';
    process.env.CERT_BRUNO_SRC_CHECKSUM = 'aabbcc';
    expect(() => new ArtifactService()).toThrow(/CERT_BRUNO_SRC_REF/);
  });

  it('only warns when source ref is not configured (warning mode)', () => {
    process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR = 'warning';
    process.env.CERT_BRUNO_SRC_CHECKSUM = 'aabbcc';
    expect(() => new ArtifactService()).not.toThrow();
  });

  it('throws when checksum is missing (error mode)', () => {
    process.env.CERT_BRUNO_SRC_REF = 'v2.1.0';
    process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR = 'error';
    expect(() => new ArtifactService()).toThrow(/CERT_BRUNO_SRC_CHECKSUM/);
  });

  it('only warns when checksum is missing (warning mode)', () => {
    process.env.CERT_BRUNO_SRC_REF = 'v2.1.0';
    process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR = 'warning';
    expect(() => new ArtifactService()).not.toThrow();
  });

  it('uses CERT_BRUNO_SRC_REF as targetDownloadRef', () => {
    Object.assign(process.env, VALID_ENV);
    const svc = new ArtifactService();
    expect(asInternal(svc).targetDownloadRef).toBe('v2.1.0');
  });

  it('defaults onDownloadError to "error" when not set', () => {
    Object.assign(process.env, VALID_ENV);
    delete process.env.CERT_BRUNO_ON_DOWNLOAD_ERROR;
    const svc = new ArtifactService();
    expect(asInternal(svc).onDownloadError).toBe('error');
  });
});

// ---------------------------------------------------------------------------
// handleDownloadError
// ---------------------------------------------------------------------------

describe('ArtifactService: handleDownloadError', () => {
  it('throws in error mode', () => {
    Object.assign(process.env, VALID_ENV);
    const svc = new ArtifactService();
    expect(() => asInternal(svc).handleDownloadError('boom')).toThrow('boom');
  });

  it('does not throw in warning mode', () => {
    Object.assign(process.env, { ...VALID_ENV, CERT_BRUNO_ON_DOWNLOAD_ERROR: 'warning' });
    const svc = new ArtifactService();
    expect(() => asInternal(svc).handleDownloadError('soft fail')).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// downloadArtifact - fetch mocking
// ---------------------------------------------------------------------------

describe('ArtifactService: downloadArtifact', () => {
  let svc: ArtifactService;
  const fakeZip = makeZipBuffer();
  const correctHash = sha256(fakeZip);

  beforeEach(() => {
    Object.assign(process.env, {
      ...VALID_ENV,
      CERT_BRUNO_SRC_CHECKSUM: correctHash,
    });
    svc = new ArtifactService();
  });

  it('returns a Buffer when metadata and zip fetch succeed and checksums match', async () => {
    const metadata = { zipFileName: 'sis-v2.1.0.zip', sha256: correctHash };
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => metadata })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array(fakeZip).buffer });

    const result = await asInternal(svc).downloadArtifact();
    expect(result).toBeInstanceOf(Buffer);
    expect((result as Buffer).equals(fakeZip)).toBe(true);
  });

  it('throws when metadata fetch returns a non-OK status (error mode)', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/HTTP 500/);
  });

  it('throws when ZIP fetch returns a non-OK status (error mode)', async () => {
    const metadata = { zipFileName: 'sis-v2.1.0.zip', sha256: correctHash };
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => metadata })
      .mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/HTTP 500/);
  });

  it('throws when metadata sha256 does not match downloaded buffer (error mode)', async () => {
    const metadata = { zipFileName: 'sis-v2.1.0.zip', sha256: '0'.repeat(64) };
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => metadata })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array(fakeZip).buffer });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(
      /checksum mismatch.*metadata/i,
    );
  });

  it('throws when CERT_BRUNO_SRC_CHECKSUM does not match downloaded buffer (error mode)', async () => {
    // metadata hash matches buffer, but the env var checksum doesn't
    const metadata = { zipFileName: 'sis-v2.1.0.zip', sha256: correctHash };
    asInternal(svc).expectedChecksum = 'deadbeef';

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => metadata })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array(fakeZip).buffer });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/CERT_BRUNO_SRC_CHECKSUM/);
  });

  it('downloads a zip whose name carries build metadata', async () => {
    const zipFileName = 'certification-0.0.0-main.25+f41d657.zip';
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ zipFileName, sha256: correctHash }) })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array(fakeZip).buffer });

    await asInternal(svc).downloadArtifact();

    expect(global.fetch).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/v2\.1\.0\/certification-0\.0\.0-main\.25\+f41d657\.zip$/),
    );
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['a path', '../evil.zip'],
    ['not a zip', 'artifact.tar.gz'],
    ['zip-like', 'artifact-zip'],
  ])('refuses a %s metadata.zipFileName without downloading', async (_case, zipFileName) => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ zipFileName, sha256: correctHash }),
    });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/zipFileName/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing', undefined],
    ['malformed', 'wronghash'],
  ])('refuses a %s metadata.sha256 without downloading', async (_case, sha256) => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ zipFileName: 'sis-v2.1.0.zip', sha256 }),
    });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/sha256/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('returns null (no throw) in warning mode when fetch fails', async () => {
    Object.assign(process.env, { CERT_BRUNO_ON_DOWNLOAD_ERROR: 'warning' });
    // Re-create service with warning mode
    const warnSvc = new ArtifactService();
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 503 });

    const result = await asInternal(warnSvc).downloadArtifact();
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ensureRuntimeReady - ref-based - skip logic
// ---------------------------------------------------------------------------

describe('ArtifactService: ensureRuntimeReady ref-check', () => {
  let svc: ArtifactService;
  const runtimeRoot = path.join(os.tmpdir(), `cert-test-${Date.now()}`);

  beforeEach(() => {
    Object.assign(process.env, {
      ...VALID_ENV,
    });
    svc = new ArtifactService();
    asInternal(svc).runtimeRoot = runtimeRoot;
  });

  afterEach(() => {
    try {
      fs.rmSync(runtimeRoot, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  const writeCache = (ref: string, checksum?: string) => {
    fs.mkdirSync(path.join(runtimeRoot, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(runtimeRoot, '.ref'), ref, 'utf8');
    if (checksum !== undefined) {
      fs.writeFileSync(path.join(runtimeRoot, '.checksum'), checksum, 'utf8');
    }
  };

  it('skips download when the persisted ref and checksum match and node_modules exists', async () => {
    writeCache('v2.1.0', 'aabbcc');

    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime');

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).not.toHaveBeenCalled();
    expect(svc.runtimeState).toBe('ready');
  });

  it('re-downloads when the configured checksum changed but the ref did not', async () => {
    writeCache('v2.1.0', 'ddeeff');
    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime').mockResolvedValue(undefined);

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });

  it('re-downloads a cache written before the checksum was persisted', async () => {
    writeCache('v2.1.0');
    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime').mockResolvedValue(undefined);

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });

  it('is failed, without fetching, for a cached runtime when no checksum is configured in warning mode', async () => {
    Object.assign(process.env, { CERT_BRUNO_ON_DOWNLOAD_ERROR: 'warning' });
    delete process.env.CERT_BRUNO_SRC_CHECKSUM;
    const warnSvc = new ArtifactService();
    asInternal(warnSvc).runtimeRoot = runtimeRoot;
    writeCache('v2.1.0', '');
    global.fetch = jest.fn();

    await warnSvc.ensureRuntimeReady();

    expect(warnSvc.runtimeState).toBe('failed');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('triggers download when persisted ref differs from target download ref', async () => {
    fs.mkdirSync(path.join(runtimeRoot, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(runtimeRoot, '.ref'), 'v1.0.0', 'utf8'); // stale ref

    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime').mockResolvedValue(undefined);

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });

  it('triggers download when .ref file is missing', async () => {
    fs.mkdirSync(path.join(runtimeRoot, 'node_modules'), { recursive: true });
    // No .ref file

    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime').mockResolvedValue(undefined);

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });

  it('triggers download when node_modules is missing even if ref matches', async () => {
    fs.mkdirSync(runtimeRoot, { recursive: true });
    fs.writeFileSync(path.join(runtimeRoot, '.ref'), 'v2.1.0', 'utf8');
    // No node_modules

    const ensureRuntime = jest.spyOn(asInternal(svc), 'ensureRuntime').mockResolvedValue(undefined);

    await svc.ensureRuntimeReady();

    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// runtimeState
// ---------------------------------------------------------------------------

describe('ArtifactService: runtimeState', () => {
  let svc: ArtifactService;
  const runtimeRoot = path.join(os.tmpdir(), `cert-state-test-${Date.now()}`);

  beforeEach(() => {
    Object.assign(process.env, VALID_ENV);
    svc = new ArtifactService();
    asInternal(svc).runtimeRoot = runtimeRoot;
  });

  afterEach(() => {
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  });

  it('starts loading', () => {
    expect(new ArtifactService().runtimeState).toBe('loading');
  });

  it('is failed when the download gives up quietly in warning mode', async () => {
    Object.assign(process.env, { ...VALID_ENV, CERT_BRUNO_ON_DOWNLOAD_ERROR: 'warning' });
    const warnSvc = new ArtifactService();
    asInternal(warnSvc).runtimeRoot = runtimeRoot;
    jest.spyOn(asInternal(warnSvc), 'downloadArtifact').mockResolvedValue(null);

    await warnSvc.ensureRuntimeReady();

    expect(warnSvc.runtimeState).toBe('failed');
    expect(warnSvc.isRunTimeReady).toBe(false);
  });

  it('is failed when the checksum does not match in warning mode', async () => {
    const zip = makeZipBuffer();
    Object.assign(process.env, {
      ...VALID_ENV,
      CERT_BRUNO_SRC_CHECKSUM: sha256(zip),
      CERT_BRUNO_ON_DOWNLOAD_ERROR: 'warning',
    });
    const warnSvc = new ArtifactService();
    asInternal(warnSvc).runtimeRoot = runtimeRoot;
    const extract = jest.spyOn(asInternal(warnSvc), 'extractArtifact');
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ zipFileName: 'sis-v2.1.0.zip', sha256: sha256(zip) }),
      })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => new Uint8Array(Buffer.from('tampered')).buffer,
      });

    await warnSvc.ensureRuntimeReady();

    expect(warnSvc.runtimeState).toBe('failed');
    expect(extract).not.toHaveBeenCalled();
  });

  it('is failed, and rethrows, when installing dependencies throws', async () => {
    jest.spyOn(asInternal(svc), 'downloadArtifact').mockResolvedValue(Buffer.from('zip'));
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest
      .spyOn(asInternal(svc), 'installRuntimeDependencies')
      .mockRejectedValue(new Error('Bruno runtime dependencies could not be installed'));

    await expect(svc.ensureRuntimeReady()).rejects.toThrow('could not be installed');
    expect(svc.runtimeState).toBe('failed');
  });

  it('is ready after a verified download', async () => {
    fs.mkdirSync(runtimeRoot, { recursive: true });
    jest.spyOn(asInternal(svc), 'downloadArtifact').mockResolvedValue(Buffer.from('zip'));
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'ensureEnvironmentFiles').mockReturnValue(undefined);

    await svc.ensureRuntimeReady();

    expect(svc.runtimeState).toBe('ready');
    expect(fs.readFileSync(path.join(runtimeRoot, '.checksum'), 'utf8')).toBe('aabbcc');
  });
});

// ---------------------------------------------------------------------------
// installRuntimeDependencies / brunoCliPath (AC-466)
// ---------------------------------------------------------------------------

describe('ArtifactService: installRuntimeDependencies', () => {
  const savedEnv = { ...process.env };
  let tmpRoot: string;
  let service: ArtifactService;

  const nodeModulesDir = () => path.join(tmpRoot, 'node_modules');
  const writeLockfile = () => fs.writeFileSync(path.join(tmpRoot, 'package-lock.json'), '{}');
  const failInstallWith = (result: ProcessResult) =>
    mockRunProcess.mockImplementation(async () => {
      fs.mkdirSync(nodeModulesDir(), { recursive: true });
      fs.writeFileSync(path.join(nodeModulesDir(), 'partial.txt'), '');
      return result;
    });

  beforeEach(() => {
    Object.assign(process.env, VALID_ENV);
    service = new ArtifactService();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-install-'));
    asInternal(service).runtimeRoot = tmpRoot;
    fs.writeFileSync(path.join(tmpRoot, 'package.json'), '{}');
    mockResolveNpmCommand.mockReturnValue({
      command: process.execPath,
      prefixArgs: [path.join('fake', 'npm', 'bin', 'npm-cli.js')],
    });
    mockRunProcess.mockReset();
    mockRunProcess.mockResolvedValue({ kind: 'exited', code: 0, stderrTail: '' });
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    process.env = { ...savedEnv };
    jest.restoreAllMocks();
  });

  it('refuses to install without a lockfile (fails closed)', async () => {
    await expect(asInternal(service).installRuntimeDependencies()).rejects.toThrow(
      'refusing to install unpinned dependencies',
    );
    expect(mockRunProcess).not.toHaveBeenCalled();
  });

  it('propagates the Windows error when npm-cli.js is missing, without spawning', async () => {
    writeLockfile();
    mockResolveNpmCommand.mockImplementation(() => {
      throw new Error('npm-cli.js not found next to node.exe; cannot run npm without a shell');
    });

    await expect(asInternal(service).installRuntimeDependencies()).rejects.toThrow(
      'npm-cli.js not found',
    );
    expect(mockRunProcess).not.toHaveBeenCalled();
  });

  it('runs npm ci without a shell, as an argument array', async () => {
    writeLockfile();

    await asInternal(service).installRuntimeDependencies();

    const [command, args, options] = mockRunProcess.mock.calls[0];
    expect(command).toBe(process.execPath);
    expect(args[0]).toMatch(/npm-cli\.js$/);
    expect(args).toEqual(expect.arrayContaining(['ci', '--ignore-scripts']));
    expect(args).not.toContain('install');
    expect(options).toMatchObject({ cwd: tmpRoot, timeoutMs: 600000 });
  });

  it('keeps the start and the end of npm ci stderr', async () => {
    writeLockfile();

    await asInternal(service).installRuntimeDependencies();

    const [, , options] = mockRunProcess.mock.calls[0];
    expect(options).toMatchObject({ stderrHeadChars: 2048, stderrTailChars: 2048 });
  });

  it('aborts npm ci on application shutdown', async () => {
    writeLockfile();

    await asInternal(service).installRuntimeDependencies();
    const [, , options] = mockRunProcess.mock.calls[0];
    expect(options.signal?.aborted).toBe(false);

    service.beforeApplicationShutdown();
    expect(options.signal?.aborted).toBe(true);
  });

  it('succeeds when npm ci succeeds', async () => {
    writeLockfile();

    await expect(asInternal(service).installRuntimeDependencies()).resolves.toBeUndefined();
  });

  it('throws and removes node_modules on non-zero exit', async () => {
    writeLockfile();
    failInstallWith({ kind: 'exited', code: 1, stderrTail: 'boom' });
    const warn = jest.spyOn(asInternal(service).logger, 'warn').mockImplementation(() => undefined);

    await expect(asInternal(service).installRuntimeDependencies()).rejects.toThrow(
      'Bruno runtime dependencies could not be installed',
    );
    expect(fs.existsSync(nodeModulesDir())).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('throws and removes node_modules on timeout', async () => {
    writeLockfile();
    failInstallWith({ kind: 'timeout', stderrTail: '' });
    const warn = jest.spyOn(asInternal(service).logger, 'warn').mockImplementation(() => undefined);

    await expect(asInternal(service).installRuntimeDependencies()).rejects.toThrow(
      'Bruno runtime dependencies could not be installed',
    );
    expect(fs.existsSync(nodeModulesDir())).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });

  it('throws and removes node_modules on spawn error', async () => {
    writeLockfile();
    failInstallWith({ kind: 'error', error: new Error('ENOENT') });
    const warn = jest.spyOn(asInternal(service).logger, 'warn').mockImplementation(() => undefined);

    await expect(asInternal(service).installRuntimeDependencies()).rejects.toThrow(
      'Bruno runtime dependencies could not be installed',
    );
    expect(fs.existsSync(nodeModulesDir())).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ENOENT'));
  });

  it('points brunoCliPath at the CLI installed from the artifact lockfile', () => {
    expect(service.brunoCliPath).toBe(
      path.join(tmpRoot, 'node_modules', '@usebruno', 'cli', 'bin', 'bru.js'),
    );
  });
});

// ---------------------------------------------------------------------------
// Interrupted install recovery
// ---------------------------------------------------------------------------

describe('ArtifactService: interrupted install recovery', () => {
  let tmpRoot: string;
  let svc: ArtifactService;

  const buildArtifactZip = (): Buffer => {
    const zip = new AdmZip();
    zip.addFile('bruno/package.json', Buffer.from('{}'));
    zip.addFile('bruno/package-lock.json', Buffer.from('{}'));
    return zip.toBuffer();
  };

  beforeEach(() => {
    const zipBuffer = buildArtifactZip();
    const hash = sha256(zipBuffer);
    Object.assign(process.env, {
      ...VALID_ENV,
      CERT_BRUNO_SRC_REF: 'v2.2.0',
      CERT_BRUNO_SRC_CHECKSUM: hash,
    });
    svc = new ArtifactService();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-recovery-'));
    asInternal(svc).runtimeRoot = tmpRoot;
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ zipFileName: 'certification-v2.2.0.zip', sha256: hash }),
      })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => new Uint8Array(zipBuffer).buffer,
      });
    mockResolveNpmCommand.mockReturnValue({ command: process.execPath, prefixArgs: [] });
    mockRunProcess.mockReset();
    mockRunProcess.mockResolvedValue({ kind: 'exited', code: 0, stderrTail: '' });
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('reinstalls when a previous install was interrupted', async () => {
    const partial = path.join(tmpRoot, 'node_modules', 'partial.txt');
    fs.mkdirSync(path.dirname(partial), { recursive: true });
    fs.writeFileSync(partial, '');

    await svc.ensureRuntimeReady();

    expect(fs.existsSync(partial)).toBe(false);
    expect(mockRunProcess).toHaveBeenCalledTimes(1);
    expect(svc.isRunTimeReady).toBe(true);
    expect(fs.readFileSync(path.join(tmpRoot, '.ref'), 'utf8')).toBe('v2.2.0');
  });
});

// ---------------------------------------------------------------------------
// Zip Slip protection
// ---------------------------------------------------------------------------

describe('ArtifactService: Zip Slip protection', () => {
  let runtimeRoot: string;
  let svc: ArtifactService;

  // addFile() normalizes names, so hostile names are assigned after adding a placeholder.
  const zipWith = (names: string[]): Buffer => {
    const zip = new AdmZip();
    zip.addFile('bruno/package.json', Buffer.from('{}'));
    zip.addFile('bruno/package-lock.json', Buffer.from('{}'));
    names.forEach((name, i) => {
      const placeholder = `placeholder-${i}`;
      zip.addFile(placeholder, Buffer.from('pwned'));
      const entry = zip.getEntry(placeholder);
      if (!entry) throw new Error(`missing ${placeholder}`);
      entry.entryName = name;
    });
    return zip.toBuffer();
  };

  const createService = (checksum: string): ArtifactService => {
    Object.assign(process.env, {
      ...VALID_ENV,
      CERT_BRUNO_SRC_REF: 'v2.2.0',
      CERT_BRUNO_SRC_CHECKSUM: checksum,
    });
    const created = new ArtifactService();
    asInternal(created).runtimeRoot = runtimeRoot;
    return created;
  };

  beforeEach(() => {
    runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-zip-slip-'));
    fs.writeFileSync(path.join(runtimeRoot, '.ref'), 'old');
    svc = createService(VALID_ENV.CERT_BRUNO_SRC_CHECKSUM as string);
    mockResolveNpmCommand.mockReturnValue({ command: process.execPath, prefixArgs: [] });
    mockRunProcess.mockReset();
    mockRunProcess.mockResolvedValue({ kind: 'exited', code: 0, stderrTail: '' });
  });

  afterEach(() => {
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  });

  it.each([
    'bruno/../../evil.txt',
    '../evil.txt',
    'bruno\\..\\..\\evil.txt',
    '/evil.txt',
    'C:/evil.txt',
    'C:evil.txt',
    '\\\\server\\share\\evil.txt',
    'bruno/../../',
    'bruno/a/../../../evil.txt',
    '\\\\?\\C:\\evil.txt',
  ])('rejects %s and leaves the existing runtime untouched', async (name) => {
    await expect(asInternal(svc).extractArtifact(zipWith([name]))).rejects.toThrow(
      `Zip Slip detected in certification artifact: ${name}`,
    );
    expect(fs.readFileSync(path.join(runtimeRoot, '.ref'), 'utf8')).toBe('old');
  });

  it('allows an internal .. that stays inside the archive', async () => {
    await asInternal(svc).extractArtifact(zipWith(['bruno/a/../inner.txt']));
    expect(fs.existsSync(path.join(runtimeRoot, 'inner.txt'))).toBe(true);
  });

  it('allows names that merely start with dots', async () => {
    await asInternal(svc).extractArtifact(zipWith(['bruno/..hidden', 'bruno/..foo/x.txt']));
    expect(fs.existsSync(path.join(runtimeRoot, '..hidden'))).toBe(true);
    expect(fs.existsSync(path.join(runtimeRoot, '..foo', 'x.txt'))).toBe(true);
  });

  it('leaves the runtime not ready and skips npm ci', async () => {
    const zipBuffer = zipWith(['bruno/../../evil.txt']);
    const hash = sha256(zipBuffer);
    svc = createService(hash);
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ zipFileName: 'certification-v2.2.0.zip', sha256: hash }),
      })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => new Uint8Array(zipBuffer).buffer,
      });

    await expect(svc.ensureRuntimeReady()).rejects.toThrow(/Zip Slip detected/);
    expect(svc.isRunTimeReady).toBe(false);
    expect(mockRunProcess).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(runtimeRoot, '.ref'), 'utf8')).toBe('old');
  });
});

// ---------------------------------------------------------------------------
// Combined artifact and collections
// ---------------------------------------------------------------------------

describe('ArtifactService: combined artifact and collections', () => {
  const fakeZip = makeZipBuffer();
  const correctHash = sha256(fakeZip);
  let svc: ArtifactService;
  let tmpRoot: string;

  const zipResponse = () => ({
    ok: true,
    arrayBuffer: async () => new Uint8Array(fakeZip).buffer,
  });
  const metadataResponse = (extra: object = {}) => ({
    ok: true,
    json: async () => ({ zipFileName: 'certification-v2.2.0.zip', sha256: correctHash, ...extra }),
  });
  const fetchedUrls = () => (global.fetch as jest.Mock).mock.calls.map(([url]) => String(url));

  beforeEach(() => {
    Object.assign(process.env, {
      ...VALID_ENV,
      CERT_BRUNO_SRC_REF: 'v2.2.0',
      CERT_BRUNO_SRC_CHECKSUM: correctHash,
    });
    svc = new ArtifactService();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-collections-'));
    asInternal(svc).runtimeRoot = tmpRoot;
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('requests certification-<ref>.metadata.json first', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse())
      .mockResolvedValueOnce(zipResponse());

    await asInternal(svc).downloadArtifact();

    expect(fetchedUrls()[0]).toMatch(/\/v2\.2\.0\/certification-v2\.2\.0\.metadata\.json$/);
  });

  it('falls back to sis-<ref> on 404', async () => {
    asInternal(svc).targetDownloadRef = 'v2.1.0';
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ zipFileName: 'sis-v2.1.0.zip', sha256: correctHash }),
      })
      .mockResolvedValueOnce(zipResponse());

    const result = await asInternal(svc).downloadArtifact();

    expect(result).toBeInstanceOf(Buffer);
    const urls = fetchedUrls();
    expect(urls[1]).toMatch(/\/sis-v2\.1\.0\.metadata\.json$/);
    expect(urls[2]).toMatch(/\/v2\.1\.0\/sis-v2\.1\.0\.zip$/);
  });

  it('does not fall back on 500', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(/HTTP 500/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports both URLs when the fallback also fails', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: false, status: 404 });

    await expect(asInternal(svc).downloadArtifact()).rejects.toThrow(
      /certification-v2\.2\.0\.metadata\.json[\s\S]*sis-v2\.2\.0\.metadata\.json/,
    );
  });

  it('persists metadata.collections', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: ['SIS', 'MTSS'] }))
      .mockResolvedValueOnce(zipResponse());
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);

    await asInternal(svc).ensureRuntime();

    expect(JSON.parse(fs.readFileSync(path.join(tmpRoot, '.collections.json'), 'utf8'))).toEqual([
      'SIS',
      'MTSS',
    ]);
  });

  it('collections defaults to SIS when metadata has none', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse())
      .mockResolvedValueOnce(zipResponse());
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);

    await asInternal(svc).ensureRuntime();

    expect(svc.collections).toEqual([
      { certificationType: 'SIS', root: path.join(tmpRoot, 'SIS') },
    ]);
  });

  const cacheRuntime = () => {
    fs.mkdirSync(path.join(tmpRoot, 'node_modules'));
    fs.writeFileSync(path.join(tmpRoot, '.ref'), 'v2.2.0', 'utf8');
    fs.writeFileSync(path.join(tmpRoot, '.checksum'), correctHash, 'utf8');
  };

  it('restores the persisted collections when the cached runtime is reused', async () => {
    cacheRuntime();
    fs.writeFileSync(path.join(tmpRoot, '.collections.json'), '["SIS","MTSS"]');
    global.fetch = jest.fn();

    await svc.ensureRuntimeReady();

    expect(global.fetch).not.toHaveBeenCalled();
    expect(svc.collections.map((c) => c.certificationType)).toEqual(['SIS', 'MTSS']);
  });

  it('collections defaults to SIS when a cached runtime has no persisted file', async () => {
    cacheRuntime();

    await svc.ensureRuntimeReady();

    expect(svc.collections).toEqual([
      { certificationType: 'SIS', root: path.join(tmpRoot, 'SIS') },
    ]);
  });

  it('keeps the downloaded collections when .collections.json cannot be written', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: ['SIS', 'MTSS'] }))
      .mockResolvedValueOnce(zipResponse());
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc).logger, 'warn').mockImplementation(() => undefined);
    fs.mkdirSync(path.join(tmpRoot, '.collections.json'));

    await asInternal(svc).ensureRuntime();

    expect(svc.collections.map((c) => c.certificationType)).toEqual(['SIS', 'MTSS']);
  });

  it('skips an unknown collection with a warning', async () => {
    cacheRuntime();
    fs.writeFileSync(path.join(tmpRoot, '.collections.json'), '["SIS","Assessment"]');
    const warn = jest.spyOn(asInternal(svc).logger, 'warn').mockImplementation(() => undefined);

    await svc.ensureRuntimeReady();

    expect(svc.collections).toEqual([
      { certificationType: 'SIS', root: path.join(tmpRoot, 'SIS') },
    ]);
    expect(warn).toHaveBeenCalled();
  });

  it('writes ODS.bru into every collection', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: ['SIS', 'MTSS'] }))
      .mockResolvedValueOnce(zipResponse());
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);

    await asInternal(svc).ensureRuntime();

    for (const folder of ['SIS', 'MTSS']) {
      expect(fs.existsSync(path.join(tmpRoot, folder, 'environments', 'ODS.bru'))).toBe(true);
    }
  });

  it('writes ODS.bru into every collection even when .collections.json cannot be written', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: ['SIS', 'MTSS'] }))
      .mockResolvedValueOnce(zipResponse());
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);
    fs.mkdirSync(path.join(tmpRoot, '.collections.json'));

    await asInternal(svc).ensureRuntime();

    expect(fs.existsSync(path.join(tmpRoot, 'MTSS', 'environments', 'ODS.bru'))).toBe(true);
  });

  it('treats an empty metadata.collections as absent and warns', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: [] }))
      .mockResolvedValueOnce(zipResponse());
    const warn = jest.spyOn(asInternal(svc).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);

    await asInternal(svc).ensureRuntime();

    expect(JSON.parse(fs.readFileSync(path.join(tmpRoot, '.collections.json'), 'utf8'))).toEqual([
      'SIS',
    ]);
    expect(warn).toHaveBeenCalled();
  });

  it('treats malformed metadata.collections as absent and warns', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(metadataResponse({ collections: 'SIS' }))
      .mockResolvedValueOnce(zipResponse());
    const warn = jest.spyOn(asInternal(svc).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(asInternal(svc), 'extractArtifact').mockResolvedValue(undefined);
    jest.spyOn(asInternal(svc), 'installRuntimeDependencies').mockResolvedValue(undefined);

    await asInternal(svc).ensureRuntime();

    expect(JSON.parse(fs.readFileSync(path.join(tmpRoot, '.collections.json'), 'utf8'))).toEqual([
      'SIS',
    ]);
    expect(warn).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Extraction staging
// ---------------------------------------------------------------------------

describe('ArtifactService: extractArtifact', () => {
  let volumeRoot: string;
  let runtimeRoot: string;
  let svc: ArtifactService;

  beforeEach(() => {
    Object.assign(process.env, VALID_ENV);
    svc = new ArtifactService();
    volumeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-volume-'));
    runtimeRoot = path.join(volumeRoot, 'bruno');
    asInternal(svc).runtimeRoot = runtimeRoot;
  });

  afterEach(() => {
    fs.rmSync(volumeRoot, { recursive: true, force: true });
  });

  // A rename from the OS temp dir onto a mounted volume fails with EXDEV, so
  // staging must happen on the runtime directory's own filesystem.
  it('stages beside the runtime directory rather than in the OS temp dir', async () => {
    jest.mocked(os.tmpdir).mockReturnValueOnce(path.join(volumeRoot, 'no-such-tmpdir'));
    const zip = new AdmZip();
    zip.addFile('bruno/package.json', Buffer.from('{}'));

    await asInternal(svc).extractArtifact(zip.toBuffer());

    expect(fs.existsSync(path.join(runtimeRoot, 'package.json'))).toBe(true);
    expect(fs.readdirSync(volumeRoot)).toEqual(['bruno']);
  });
});
