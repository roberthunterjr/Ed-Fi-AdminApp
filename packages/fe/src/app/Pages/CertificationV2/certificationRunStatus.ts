import { CertRunStatus } from '@edanalytics/models';

/** The Chakra color scheme of each status badge. */
export const CERT_RUN_STATUS_COLOR: Record<CertRunStatus, string> = {
  DRAFT: 'gray',
  READY_FOR_REVIEW: 'blue',
  IN_REVIEW: 'purple',
  CHANGES_REQUESTED: 'orange',
  READY_FOR_REVIEW_WITH_CHANGES: 'blue',
  APPROVED: 'green',
  REJECTED: 'red',
  WITHDRAWN: 'gray',
};
