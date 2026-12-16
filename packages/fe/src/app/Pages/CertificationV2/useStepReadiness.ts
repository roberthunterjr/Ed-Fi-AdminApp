import {
  CertScenarioStatus,
  findMissingNeeds,
  MissingNeed,
  notRequiredStepIds,
  pathTakenInstead,
  ProgressByScenarioId,
  ReadinessScenario,
  ReadinessStep,
  ReadinessStepRun,
  takenScenarioPathChoices,
} from '@edanalytics/models';
import { useMemo } from 'react';

export type StepReadiness = {
  notRequiredIds: Set<number>;
  missingNeeds: MissingNeed[];
  takenPathChoice: number | undefined;
};

export const useStepReadiness = ({
  domains,
  scenario,
  scenarioSteps,
  runsByStepId,
  selectedStep,
  scenarioStatuses: { statusByScenarioId, progressByScenarioId, isUnknown },
}: {
  domains: { scenarios: ReadinessScenario[] }[];
  scenario: ReadinessScenario | undefined;
  scenarioSteps: ReadinessStep[];
  runsByStepId: Record<number, ReadinessStepRun>;
  selectedStep: ReadinessStep | null;
  scenarioStatuses: {
    statusByScenarioId: Partial<Record<number, CertScenarioStatus>>;
    progressByScenarioId: ProgressByScenarioId;
    isUnknown: boolean;
  };
}): StepReadiness =>
  useMemo(() => {
    const catalogScenarios = domains.flatMap((domain) => domain.scenarios);
    const stepRuns = Object.values(runsByStepId);
    const notRequiredIds = scenario
      ? notRequiredStepIds(
          scenario,
          scenarioSteps,
          stepRuns,
          takenScenarioPathChoices(catalogScenarios, statusByScenarioId),
        )
      : new Set<number>();
    if (!scenario || !selectedStep || isUnknown) {
      return { notRequiredIds, missingNeeds: [], takenPathChoice: undefined };
    }
    return {
      notRequiredIds,
      missingNeeds: findMissingNeeds(
        scenario,
        selectedStep,
        catalogScenarios,
        progressByScenarioId,
      ),
      takenPathChoice: pathTakenInstead(
        scenario,
        selectedStep,
        scenarioSteps,
        stepRuns,
        catalogScenarios,
        statusByScenarioId,
      ),
    };
  }, [
    domains,
    scenario,
    scenarioSteps,
    runsByStepId,
    selectedStep,
    statusByScenarioId,
    progressByScenarioId,
    isUnknown,
  ]);
