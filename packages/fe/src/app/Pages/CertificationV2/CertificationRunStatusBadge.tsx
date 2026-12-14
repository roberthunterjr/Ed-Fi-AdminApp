import { Badge } from '@chakra-ui/react';
import { CERT_RUN_STATUS_LABELS, CertRunStatus } from '@edanalytics/models';
import { CERT_RUN_STATUS_COLOR } from './certificationRunStatus';

export const CertificationRunStatusBadge = ({
  status,
  truncate = false,
}: {
  status: CertRunStatus;
  truncate?: boolean;
}) => {
  const label = CERT_RUN_STATUS_LABELS[status] ?? status;
  return (
    <Badge
      colorScheme={CERT_RUN_STATUS_COLOR[status] ?? 'gray'}
      fontSize="sm"
      px={2}
      py={1}
      {...(truncate && { title: label, minW: 0, overflow: 'hidden', textOverflow: 'ellipsis' })}
    >
      {label}
    </Badge>
  );
};
