import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recreates the open-run unique indexes so WITHDRAWN counts as a closed status.
 *
 * WARNING (down): turns Withdrawn runs into Rejected; their history entries keep
 * `toStatus = 'WITHDRAWN'`, which the older build renders as the raw value, and their comments
 * with decision 'WITHDRAWN' show in its Reviewer comments card.
 */
export class AddWithdrawnCertificationRunStatus1794000000009 implements MigrationInterface {
  name = 'AddWithdrawnCertificationRunStatus1794000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.dropOpenRunIndexes(queryRunner);
    await this.createOpenRunIndexes(queryRunner, ['APPROVED', 'REJECTED', 'WITHDRAWN']);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.dropOpenRunIndexes(queryRunner);
    await queryRunner.query(
      `UPDATE [cert].[certification_run] SET [status] = N'REJECTED' WHERE [status] = N'WITHDRAWN'`,
    );
    await this.createOpenRunIndexes(queryRunner, ['APPROVED', 'REJECTED']);
  }

  private async dropOpenRunIndexes(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX [UQ_cert_certification_run_open_ods] ON [cert].[certification_run]`,
    );
    await queryRunner.query(
      `DROP INDEX [UQ_cert_certification_run_open_no_ods] ON [cert].[certification_run]`,
    );
  }

  private async createOpenRunIndexes(
    queryRunner: QueryRunner,
    closedStatuses: string[],
  ): Promise<void> {
    const closed = closedStatuses.map((status) => `[status] <> N'${status}'`).join(' AND ');
    await queryRunner.query(`
      CREATE UNIQUE INDEX [UQ_cert_certification_run_open_ods]
        ON [cert].[certification_run] ([edfiTenantId], [odsId], [certificationModel])
        WHERE [odsId] IS NOT NULL AND ${closed}
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX [UQ_cert_certification_run_open_no_ods]
        ON [cert].[certification_run] ([edfiTenantId], [certificationModel])
        WHERE [odsId] IS NULL AND ${closed}
    `);
  }
}
