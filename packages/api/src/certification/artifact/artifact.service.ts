import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import * as config from 'config';
import * as fs from 'fs';
import * as path from 'path';
import { ProcessResult, runProcess } from '../process/run-process';
import AdmZip from 'adm-zip';
import { CERT_MODEL, CertModel } from '@edanalytics/models';
import { resolveNpmCommand } from './npm-command';

export type CertificationCollection = { certificationType: CertModel; root: string };

export type ArtifactRuntimeState = 'loading' | 'ready' | 'failed';

type ArtifactMetadata = { zipFileName: string; sha256: string; collections?: string[] };

const CERT_MODEL_VALUES: readonly string[] = Object.values(CERT_MODEL);
const ZIP_FILE_NAME = /^[A-Za-z0-9._+-]+\.zip$/;
const SHA256_HEX = /^[a-f0-9]{64}$/i;
const NPM_CI_TIMEOUT_MS = 10 * 60 * 1000;
// npm prints its error code first and the debug-log path last; keep both ends.
const NPM_CI_STDERR_HEAD_CHARS = 2048;
const NPM_CI_STDERR_TAIL_CHARS = 2048;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

function escapesExtractionDir(entryName: string): boolean {
  const posixName = entryName.replace(/\\/g, '/');
  if (posixName.startsWith('/') || WINDOWS_DRIVE_PREFIX.test(posixName)) {
    return true;
  }
  const normalized = path.posix.normalize(posixName);
  return normalized === '..' || normalized.startsWith('../');
}

function assertNoZipSlip(entryNames: string[]): void {
  const escaping = entryNames.find(escapesExtractionDir);
  if (escaping !== undefined) {
    throw new Error(`Zip Slip detected in certification artifact: ${escaping}`);
  }
}

