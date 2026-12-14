import 'reflect-metadata';
import { QueryRunner } from 'typeorm';
import { CatalogCertificationType1794000000008 } from './1794000000008-CatalogCertificationType';
import { runMigrationSmokeTest } from '../../../test/helpers/migration-smoke-test.helper';

runMigrationSmokeTest(CatalogCertificationType1794000000008);

const run = async (direction: 'up' | 'down') => {
  const query = jest.fn(async (sql: string) =>
    sql.includes('SELECT COUNT') ? [{ count: 0 }] : undefined,
  );
  await new CatalogCertificationType1794000000008()[direction]({
    query,
  } as unknown as QueryRunner);
  return query.mock.calls.map(([sql]) => sql as string);
};

const indexOf = (sql: string[], ...parts: string[]) =>
  sql.findIndex((s) => parts.every((p) => s.includes(p)));

describe('CatalogCertificationType1794000000008 (mssql)', () => {
  it('up adds certificationType defaulting to SIS', async () => {
    const sql = await run('up');
    const add = sql.find((s) => s.includes('certificationType') && s.includes('ADD'));
    expect(add).toContain("DEFAULT 'SIS'");
    expect(add).toContain('NOT NULL');
  });

  it('up replaces the unique index with one that includes certificationType', async () => {
    const sql = await run('up');
    const drop = indexOf(sql, 'DROP INDEX', 'UQ_cert_catalog_version_artifact_dataStandard');
    const create = sql.findIndex(
      (s) =>
        s.includes('CREATE UNIQUE INDEX') &&
        s.includes('UQ_cert_catalog_version_type_artifact_dataStandard') &&
        /certificationType.+artifactVersion.+dataStandardVersion/s.test(s),
    );
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(drop);
  });

  it('up adds the scenario and step config columns', async () => {
    const sql = await run('up');
    const scenario = sql.find((s) => s.includes('scenario_catalog') && s.includes('ADD'));
    for (const column of ['pathGroup', 'pathChoice', 'needs', 'provides']) {
      expect(scenario).toContain(column);
    }
    const step = sql.find((s) => s.includes('step_catalog') && s.includes('ADD'));
    for (const column of ['isOptional', 'pathGroup', 'pathChoice']) {
      expect(step).toContain(column);
    }
  });

  it('down refuses before changing anything while non-SIS catalogs exist', async () => {
    const query = jest.fn(async (sql: string) =>
      sql.includes('SELECT COUNT') ? [{ count: '2' }] : undefined,
    );
    await expect(
      new CatalogCertificationType1794000000008().down({ query } as unknown as QueryRunner),
    ).rejects.toThrow('non-SIS catalogs');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('down reverses each change and restores the old index', async () => {
    const sql = await run('down');
    const stepDrop = sql.find((s) => s.includes('step_catalog') && s.includes('DROP COLUMN'));
    for (const column of ['isOptional', 'pathGroup', 'pathChoice']) {
      expect(stepDrop).toContain(column);
    }
    const scenarioDrop = sql.find(
      (s) => s.includes('scenario_catalog') && s.includes('DROP COLUMN'),
    );
    for (const column of ['pathGroup', 'pathChoice', 'needs', 'provides']) {
      expect(scenarioDrop).toContain(column);
    }
    const dropNew = indexOf(
      sql,
      'DROP INDEX',
      'UQ_cert_catalog_version_type_artifact_dataStandard',
    );
    const createOld = sql.findIndex(
      (s) =>
        s.includes('CREATE UNIQUE INDEX') &&
        s.includes('UQ_cert_catalog_version_artifact_dataStandard'),
    );
    const dropColumn = sql.findIndex(
      (s) =>
        s.includes('catalog_version') &&
        s.includes('DROP COLUMN') &&
        s.includes('certificationType'),
    );
    expect(dropNew).toBeGreaterThanOrEqual(0);
    expect(createOld).toBeGreaterThan(dropNew);
    expect(dropColumn).toBeGreaterThan(createOld);
  });

  it('names the default constraints in up and drops them in down', async () => {
    const up = (await run('up')).join('\n');
    const down = (await run('down')).join('\n');
    for (const name of [
      'DF_cert_catalog_version_certificationType',
      'DF_cert_step_catalog_isOptional',
    ]) {
      expect(up).toContain(name);
      expect(down).toContain(`DROP CONSTRAINT [${name}]`);
    }
  });
});
