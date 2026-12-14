import { MigrationInterface, QueryRunner } from 'typeorm';

const NON_SIS_CATALOGS_BLOCK_REVERT =
  "Can't revert CatalogCertificationType: cert.catalog_version holds non-SIS catalogs, which the previous unique index can't hold. Delete those catalogs and the runs that use them, then revert again.";

export class CatalogCertificationType1794000000008 implements MigrationInterface {
  name = 'CatalogCertificationType1794000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE [cert].[catalog_version]
        ADD [certificationType] NVARCHAR(20) NOT NULL
        CONSTRAINT [DF_cert_catalog_version_certificationType] DEFAULT 'SIS'
    `);
    await queryRunner.query(
      `DROP INDEX [UQ_cert_catalog_version_artifact_dataStandard] ON [cert].[catalog_version]`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX [UQ_cert_catalog_version_type_artifact_dataStandard]
      ON [cert].[catalog_version] ([certificationType], [artifactVersion], [dataStandardVersion])
    `);
    await queryRunner.query(`
      ALTER TABLE [cert].[scenario_catalog] ADD
        [pathGroup]  NVARCHAR(100) NULL,
        [pathChoice] INT NULL,
        [needs]      NVARCHAR(max) NULL,
        [provides]   NVARCHAR(max) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE [cert].[step_catalog] ADD
        [isOptional] bit NOT NULL CONSTRAINT [DF_cert_step_catalog_isOptional] DEFAULT 0,
        [pathGroup]  NVARCHAR(100) NULL,
        [pathChoice] INT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = await queryRunner.query(
      `SELECT COUNT(*) AS [count] FROM [cert].[catalog_version] WHERE [certificationType] <> 'SIS'`,
    );
    if (Number(count) > 0) throw new Error(NON_SIS_CATALOGS_BLOCK_REVERT);
    await queryRunner.query(
      `ALTER TABLE [cert].[step_catalog] DROP CONSTRAINT [DF_cert_step_catalog_isOptional]`,
    );
    await queryRunner.query(`
      ALTER TABLE [cert].[step_catalog]
        DROP COLUMN [pathChoice], [pathGroup], [isOptional]
    `);
    await queryRunner.query(`
      ALTER TABLE [cert].[scenario_catalog]
        DROP COLUMN [provides], [needs], [pathChoice], [pathGroup]
    `);
    await queryRunner.query(
      `DROP INDEX [UQ_cert_catalog_version_type_artifact_dataStandard] ON [cert].[catalog_version]`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX [UQ_cert_catalog_version_artifact_dataStandard]
      ON [cert].[catalog_version] ([artifactVersion], [dataStandardVersion])
    `);
    await queryRunner.query(
      `ALTER TABLE [cert].[catalog_version] DROP CONSTRAINT [DF_cert_catalog_version_certificationType]`,
    );
    await queryRunner.query(`ALTER TABLE [cert].[catalog_version] DROP COLUMN [certificationType]`);
  }
}
