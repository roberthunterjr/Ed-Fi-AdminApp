import { canTransitionRun, CERT_RUN_STATUS, CertRunStatus } from '@edanalytics/models';
import { teamEdfiTenantAuthConfig, useAuthorize } from '../../helpers';

export const useCanWithdrawCertificationRun = (
  teamId: number,
  edfiTenantId: number | undefined,
  odsId: number | undefined,
  status: CertRunStatus | undefined,
): boolean => {
  const canRunOnDataStore = useAuthorize(
    teamEdfiTenantAuthConfig(
      odsId,
      edfiTenantId,
      teamId,
      'team.sb-environment.edfi-tenant.ods.certification:run',
    ),
  );
  return (
    canRunOnDataStore && status !== undefined && canTransitionRun(status, CERT_RUN_STATUS.WITHDRAWN)
  );
};
