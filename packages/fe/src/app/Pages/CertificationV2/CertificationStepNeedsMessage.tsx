import { Box, ListItem, Text, UnorderedList } from '@chakra-ui/react';
import {
  CERT_STEP_NEEDS_LIST_LEAD,
  certStepNeedsMessage,
  MissingNeed,
  missingNeedLabel,
} from '@edanalytics/models';

export const CertificationStepNeedsMessage = ({ missing }: { missing: MissingNeed[] }) => {
  if (missing.length === 1) return <Text>{certStepNeedsMessage(missing)}</Text>;
  return (
    <Box>
      <Text>{CERT_STEP_NEEDS_LIST_LEAD}</Text>
      <UnorderedList>
        {missing.map((need) => (
          <ListItem key={need.scenarioName}>{missingNeedLabel(need)}</ListItem>
        ))}
      </UnorderedList>
    </Box>
  );
};
