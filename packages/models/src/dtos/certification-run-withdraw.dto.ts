import { Expose, Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CERT_REVIEW_COMMENT_MAX_LENGTH, CERT_REVIEW_DECISION } from './certification-review.dto';

/** What a run's history comment is about: a reviewer's decision, or the vendor withdrawing the run. */
export const CERT_RUN_COMMENT_KIND = {
  ...CERT_REVIEW_DECISION,
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type CertRunCommentKind = (typeof CERT_RUN_COMMENT_KIND)[keyof typeof CERT_RUN_COMMENT_KIND];

export const CERT_RUN_WITHDRAW_MESSAGES = {
  reasonRequired: 'Write a reason before you withdraw the run.',
};

/** Body of the withdraw endpoint. The API refuses a missing or blank reason. */
export class PostCertificationRunWithdrawDto {
  @Expose()
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(CERT_REVIEW_COMMENT_MAX_LENGTH)
  reason?: string;
}
