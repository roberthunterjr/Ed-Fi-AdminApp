import {
  Alert,
  AlertIcon,
  Button,
  FormControl,
  FormLabel,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Text,
  Textarea,
  useDisclosure,
} from '@chakra-ui/react';
import { CERT_REVIEW_COMMENT_MAX_LENGTH, CertRunStatus } from '@edanalytics/models';
import { useRef, useState } from 'react';
import { usePopBanner } from '../../Layout/FeedbackBanner';
import { useCanWithdrawCertificationRun } from './useCanWithdrawCertificationRun';
import { certificationRunErrorMessage } from './useCertificationRun';
import { useWithdrawCertificationRun } from './useWithdrawCertificationRun';

type CertificationRunWithdrawActionProps = {
  teamId: number;
  edfiTenantId: number;
  odsId: number;
  runId: number;
  status: CertRunStatus;
};

export const CertificationRunWithdrawAction = ({
  teamId,
  edfiTenantId,
  odsId,
  runId,
  status,
}: CertificationRunWithdrawActionProps) => {
  const canWithdraw = useCanWithdrawCertificationRun(teamId, edfiTenantId, odsId, status);
  const { isOpen, onOpen, onClose } = useDisclosure();
  const withdraw = useWithdrawCertificationRun();
  const popBanner = usePopBanner();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The confirm button's pending state arrives a render late, so a fast second click must not post again.
  const isWithdrawing = useRef(false);

  // A refusal refreshes the run, which can make it unwithdrawable; keep the dialog so its error stays visible.
  if (!canWithdraw && !isOpen) return null;

  const trimmed = reason.trim();

  const open = () => {
    setReason('');
    setError(null);
    onOpen();
  };

  const confirm = async () => {
    if (isWithdrawing.current || trimmed === '' || !canWithdraw) return;
    isWithdrawing.current = true;
    setError(null);
    try {
      await withdraw.mutateAsync({ teamId, edfiTenantId, runId, reason: trimmed });
      onClose();
      popBanner({
        type: 'Success',
        title: 'Run withdrawn',
        message: 'You can request a new run for this data store.',
      });
    } catch (e) {
      setError(certificationRunErrorMessage(e, "The run couldn't be withdrawn. Try again."));
    } finally {
      isWithdrawing.current = false;
    }
  };

  return (
    <>
      <Button type="button" variant="outline" colorScheme="red" onClick={open}>
        Withdraw
      </Button>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        isCentered
        closeOnEsc={!withdraw.isPending}
        closeOnOverlayClick={!withdraw.isPending}
      >
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Withdraw this run?</ModalHeader>
          <ModalCloseButton isDisabled={withdraw.isPending} />
          <ModalBody>
            <Text mb={3}>
              The run will be closed and can't be resumed. You can then request a new run for this
              data store.
            </Text>
            <FormControl isRequired>
              <FormLabel>Reason</FormLabel>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={CERT_REVIEW_COMMENT_MAX_LENGTH}
                rows={5}
              />
              <Text fontSize="sm" color="gray.600" textAlign="right" mt={1}>
                {reason.length} / {CERT_REVIEW_COMMENT_MAX_LENGTH}
              </Text>
            </FormControl>
            {error && (
              <Alert status="error" mt={3} role="alert">
                <AlertIcon />
                {error}
              </Alert>
            )}
          </ModalBody>
          <ModalFooter gap={2}>
            <Button variant="ghost" onClick={onClose} isDisabled={withdraw.isPending}>
              Cancel
            </Button>
            <Button
              colorScheme="red"
              onClick={confirm}
              isLoading={withdraw.isPending}
              isDisabled={trimmed === '' || withdraw.isPending || !canWithdraw}
            >
              Withdraw
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
};
