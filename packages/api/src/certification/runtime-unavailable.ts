import { ServiceUnavailableException } from '@nestjs/common';
import { Response } from 'express';
import { ArtifactRuntimeState } from './artifact/artifact.service';
import type { CatalogSyncState } from './catalog/catalog.service';

const RETRY_AFTER_SECONDS = '30';

export const CERT_RUNTIME_MESSAGES = {
  loading: 'Certification is still loading its test scenarios. Try again in a minute.',
  failed:
    "Certification isn't available because its test scenarios couldn't be downloaded or verified. Ask an administrator to check the API logs.",
  catalogFailed:
    "Certification isn't available because its test scenarios couldn't be loaded. Ask an administrator to check the API logs.",
};

export class CertificationRuntimeFailedException extends ServiceUnavailableException {
  constructor(message: string = CERT_RUNTIME_MESSAGES.failed) {
    super(message);
  }
}

export function runtimeUnavailableError(
  state: Exclude<ArtifactRuntimeState, 'ready'>,
): ServiceUnavailableException {
  if (state === 'failed') return new CertificationRuntimeFailedException();
  return new ServiceUnavailableException(CERT_RUNTIME_MESSAGES.loading);
}

export function catalogUnavailableError(state: CatalogSyncState): ServiceUnavailableException {
  if (state === 'syncing') return new ServiceUnavailableException(CERT_RUNTIME_MESSAGES.loading);
  return new CertificationRuntimeFailedException(CERT_RUNTIME_MESSAGES.catalogFailed);
}

export function setRetryAfterIfRecoverable(error: unknown, res: Pick<Response, 'setHeader'>) {
  if (
    error instanceof ServiceUnavailableException &&
    !(error instanceof CertificationRuntimeFailedException)
  ) {
    res.setHeader('Retry-After', RETRY_AFTER_SECONDS);
  }
}
