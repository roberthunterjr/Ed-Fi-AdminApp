import { Badge, Box, Button, Progress, Spinner, Text, Tooltip } from '@chakra-ui/react';
import {
  PageContentCard,
  PageTemplate,
  SbaaColumnDef,
  SbaaTableAllInOne,
} from '@edanalytics/common-ui';
import { CERT_RUN_STATUS_LABELS, CertificationQueueRunDto } from '@edanalytics/models';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link as RouterLink } from 'react-router';
import { AuthorizeConfig, authorize, usePrivilegeCacheForConfig } from '../../helpers';
import { certificationReviewPath } from '../../routes/paths';
import { certRunStatusColor } from '../CertificationV2/certificationRunStatusColor';
import { PickUpCertificationRunButton } from '../CertificationReview/PickUpCertificationRunButton';
import { REVIEW_CERTIFICATION } from '../CertificationReview/reviewAuthorization';
import { openDisabledReason, pickUpDisabledReason } from './pickUpAvailability';
import { useCertificationRunList } from './useCertificationRunList';

const TITLE = 'Review queue';
const EMPTY = '—';

const READ_CERTIFICATION: AuthorizeConfig = {
  privilege: 'certification:read',
  subject: { id: '__filtered__' },
};

const percentSucceeded = (succeeded: number, total: number) =>
  total > 0 ? Math.round((succeeded / total) * 100) : 0;

type QueueTableRow = CertificationQueueRunDto & {
  id: number;
  statusLabel: string;
};

export const CertificationQueuePage = () => {
  const queryClient = useQueryClient();
  // Until the privilege cache arrives authorize() is false, which must not read as "not allowed".
  const privilegeCache = [
    ...usePrivilegeCacheForConfig(READ_CERTIFICATION),
    ...usePrivilegeCacheForConfig(REVIEW_CERTIFICATION),
  ];
  const canRead = authorize({ queryClient, config: READ_CERTIFICATION });
  const canReview = authorize({ queryClient, config: REVIEW_CERTIFICATION });
  const { data, error, isLoading } = useCertificationRunList(canRead);

  const rows = useMemo<QueueTableRow[]>(
    () =>
      (data?.rows ?? []).map((run) => ({
        ...run,
        id: run.runId,
        statusLabel: CERT_RUN_STATUS_LABELS[run.status],
      })),
    [data?.rows],
  );

  const columns = useMemo<SbaaColumnDef<QueueTableRow>[]>(
    () => [
      { id: 'environment', header: 'Environment', accessorFn: (run) => run.sbEnvironmentName },
      { id: 'tenant', header: 'Tenant', accessorFn: (run) => run.edfiTenantName },
      { id: 'dataStore', header: 'Data store', accessorFn: (run) => run.dataStore ?? EMPTY },
      {
        id: 'vendor',
        header: 'Vendor',
        accessorFn: (run) => run.teamName ?? EMPTY,
      },
      { accessorKey: 'certificationModel', header: 'Model' },
      {
        id: 'scenarios',
        header: 'Scenarios succeeded',
        accessorFn: (run) => `${run.scenariosSucceeded} of ${run.scenariosTotal}`,
        sortFn: (a, b) => a.original.scenariosSucceeded - b.original.scenariosSucceeded,
        cell: ({ row }) => {
          const { scenariosSucceeded, scenariosTotal } = row.original;
          const label = `${scenariosSucceeded} of ${scenariosTotal}`;
          return (
            <Box minW="160px">
              <Progress
                size="sm"
                borderRadius="full"
                colorScheme="green"
                aria-label={`${label} scenarios succeeded`}
                value={percentSucceeded(scenariosSucceeded, scenariosTotal)}
              />
              <Text fontSize="sm" color="gray.600" mt={1}>
                {label}
              </Text>
            </Box>
          );
        },
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (run) => run.statusLabel,
        filterFn: 'equalsString',
        meta: { type: 'options' },
        cell: ({ row }) => (
          <Badge colorScheme={certRunStatusColor(row.original.status)}>
            {row.original.statusLabel}
          </Badge>
        ),
      },
      {
        id: 'lastActivity',
        header: 'Last activity',
        accessorFn: (run) => new Date(run.updatedAt).toLocaleString(),
        sortFn: (a, b) => a.original.updatedAt.localeCompare(b.original.updatedAt),
      },
      {
        id: 'actions',
        header: 'Actions',
        enableSorting: false,
        cell: ({ row }) => {
          const { runId, status } = row.original;
          const pickUpReason = pickUpDisabledReason(status, canReview);
          if (pickUpReason === null) {
            return <PickUpCertificationRunButton runId={runId} />;
          }
          const openReason = openDisabledReason(status, canReview);
          if (openReason === null) {
            return (
              <Button
                as={RouterLink}
                to={certificationReviewPath(runId)}
                size="sm"
                variant="outline"
                colorScheme="primary"
              >
                Open
              </Button>
            );
          }
          return (
            <Tooltip label={openReason}>
              <span tabIndex={0}>
                <Button size="sm" variant="outline" colorScheme="primary" isDisabled>
                  Open
                </Button>
              </span>
            </Tooltip>
          );
        },
      },
    ],
    [canReview],
  );

  const privilegeCacheError = privilegeCache.find((cache) => cache.error)?.error;
  if (privilegeCacheError) {
    throw privilegeCacheError;
  }

  if (privilegeCache.some((cache) => cache.isLoading)) {
    return (
      <PageTemplate title={TITLE}>
        <Spinner />
      </PageTemplate>
    );
  }

  if (!canRead) {
    // Caught by the route errorElement (ErrorFallback), which displays the message.
    throw new Error('Not allowed');
  }

  if (error) {
    throw error;
  }

  if (isLoading || !data) {
    return (
      <PageTemplate title={TITLE}>
        <Spinner />
      </PageTemplate>
    );
  }

  return (
    <PageTemplate title={TITLE} customPageContentCard>
      <PageContentCard>
        {rows.length === 0 ? (
          <Text color="gray.600">No certification runs yet.</Text>
        ) : (
          <SbaaTableAllInOne data={rows} columns={columns} />
        )}
      </PageContentCard>
    </PageTemplate>
  );
};
