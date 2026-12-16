import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddScenarioCatalogIsOptional1794000000010 implements MigrationInterface {
  name = 'AddScenarioCatalogIsOptional1794000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "cert"."scenario_catalog" ADD "isOptional" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(`
      UPDATE "cert"."scenario_catalog" AS sc
      SET "isOptional" = true
      WHERE EXISTS (
          SELECT 1 FROM "cert"."step_catalog" AS s
          WHERE s."scenarioId" = sc."scenarioId" AND s."isEnabled" = true
        )
        AND NOT EXISTS (
          SELECT 1 FROM "cert"."step_catalog" AS s
          WHERE s."scenarioId" = sc."scenarioId" AND s."isEnabled" = true AND s."isOptional" = false
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "cert"."scenario_catalog" DROP COLUMN "isOptional"`);
  }
}
