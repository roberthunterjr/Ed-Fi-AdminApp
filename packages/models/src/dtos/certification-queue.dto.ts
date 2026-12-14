import { Expose, Type } from 'class-transformer';
import { makeSerializer } from '../utils/make-serializer';
import { CertificationDashboardRunDto } from './certification-dashboard.dto';

export class CertificationQueueRunDto extends CertificationDashboardRunDto {
  @Expose()
  scenariosSucceeded: number;

  @Expose()
  scenariosTotal: number;
}

export class CertificationQueueListDto {
  @Expose()
  @Type(() => CertificationQueueRunDto)
  rows: CertificationQueueRunDto[];

  @Expose()
  total: number;
}

export const toCertificationQueueListDto = makeSerializer<
  CertificationQueueListDto,
  CertificationQueueListDto
>(CertificationQueueListDto);
