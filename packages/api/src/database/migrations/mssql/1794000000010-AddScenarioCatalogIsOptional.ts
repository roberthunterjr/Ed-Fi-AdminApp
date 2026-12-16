import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddScenarioCatalogIsOptional1794000000010 implements MigrationInterface {
  name = 'AddScenarioCatalogIsOptional1794000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE [cert].[scenario_catalog] ADD
        [isOptional] bit NOT NULL CONSTRAINT [DF_cert_scenario_catalog_isOptional] DEFAULT 0
    `);
    await queryRunner.query(`
      UPDATE [cert].[scenario_catalog]
      SET [isOptional] = 1
      WHERE EXISTS (
          SELECT 1 FROM [cert].[step_catalog] AS s
          WHERE s.[scenarioId] = [cert].[scenario_catalog].[scenarioId] AND s.[isEnabled] = 1
        )
        AND NOT EXISTS (
          SELECT 1 FROM [cert].[step_catalog] AS s
          WHERE s.[scenarioId] = [cert].[scenario_catalog].[scenarioId]
            AND s.[isEnabled] = 1 AND s.[isOptional] = 0
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE [cert].[scenario_catalog] DROP CONSTRAINT [DF_cert_scenario_catalog_isOptional]`,
    );
    await queryRunner.query(`ALTER TABLE [cert].[scenario_catalog] DROP COLUMN [isOptional]`);
  }
}