@Injectable()
export class ArtifactService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(ArtifactService.name);
  private readonly runtimeRoot: string;
  private readonly BASE_URL =
    'https://github.com/Ed-Fi-Alliance-OSS/certification-testing/releases/download';
  private readonly brunoEnv = 'ODS';

  // GitHub release ref used for artifact download and runtime cache matching.
  private readonly targetDownloadRef: string | undefined;
  // Expected SHA-256 hex of the downloaded ZIP.
  private readonly expectedChecksum: string | undefined;
  // Controls startup behaviour when download fails: 'error' | 'warning'.
  private readonly onDownloadError: string;

  private state: ArtifactRuntimeState = 'loading';
  private readonly shutdown = new AbortController();
  private downloadedCollections: string[] = [CERT_MODEL.sis];

  beforeApplicationShutdown(): void {
    this.shutdown.abort();
  }

  get collections(): CertificationCollection[] {
    return this.resolveCollections(this.downloadedCollections);
  }

  private resolveCollections(names: string[]): CertificationCollection[] {
    const result: CertificationCollection[] = [];
    for (const name of names) {
      if (!CERT_MODEL_VALUES.includes(name)) {
        this.logger.warn(`Skipping unknown certification collection '${name}'`);
        continue;
      }
      const certificationType = name as CertModel;
      result.push({ certificationType, root: this.collectionRoot(certificationType) });
    }
    return result;
  }

  collectionRoot(certificationType: CertModel): string {
    return path.join(this.runtimeRoot, certificationType);
  }

  /** The configured artifact download ref (e.g. 'v2.1.0'), or undefined if not set. */
  get currentRef(): string | undefined {
    return this.targetDownloadRef;
  }

  get runtimeState(): ArtifactRuntimeState {
    return this.state;
  }

  get isRunTimeReady(): boolean {
    return this.state === 'ready';
  }

  /**
   * The Bruno CLI installed by `npm ci` from the artifact's own lockfile.
   * Admin App never pins its own copy: the certification repo owns that version.
   */
  get brunoCliPath(): string {
    return path.join(this.runtimeRoot, 'node_modules', '@usebruno', 'cli', 'bin', 'bru.js');
  }

  constructor() {
    this.runtimeRoot = path.resolve(process.cwd(), 'packages', 'api', 'certification', 'bruno');
    this.targetDownloadRef = config.CERT_BRUNO_SRC_REF
      ? String(config.CERT_BRUNO_SRC_REF).trim()
      : undefined;
    this.expectedChecksum = config.CERT_BRUNO_SRC_CHECKSUM;
    this.onDownloadError = config.CERT_BRUNO_ON_DOWNLOAD_ERROR || 'error';

    if (!this.targetDownloadRef) {
      const msg = 'Certification artifact ref is not configured. ' + 'Set CERT_BRUNO_SRC_REF.';
      if (this.onDownloadError !== 'warning') {
        throw new Error(msg);
      }
      this.logger.warn(msg);
    }

    if (!this.expectedChecksum) {
      const msg =
        'Certification artifact checksum is not configured. ' +
        'Set CERT_BRUNO_SRC_CHECKSUM to the expected SHA-256 hex of the ZIP.';
      if (this.onDownloadError !== 'warning') {
        throw new Error(msg);
      }
      this.logger.warn(msg);
    }
  }

  public async ensureRuntimeReady(): Promise<void> {
    try {
      await this.loadRuntime();
    } catch (err) {
      this.state = 'failed';
      throw err;
    }
    if (this.state !== 'ready') {
      this.state = 'failed';
    }
  }

  private async loadRuntime(): Promise<void> {
    if (this.state === 'ready' && fs.existsSync(path.join(this.runtimeRoot, 'node_modules'))) {
      // Bruno already initialized and node_modules exists, so assume it's ready to go.
      this.logger.log(`Bruno runtime already initialized, skipping download.`);
      return;
    }

    if (this.hasVerifiedCache()) {
      this.logger.log(
        `Bruno runtime up-to-date (ref: ${this.targetDownloadRef}), skipping download.`,
      );
      this.downloadedCollections = this.readPersistedCollections();
      this.state = 'ready';
      return;
    }

    await this.ensureRuntime();
  }

  // ------------------------------------------------------------------------------
  // Private helper methods for managing the Bruno runtime and scenario executions.
  // ------------------------------------------------------------------------------

  private async ensureRuntime(): Promise<void> {
    this.logger.log(
      `Downloading Bruno artifact (ref: ${this.targetDownloadRef ?? 'unset'}) to ${
        this.runtimeRoot
      }`,
    );

    const zipBuffer = await this.downloadArtifact();
    if (!zipBuffer) {
      // warning mode: downloadArtifact already logged the issue
      return;
    }

    await this.extractArtifact(zipBuffer);
    await this.installRuntimeDependencies();
    this.writePersistedCollections();
    this.ensureEnvironmentFiles();
    this.writePersistedRef();
    this.writePersistedChecksum();
    this.state = 'ready';
    this.logger.log('Bruno runtime ready');
  }

  private ensureEnvironmentFiles(): void {
    for (const { root } of this.resolveCollections(this.downloadedCollections)) {
      this.ensureEnvironmentFile(root);
    }
  }

  private ensureEnvironmentFile(collectionDir: string): void {
    const envsDir = path.join(collectionDir, 'environments');
    const bruFile = path.join(envsDir, `${this.brunoEnv}.bru`);

    fs.mkdirSync(envsDir, { recursive: true });
    fs.writeFileSync(
      bruFile,
      'vars {\n' +
        '  baseUrl: https://localhost/odsv7-adminv2-multi-api/tenant1\n' +
        '  resourceBaseUrl: {{baseUrl}}/data/v3\n' +
        '  oauthUrl: {{baseUrl}}/oauth/token\n' +
        '  edFiClientId: <replace_with_edfiClientId_parameter>\n' +
        '  edFiClientSecret: <replace_with_edfiClientSecret_parameter>\n' +
        '}\n',
      'utf8',
    );
    this.logger.log(`Created environment placeholders: ${bruFile}`);
  }

  private async installRuntimeDependencies(): Promise<void> {
    const pkgJson = path.join(this.runtimeRoot, 'package.json');
    if (!fs.existsSync(pkgJson)) {
      this.logger.log('No package.json in Bruno runtime; skipping npm install');
      return;
    }

    const nodeModulesDir = path.join(this.runtimeRoot, 'node_modules');
    if (fs.existsSync(nodeModulesDir)) {
      return;
    }

    // Fail closed: only `npm ci` honors the artifact's lockfile. `npm install`
    // could resolve newer, untested versions of the Bruno CLI.
    if (!fs.existsSync(path.join(this.runtimeRoot, 'package-lock.json'))) {
      throw new Error(
        'Bruno runtime has no package-lock.json; refusing to install unpinned dependencies',
      );
    }

    const npm = resolveNpmCommand();
    const npmArgs = [...npm.prefixArgs, 'ci', '--no-audit', '--no-fund', '--ignore-scripts'];

    this.logger.log('Installing Bruno runtime dependencies (npm ci)...');
    const result = await runProcess(npm.command, npmArgs, {
      cwd: this.runtimeRoot,
      timeoutMs: NPM_CI_TIMEOUT_MS,
      stderrHeadChars: NPM_CI_STDERR_HEAD_CHARS,
      stderrTailChars: NPM_CI_STDERR_TAIL_CHARS,
      signal: this.shutdown.signal,
    });

    if (result.kind === 'exited' && result.code === 0) {
      this.logger.log('Bruno runtime dependencies installed');
      return;
    }

    this.logger.warn(this.npmCiFailureMessage(result));
    await fs.promises.rm(nodeModulesDir, { recursive: true, force: true });
    throw new Error('Bruno runtime dependencies could not be installed');
  }

  private npmCiFailureMessage(result: ProcessResult): string {
    switch (result.kind) {
      case 'error':
        return `Bruno runtime npm ci process error: ${result.error.message}`;
      case 'timeout':
        return `Bruno runtime npm ci timed out after ${NPM_CI_TIMEOUT_MS / 60_000} minutes: ${result.stderrTail}`;
      case 'exited':
        return `Bruno runtime npm ci failed (exit ${result.code}): ${result.stderrTail}`;
    }
  }

  private handleDownloadError(message: string): void {
    if (this.onDownloadError === 'warning') {
      this.logger.warn(message);
      return;
    }
    this.logger.error(message);
    throw new Error(message);
  }

  private async fetchMetadata(): Promise<ArtifactMetadata | null> {
    const ref = this.targetDownloadRef;
    const combinedUrl = `${this.BASE_URL}/${ref}/certification-${ref}.metadata.json`;
    this.logger.log(`Fetching artifact metadata from: ${combinedUrl}`);
    const combinedRes = await fetch(combinedUrl);
    if (combinedRes.ok) {
      return (await combinedRes.json()) as ArtifactMetadata;
    }
    if (combinedRes.status !== 404) {
      this.handleDownloadError(
        `Failed to fetch artifact metadata (HTTP ${combinedRes.status}): ${combinedUrl}`,
      );
      return null;
    }

    const sisUrl = `${this.BASE_URL}/${ref}/sis-${ref}.metadata.json`;
    this.logger.log(`Combined artifact not found, falling back to: ${sisUrl}`);
    const sisRes = await fetch(sisUrl);
    if (sisRes.ok) {
      return (await sisRes.json()) as ArtifactMetadata;
    }
    this.handleDownloadError(
      `Failed to fetch artifact metadata (HTTP ${combinedRes.status}): ${combinedUrl}; ` +
        `fallback also failed (HTTP ${sisRes.status}): ${sisUrl}`,
    );
    return null;
  }

  private async downloadArtifact(): Promise<Buffer | null> {
    if (!this.targetDownloadRef) {
      this.handleDownloadError('Cannot download artifact: no valid source ref is configured.');
      return null;
    }

    if (!this.expectedChecksum) {
      this.handleDownloadError('Cannot download artifact: no checksum configured.');
      return null;
    }

    let metadata: ArtifactMetadata;
    try {
      const fetched = await this.fetchMetadata();
      if (!fetched) {
        return null;
      }
      metadata = fetched;
    } catch (err) {
      this.handleDownloadError(`Failed to fetch artifact metadata: ${err}`);
      return null;
    }
    const metadataError = this.metadataError(metadata);
    if (metadataError) {
      this.handleDownloadError(metadataError);
      return null;
    }
    this.downloadedCollections = this.validCollectionNames(metadata.collections);

    const zipUrl = `${this.BASE_URL}/${this.targetDownloadRef}/${metadata.zipFileName}`;
    this.logger.log(`Downloading artifact ZIP from: ${zipUrl}`);
    let zipBuffer: Buffer;
    try {
      const zipRes = await fetch(zipUrl);
      if (!zipRes.ok) {
        this.handleDownloadError(
          `Failed to download artifact ZIP (HTTP ${zipRes.status}): ${zipUrl}`,
        );
        return null;
      }
      zipBuffer = Buffer.from(await zipRes.arrayBuffer());
    } catch (err) {
      this.handleDownloadError(`Failed to download artifact ZIP: ${err}`);
      return null;
    }

    const actualHash = createHash('sha256').update(zipBuffer).digest('hex');

    if (actualHash !== metadata.sha256) {
      this.handleDownloadError(
        `Artifact checksum mismatch (vs metadata.sha256)!\n  expected: ${metadata.sha256}\n  actual:   ${actualHash}`,
      );
      return null;
    }

    if (actualHash !== this.expectedChecksum) {
      this.handleDownloadError(
        `Artifact checksum mismatch (vs CERT_BRUNO_SRC_CHECKSUM)!\n  expected: ${this.expectedChecksum}\n  actual:   ${actualHash}`,
      );
      return null;
    }

    this.logger.log('Artifact checksum verified ✓');
    return zipBuffer;
  }

  private async extractArtifact(zipBuffer: Buffer): Promise<void> {
    // Stage on the runtime dir's own filesystem: renaming across a volume mount fails with EXDEV.
    fs.mkdirSync(path.dirname(this.runtimeRoot), { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(path.dirname(this.runtimeRoot), '.cert-artifact-'));

    try {
      const zip = new AdmZip(zipBuffer);
      assertNoZipSlip(zip.getEntries().map((entry) => entry.entryName));
      zip.extractAllTo(tmpDir, /* overwrite */ true);

      // The ZIP contains a top-level bruno/ directory — locate it
      const entries = fs.readdirSync(tmpDir, { withFileTypes: true });
      const brunoEntry = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === 'bruno');
      if (!brunoEntry) {
        throw new Error(
          `Expected a 'bruno/' directory inside the artifact ZIP, but none was found. ` +
            `Contents: ${entries.map((e) => e.name).join(', ')}`,
        );
      }

      const extractedBrunoDir = path.join(tmpDir, brunoEntry.name);

      // Remove stale runtime before moving in the fresh copy
      await fs.promises.rm(this.runtimeRoot, { recursive: true, force: true });
      fs.renameSync(extractedBrunoDir, this.runtimeRoot);

      this.logger.log(`Artifact extracted to: ${this.runtimeRoot}`);
    } finally {
      // Clean up the temp directory (best-effort)
      try {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
      } catch (_) {
        // ignore cleanup errors
      }
    }
  }

  // A cache hit needs the ref and the checksum it was verified against, so changing either re-downloads.
  private hasVerifiedCache(): boolean {
    return (
      !!this.targetDownloadRef &&
      !!this.expectedChecksum &&
      this.readPersistedFile(this.refFilePath) === this.targetDownloadRef &&
      this.readPersistedFile(this.checksumFilePath) === this.expectedChecksum &&
      fs.existsSync(path.join(this.runtimeRoot, 'node_modules'))
    );
  }

  private get refFilePath(): string {
    return path.join(this.runtimeRoot, '.ref');
  }

  private get checksumFilePath(): string {
    return path.join(this.runtimeRoot, '.checksum');
  }

  private readPersistedFile(filePath: string): string | undefined {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath, 'utf8').trim();
      }
    } catch (_) {
      // ignore — treat as missing
    }
    return undefined;
  }

  private metadataError(metadata: ArtifactMetadata): string | undefined {
    if (typeof metadata.zipFileName !== 'string' || !ZIP_FILE_NAME.test(metadata.zipFileName)) {
      return `Refusing artifact metadata: invalid zipFileName '${metadata.zipFileName}'`;
    }
    if (typeof metadata.sha256 !== 'string' || !SHA256_HEX.test(metadata.sha256)) {
      return `Refusing artifact metadata: invalid sha256 '${metadata.sha256}'`;
    }
    return undefined;
  }

  private validCollectionNames(value: unknown): string[] {
    if (value === undefined) {
      return [CERT_MODEL.sis];
    }
    if (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((name) => typeof name === 'string')
    ) {
      return value;
    }
    this.logger.warn('Ignoring malformed metadata.collections; defaulting to SIS');
    return [CERT_MODEL.sis];
  }

  private get collectionsFilePath(): string {
    return path.join(this.runtimeRoot, '.collections.json');
  }

  private readPersistedCollections(): string[] {
    try {
      return this.validCollectionNames(
        JSON.parse(fs.readFileSync(this.collectionsFilePath, 'utf8')),
      );
    } catch (_) {
      // missing or unreadable: artifacts that predate the combined layout only hold SIS
    }
    return [CERT_MODEL.sis];
  }

  private writePersistedCollections(): void {
    try {
      fs.writeFileSync(
        this.collectionsFilePath,
        JSON.stringify(this.downloadedCollections),
        'utf8',
      );
    } catch (err) {
      this.logger.warn(`Failed to write .collections.json file: ${err}`);
    }
  }

  private writePersistedRef(): void {
    try {
      fs.writeFileSync(this.refFilePath, this.targetDownloadRef ?? '', 'utf8');
    } catch (err) {
      this.logger.warn(`Failed to write .ref file: ${err}`);
    }
  }

  private writePersistedChecksum(): void {
    try {
      fs.writeFileSync(this.checksumFilePath, this.expectedChecksum ?? '', 'utf8');
    } catch (err) {
      this.logger.warn(`Failed to write .checksum file: ${err}`);
    }
  }
}
