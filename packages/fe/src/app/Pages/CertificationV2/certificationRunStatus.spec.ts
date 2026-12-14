import 'reflect-metadata';
import { CERT_RUN_STATUS_LABELS } from '@edanalytics/models';
import { CERT_RUN_STATUS_COLOR } from './certificationRunStatus';

describe('CERT_RUN_STATUS_LABELS', () => {
  it.each([
    ['DRAFT', 'Draft'],
    ['READY_FOR_REVIEW', 'Ready for review'],
    ['IN_REVIEW', 'In review'],
    ['CHANGES_REQUESTED', 'Changes requested'],
    ['READY_FOR_REVIEW_WITH_CHANGES', 'Ready for review with new changes'],
    ['APPROVED', 'Approved'],
    ['REJECTED', 'Rejected'],
  ] as const)('shows %s as "%s"', (status, label) => {
    expect(CERT_RUN_STATUS_LABELS[status]).toBe(label);
    expect(CERT_RUN_STATUS_COLOR[status]).toEqual(expect.any(String));
  });
});
