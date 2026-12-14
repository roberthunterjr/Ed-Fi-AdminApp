import { Box, BoxProps, Button, Collapse, Heading, Text } from '@chakra-ui/react';
import { ReactNode, useId, useState } from 'react';

export const CollapsibleSection = ({
  title,
  headingId,
  children,
  ...boxProps
}: {
  title: string;
  headingId?: string;
  children: ReactNode;
} & Omit<BoxProps, 'title' | 'children'>) => {
  const contentId = useId();
  const [isOpen, setIsOpen] = useState(true);

  return (
    <Box
      p={4}
      borderWidth="1px"
      borderColor="gray.200"
      borderRadius="md"
      bg="gray.50"
      {...boxProps}
    >
      <Heading as="h2" fontSize="md" fontWeight="semibold" id={headingId}>
        <Button
          variant="unstyled"
          type="button"
          fontSize="inherit"
          fontWeight="inherit"
          height="auto"
          aria-expanded={isOpen}
          aria-controls={contentId}
          onClick={() => setIsOpen((open) => !open)}
        >
          <Text as="span" aria-hidden="true">
            {isOpen ? '▾' : '▸'}
          </Text>{' '}
          {title}
        </Button>
      </Heading>
      <Box id={contentId}>
        <Collapse in={isOpen} animateOpacity unmountOnExit>
          <Box pt={3}>{children}</Box>
        </Collapse>
      </Box>
    </Box>
  );
};
