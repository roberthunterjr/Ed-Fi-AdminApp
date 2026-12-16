import { AddScenarioCatalogIsOptional1794000000010 } from './1794000000010-AddScenarioCatalogIsOptional';
import {
  createMockQueryRunner,
  runMigrationSmokeTest,
} from '../../../test/helpers/migration-smoke-test.helper';

runMigrationSmokeTest(AddScenarioCatalogIsOptional1794000000010);

describe('AddScenarioCatalogIsOptional1794000000010 (pgsql)', () => {
  it('up adds isOptional and backfills it from enabled steps', async () => {
    const runner = createMockQueryRunner();
    await new AddScenarioCatalogIsOptional1794000000010().up(runner);
    const statements = (runner.query as jest.Mock).mock.calls.map(([sql]) => String(sql));
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain('ALTER TABLE "cert"."scenario_catalog"');
    expect(statements[0]).toContain('ADD "isOptional" boolean NOT NULL DEFAULT false');
    expect(statements[1]).toContain('UPDATE "cert"."scenario_catalog"');
    expect(statements[1]).toContain('SET "isOptional" = true');
    expect(statements[1]).toContain('WHERE EXISTS');
    expect(statements[1]).toContain('NOT EXISTS');
    expect(statements[1]).toContain('"cert"."step_catalog"');
    expect(statements[1]).toContain('"isEnabled" = true');
    expect(statements[1]).toContain('"isOptional" = false');
  });

  it('down drops only the isOptional column', async () => {
    const runner = createMockQueryRunner();
    await new AddScenarioCatalogIsOptional1794000000010().down(runner);
    const statements = (runner.query as jest.Mock).mock.calls.map(([sql]) => String(sql));
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('DROP COLUMN "isOptional"');
    expect(statements.join('\n')).not.toMatch(/DROP TABLE|DELETE FROM/);
  });
});
