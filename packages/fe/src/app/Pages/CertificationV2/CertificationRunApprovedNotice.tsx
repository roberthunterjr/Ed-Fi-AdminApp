import { Alert, AlertIcon, Text } from '@chakra-ui/react';
import {
  CERT_FORMER_USER_NAME,
  CERT_RUN_STATUS,
  CERT_SYSTEM_ACTOR_NAME,
  CertificationRunEventDto,
} from '@edanalytics/models';
import { useCertificationRunEvents } from './useCertificationRunEvents';

const APPROVED_NOTICE_LEAD =
  "Test validation is complete. The reviewer is finishing the final certification process, so steps can't be executed.";

/** Names that don't point the vendor at a person to contact. */
const NOT_A_CONTACT = new Set([CERT_FORMER_USER_NAME, CERT_SYSTEM_ACTOR_NAME]);

/**
 * The reviewer who approved the run. Approving needs no comment, so the reviewer comments may not
 * have the name; the audit history always does. Events are newest first and Approved is final,
 * so the first approval is the one.
 */
export const approverNameOf = (events: readonly CertificationRunEventDto[]): string | undefined => {
  const name = events.find((e) => e.toStatus === CERT_RUN_STATUS.APPROVED)?.actorName.trim();
  return name && !NOT_A_CONTACT.has(name) ? name : undefined;
};

/** Says an approved run is locked while the reviewer finishes certification, and who to contact. */
export const CertificationRunApprovedNotice = ({
  teamId,
  runId,
}: {
  teamId: number;
  runId: number;
}) => {
  const { events } = useCertificationRunEvents(teamId, runId);
  const name = approverNameOf(events);

  return (
    <Alert status="success" mt={2}>
      <AlertIcon />
      <Text>
        {APPROVED_NOTICE_LEAD} Contact {name ? <Text as="strong">{name}</Text> : 'your reviewer'}{' '}
        for more details.
      </Text>
    </Alert>
  );
};
