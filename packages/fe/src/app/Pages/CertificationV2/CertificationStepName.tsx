import { Badge } from '@chakra-ui/react';
import { stepNameWithoutTokens } from '@edanalytics/models';
import { pathLabelOf } from './certificationCatalog';

export const CertificationStepName = (step: {
  name: string;
  isOptional: boolean;
  pathChoice: number | null;
  showOptionalBadge: boolean;
}) => {
  const pathLabel = pathLabelOf(step);
  return (
    <>
      {stepNameWithoutTokens(step)}
      {pathLabel && (
        <Badge ml={2} colorScheme="primary">
          {pathLabel}
        </Badge>
      )}
      {step.showOptionalBadge && (
        <Badge ml={2} colorScheme="gray">
          Optional
        </Badge>
      )}
    </>
  );
};
