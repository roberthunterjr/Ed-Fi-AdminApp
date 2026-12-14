import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CERT_REVIEW_QUEUE_STATUSES,
  CERT_RUN_CATALOG_OUTDATED,
  CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT,
  CERT_RUN_STATUS,
  CertRunStatus,
  PostCertificationRunDto,
  SUPPORTED_CERT_MODELS,
  canExecuteSteps,
  canTransitionRun,
  certRunAlreadyOpenMessage,
  certRunModelNotRunnableMessage,
  isOpenRunStatus,
  isRunnableCertModel,
  sendToReviewStatus,
  toCertificationLatestRunDto,
  toCertificationRunDto,
} from './certification-run.dto';
import { isReviewReadable } from './certification-review.dto';

const ALL = Object.values(CERT_RUN_STATUS);

describe('certification run statuses', () => {
  it('has the eight statuses', () => {
    expect(CERT_RUN_STATUS).toEqual({
      DRAFT: 'DRAFT',
      READY_FOR_REVIEW: 'READY_FOR_REVIEW',
      IN_REVIEW: 'IN_REVIEW',
      CHANGES_REQUESTED: 'CHANGES_REQUESTED',
      READY_FOR_REVIEW_WITH_CHANGES: 'READY_FOR_REVIEW_WITH_CHANGES',
      APPROVED: 'APPROVED',
      REJECTED: 'REJECTED',
      WITHDRAWN: 'WITHDRAWN',
    });
  });

  it.each(ALL)('canExecuteSteps(%s) is true only for Draft and Changes requested', (status) => {
    expect(canExecuteSteps(status)).toBe(status === 'DRAFT' || status === 'CHANGES_REQUESTED');
  });

  it.each(ALL)(
    'isOpenRunStatus(%s) is false only for Approved, Rejected and Withdrawn',
    (status) => {
      expect(isOpenRunStatus(status)).toBe(
        status !== 'APPROVED' && status !== 'REJECTED' && status !== 'WITHDRAWN',
      );
    },
  );

  it('allows exactly the nine listed status changes', () => {
    const allowed = ALL.flatMap((from) =>
      ALL.filter((to) => canTransitionRun(from, to)).map((to) => `${from}>${to}`),
    );
    expect(allowed.sort()).toEqual(
      [
        'DRAFT>READY_FOR_REVIEW',
        'CHANGES_REQUESTED>READY_FOR_REVIEW_WITH_CHANGES',
        'READY_FOR_REVIEW>IN_REVIEW',
        'READY_FOR_REVIEW_WITH_CHANGES>IN_REVIEW',
        'IN_REVIEW>CHANGES_REQUESTED',
        'IN_REVIEW>APPROVED',
        'IN_REVIEW>REJECTED',
        'DRAFT>WITHDRAWN',
        'CHANGES_REQUESTED>WITHDRAWN',
      ].sort(),
    );
  });

  it('refuses Draft straight to Approved', () => {
    expect(canTransitionRun('DRAFT', 'APPROVED')).toBe(false);
  });

  it('sends a Draft run to Ready for review', () => {
    expect(sendToReviewStatus('DRAFT')).toBe('READY_FOR_REVIEW');
  });

  it('sends a Changes requested run to Ready for review with new changes', () => {
    expect(sendToReviewStatus('CHANGES_REQUESTED')).toBe('READY_FOR_REVIEW_WITH_CHANGES');
  });

  it.each<CertRunStatus>([
    'READY_FOR_REVIEW',
    'IN_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN',
  ])('cannot send a %s run to review', (status) => {
    expect(sendToReviewStatus(status)).toBeNull();
  });
});

describe('withdrawing a run', () => {
  it('treats Withdrawn as closed', () => expect(isOpenRunStatus('WITHDRAWN')).toBe(false));

  it.each(['DRAFT', 'CHANGES_REQUESTED'] as const)('allows %s to WITHDRAWN', (from) =>
    expect(canTransitionRun(from, 'WITHDRAWN')).toBe(true),
  );

  it.each([
    'READY_FOR_REVIEW',
    'READY_FOR_REVIEW_WITH_CHANGES',
    'IN_REVIEW',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN',
  ] as const)('refuses %s to WITHDRAWN', (from) =>
    expect(canTransitionRun(from, 'WITHDRAWN')).toBe(false),
  );

  it('never executes steps or queues a Withdrawn run', () => {
    expect(canExecuteSteps('WITHDRAWN')).toBe(false);
    expect(CERT_REVIEW_QUEUE_STATUSES).not.toContain('WITHDRAWN');
    expect(isReviewReadable('WITHDRAWN')).toBe(false);
  });

  it('keeps the outdated-catalog refusal free of the withdraw hint', () => {
    expect(CERT_RUN_CATALOG_OUTDATED).not.toContain('Withdraw');
    expect(CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT).toContain('Withdraw it to start a new run');
  });
});

describe('PostCertificationRunDto', () => {
  const build = (plain: object): PostCertificationRunDto =>
    plainToInstance(PostCertificationRunDto, plain, { excludeExtraneousValues: true });

  it('accepts a data store and a Certification Model', async () => {
    expect(await validate(build({ odsId: 3, certificationModel: 'SIS' }))).toHaveLength(0);
  });

  it('rejects a missing data store', async () => {
    const errors = await validate(build({ certificationModel: 'SIS' }));
    expect(errors.map((e) => e.property)).toEqual(['odsId']);
  });

  it('rejects an unknown Certification Model', async () => {
    const errors = await validate(build({ odsId: 3, certificationModel: 'XYZ' }));
    expect(errors.map((e) => e.property)).toEqual(['certificationModel']);
  });

  it('drops fields the browser must not choose', () => {
    expect(build({ odsId: 3, certificationModel: 'SIS', teamId: 9 })).not.toHaveProperty('teamId');
  });
});

describe('run serializers', () => {
  it('says which model already has an open run', () => {
    expect(certRunAlreadyOpenMessage('SIS')).toBe('A SIS run is already open for this data store.');
  });

  it('says a model whose scenarios cannot run yet is not available', () => {
    expect(certRunModelNotRunnableMessage('MTSS')).toBe(
      "Running MTSS scenarios isn't available yet.",
    );
  });

  it('lists SIS and MTSS as supported Certification Models', () => {
    expect(SUPPORTED_CERT_MODELS).toEqual(['SIS', 'MTSS']);
  });

  it('keeps only the exposed run fields', () => {
    const run = {
      runId: 7,
      sbEnvironmentId: 1,
      edfiTenantId: 2,
      odsId: 3,
      environmentName: 'Env',
      tenantName: 'default',
      dataStoreName: 'ods-1',
      certificationModel: 'SIS',
      status: 'DRAFT',
      canExecuteSteps: true,
      catalogVersionId: 9,
      dataStandardVersion: 'v5',
    };
    expect(toCertificationRunDto({ ...run, createdById: 4 } as never)).toEqual(run);
  });

  it('lets SIS and MTSS runs execute steps', () => {
    expect(isRunnableCertModel('SIS')).toBe(true);
    expect(isRunnableCertModel('MTSS')).toBe(true);
    expect(isRunnableCertModel('ASSESSMENTS')).toBe(false);
  });

  it('keeps only the exposed latest-run fields', () => {
    const latest = { certificationModel: 'SIS', runId: 7, status: 'REJECTED', isOpen: false };
    expect(toCertificationLatestRunDto({ ...latest, teamId: 1 } as never)).toEqual(latest);
  });
});
