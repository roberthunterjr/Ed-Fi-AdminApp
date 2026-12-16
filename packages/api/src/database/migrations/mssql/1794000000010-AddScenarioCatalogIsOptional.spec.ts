import { AddScenarioCatalogIsOptional1794000000010 } from './1794000000010-AddScenarioCatalogIsOptional';
import {
  createMockQueryRunner,
  runMigrationSmokeTest,
} from '../../../test/helpers/migration-smoke-test.helper';

runMigrationSmokeTest(AddScenarioCatalogIsOptional1794000000010);

describe('AddScenarioCatalogIsOptional1794000000010 (mssql)', () => {
  it('up adds isOptional with a named default and backfills it from enabled steps', async () => {
    const runner = createMockQueryRunner();
    await new AddScenarioCatalogIsOptional1794000000010().up(runner);
    const statements = (runner.query as jest.Mock).mock.calls.map(([sql]) => String(sql));
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain('[cert].[scenario_catalog]');
    expect(statements[0]).toContain('[isOptional] bit NOT NULL');
    expect(statements[0]).toContain('CONSTRAINT [DF_cert_scenario_catalog_isOptional] DEFAULT 0');
    expect(statements[1]).toContain('UPDATE [cert].[scenario_catalog]');
    expect(statements[1]).toContain('SET [isOptional] = 1');
    expect(statements[1]).toContain('WHERE EXISTS');
    expect(statements[1]).toContain('NOT EXISTS');
    expect(statements[1]).toContain('[cert].[step_catalog]');
    expect(statements[1]).toContain('[isEnabled] = 1');
    expect(statements[1]).toContain('[isOptional] = 0');
  });

  it('down drops the named default before the column', async () => {
    const runner = createMockQueryRunner();
    await new AddScenarioCatalogIsOptional1794000000010().down(runner);
    const statements = (runner.query as jest.Mock).mock.calls.map(([sql]) => String(sql));
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain('DROP CONSTRAINT [DF_cert_scenario_catalog_isOptional]');
    expect(statements[1]).toContain('DROP COLUMN [isOptional]');
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|DELETE FROM/);
  });
});
