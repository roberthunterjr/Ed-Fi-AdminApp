import { CertificationDashboardRunDto } from '@edanalytics/models';
import { CertificationRun } from '@edanalytics/models-server';

export const toRunRow = (run: CertificationRun): CertificationDashboardRunDto => ({
  runId: run.certificationRunId,
  teamName: run.team?.name ?? null,
  sbEnvironmentName: run.edfiTenant?.sbEnvironment?.displayName ?? '',
  edfiTenantName: run.edfiTenant?.name ?? '',
  dataStore: run.ods ? (run.ods.odsInstanceName ?? run.ods.dbName) : null,
  certificationModel: run.certificationModel,
  status: run.status,
  statusChangedAt: run.statusChangedAt.toISOString(),
  submittedAt: run.submittedAt?.toISOString() ?? null,
  updatedAt: run.updatedAt.toISOString(),
});
