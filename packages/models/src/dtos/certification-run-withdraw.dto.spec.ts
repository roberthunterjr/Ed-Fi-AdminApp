import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CERT_REVIEW_DECISION } from './certification-review.dto';
import {
  CERT_RUN_COMMENT_KIND,
  CERT_RUN_WITHDRAW_MESSAGES,
  PostCertificationRunWithdrawDto,
} from './certification-run-withdraw.dto';

describe('PostCertificationRunWithdrawDto', () => {
  const parse = (plain: object) => plainToInstance(PostCertificationRunWithdrawDto, plain);

  it('trims the reason', async () => {
    const dto = parse({ reason: '  x  ' });
    expect(dto.reason).toBe('x');
    expect(await validate(dto)).toEqual([]);
  });

  it('rejects a reason over 4000 characters', async () => {
    const errors = await validate(parse({ reason: 'a'.repeat(4001) }));
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('accepts a reason of 4000 characters', async () => {
    expect(await validate(parse({ reason: 'a'.repeat(4000) }))).toEqual([]);
  });

  it('accepts no reason', async () => {
    expect(await validate(parse({}))).toEqual([]);
  });
});

describe('withdraw constants', () => {
  it('adds WITHDRAWN to the review decisions as a comment kind', () => {
    expect(CERT_RUN_COMMENT_KIND).toEqual({ ...CERT_REVIEW_DECISION, WITHDRAWN: 'WITHDRAWN' });
  });

  it('asks for a reason', () => {
    expect(CERT_RUN_WITHDRAW_MESSAGES.reasonRequired).toBe(
      'Write a reason before you withdraw the run.',
    );
  });
});
