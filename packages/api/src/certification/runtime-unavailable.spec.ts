import {
  CERT_RUNTIME_MESSAGES,
  CertificationRuntimeFailedException,
  catalogUnavailableError,
  runtimeUnavailableError,
} from './runtime-unavailable';

describe('runtimeUnavailableError', () => {
  it('builds the failed 503 for a failed runtime', () => {
    const error = runtimeUnavailableError('failed');
    expect(error).toBeInstanceOf(CertificationRuntimeFailedException);
    expect(error.getStatus()).toBe(503);
    expect(error.message).toBe(CERT_RUNTIME_MESSAGES.failed);
  });

  it('builds the loading 503 for a loading runtime', () => {
    const error = runtimeUnavailableError('loading');
    expect(error).not.toBeInstanceOf(CertificationRuntimeFailedException);
    expect(error.getStatus()).toBe(503);
    expect(error.message).toBe(CERT_RUNTIME_MESSAGES.loading);
  });
});

describe('catalogUnavailableError', () => {
  it('builds the loading 503 while the catalog syncs', () => {
    const error = catalogUnavailableError('syncing');
    expect(error).not.toBeInstanceOf(CertificationRuntimeFailedException);
    expect(error.message).toBe(CERT_RUNTIME_MESSAGES.loading);
  });

  it.each(['failed', 'synced'] as const)(
    'builds the catalog-failed 503 once the sync %s',
    (state) => {
      const error = catalogUnavailableError(state);
      expect(error).toBeInstanceOf(CertificationRuntimeFailedException);
      expect(error.getStatus()).toBe(503);
      expect(error.message).toBe(CERT_RUNTIME_MESSAGES.catalogFailed);
    },
  );
});
