import { Box, Button, Code, Divider, Flex, Heading, Text } from '@chakra-ui/react';
import { CertificationTeamDashboardDataStoreDto } from '@edanalytics/models';
import { Link as RouterLink } from 'react-router';
import { certificationRunPath } from '../../routes/paths';
import { CertificationRunStatusBadge } from '../CertificationV2/CertificationRunStatusBadge';

/** One data store with the latest run of each model that has one, and a link into each run. */
export const DataStoreCard = ({
  teamId,
  dataStore,
}: {
  teamId: number;
  dataStore: CertificationTeamDashboardDataStoreDto;
}) => (
  <Box borderWidth="1px" borderRadius="md" p={4}>
    <Heading as="h3" size="sm">
      {dataStore.dataStoreName}
    </Heading>
    <Flex align="center" gap={2} mt={1} mb={3} color="gray.600" wrap="wrap">
      <Code>{dataStore.environmentName}</Code>
      <Code>{dataStore.tenantName}</Code>
    </Flex>
    {dataStore.runs.map((run) => (
      <Box key={run.runId}>
        <Divider />
        <Flex justify="space-between" align="center" py={3} gap={4}>
          <Text fontWeight="semibold" flexShrink={0}>
            {run.certificationModel}
          </Text>
          <Flex align="center" gap={4} minW={0}>
            <CertificationRunStatusBadge status={run.status} truncate />
            <Button
              flexShrink={0}
              as={RouterLink}
              to={certificationRunPath(teamId, run.runId)}
              size="sm"
              variant="outline"
              colorScheme="primary"
              aria-label={`Open ${run.certificationModel} run on ${dataStore.dataStoreName}`}
            >
              Open
            </Button>
          </Flex>
        </Flex>
      </Box>
    ))}
  </Box>
);
