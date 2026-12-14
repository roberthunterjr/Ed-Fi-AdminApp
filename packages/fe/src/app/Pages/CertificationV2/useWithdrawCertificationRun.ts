import { CertificationRunDto, CertificationScenarioStatusesDto } from '@edanalytics/models';
import { useMutation, useQueryClient } from '@tanstack/react-query';
// Import the file directly: the api-v2 index pulls in more than this hook needs.
import { apiClient } from '../../api-v2/apiClient';
import { certificationQueryKeys, certificationTenantUrl } from './useCertificationCatalog';

export type WithdrawCertificationRunVariables = {
  teamId: number;
  edfiTenantId: number;
  runId: number;
  reason: string;
};

export const useWithdrawCertificationRun = () => {
  const queryClient = useQueryClient();
  // After a refusal too: a 409 can mean another tab changed the run meanwhile.
  const refresh = (_result: unknown, { teamId }: WithdrawCertificationRunVariables) =>
    queryClient.invalidateQueries({ queryKey: certificationQueryKeys.all(teamId) });
  return useMutation({
    mutationFn: async ({
      teamId,
      edfiTenantId,
      runId,
      reason,
    }: WithdrawCertificationRunVariables) =>
      (await apiClient.post(
        `${certificationTenantUrl(teamId, edfiTenantId)}/runs/${runId}/withdraw`,
        { reason },
      )) as unknown as CertificationRunDto,
    onSuccess: (withdrawn: CertificationRunDto, variables: WithdrawCertificationRunVariables) => {
      const { teamId, runId } = variables;
      queryClient.setQueryData(certificationQueryKeys.run(teamId, runId), withdrawn);
      queryClient.setQueryData(
        certificationQueryKeys.scenarioStatuses(teamId, runId),
        (previous: CertificationScenarioStatusesDto | undefined) =>
          previous && {
            ...previous,
            run: {
              runId: withdrawn.runId,
              status: withdrawn.status,
              canExecuteSteps: withdrawn.canExecuteSteps,
            },
          },
      );
      return refresh(withdrawn, variables);
    },
    onError: refresh,
  });
};
