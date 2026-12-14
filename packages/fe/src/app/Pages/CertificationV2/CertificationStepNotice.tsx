import { Alert, AlertIcon, Box, Text } from '@chakra-ui/react';
import {
  CERT_RUN_CATALOG_OUTDATED,
  CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT,
  CertModel,
  certRunModelNotRunnableMessage,
  certStepPathTakenMessage,
  MissingNeed,
} from '@edanalytics/models';
import { CertificationStepNeedsMessage } from './CertificationStepNeedsMessage';

export type StepNoticeState =
  | { kind: 'modelNotRunnable'; runModel: CertModel }
  | { kind: 'catalogOutdated' }
  | { kind: 'pathTaken'; takenPathChoice: number }
  | { kind: 'blocked'; missingNeeds: MissingNeed[] }
  | { kind: 'needsParameters' }
  | { kind: 'ready' };

export const stepNoticeStateOf = ({
  runModel,
  isModelRunnable,
  isCatalogOutdated,
  takenPathChoice,
  missingNeeds,
  hasParameters,
}: {
  runModel: CertModel;
  isModelRunnable: boolean;
  isCatalogOutdated: boolean;
  takenPathChoice: number | undefined;
  missingNeeds: MissingNeed[];
  hasParameters: boolean;
}): StepNoticeState => {
  if (!isModelRunnable) return { kind: 'modelNotRunnable', runModel };
  if (isCatalogOutdated) return { kind: 'catalogOutdated' };
  if (takenPathChoice !== undefined) return { kind: 'pathTaken', takenPathChoice };
  if (missingNeeds.length > 0) return { kind: 'blocked', missingNeeds };
  return { kind: hasParameters ? 'needsParameters' : 'ready' };
};

export const canRunStepIn = (state: StepNoticeState): boolean =>
  state.kind === 'needsParameters' || state.kind === 'ready';

const NoteBox = ({
  color,
  title,
  children,
}: {
  color: string;
  title: string;
  children: string;
}) => (
  <Box
    mb={4}
    p={3}
    border="1px solid"
    borderColor={`${color}.200`}
    bg={`${color}.50`}
    borderRadius="md"
  >
    <Text fontSize="md" fontWeight="semibold" color={`${color}.800`} mb={1}>
      {title}
    </Text>
    <Text fontSize="sm" color={`${color}.900`}>
      {children}
    </Text>
  </Box>
);

export const CertificationStepNotice = ({
  state,
  canWithdraw = false,
}: {
  state: StepNoticeState;
  canWithdraw?: boolean;
}) => {
  if (state.kind === 'modelNotRunnable') {
    return (
      <Alert status="info" mb={4}>
        <AlertIcon />
        {certRunModelNotRunnableMessage(state.runModel)}
      </Alert>
    );
  }
  if (state.kind === 'catalogOutdated') {
    return (
      <Alert status="warning" mb={4}>
        <AlertIcon />
        {canWithdraw
          ? `${CERT_RUN_CATALOG_OUTDATED} ${CERT_RUN_CATALOG_OUTDATED_WITHDRAW_HINT}`
          : CERT_RUN_CATALOG_OUTDATED}
      </Alert>
    );
  }
  if (state.kind === 'pathTaken') {
    return (
      <Text fontSize="sm" color="gray.600" mb={4}>
        {certStepPathTakenMessage(state.takenPathChoice)}
      </Text>
    );
  }
  if (state.kind === 'blocked') {
    return (
      <Alert status="warning" mb={4}>
        <AlertIcon />
        <CertificationStepNeedsMessage missing={state.missingNeeds} />
      </Alert>
    );
  }
  if (state.kind === 'needsParameters') {
    return (
      <NoteBox color="orange" title="Enter Validation Parameters">
        Complete the fields below, then click Execute step to run validation for the selected step.
      </NoteBox>
    );
  }
  return (
    <NoteBox color="blue" title="Ready to execute">
      This step doesn't need any parameters. Click Execute step when you're ready.
    </NoteBox>
  );
};
