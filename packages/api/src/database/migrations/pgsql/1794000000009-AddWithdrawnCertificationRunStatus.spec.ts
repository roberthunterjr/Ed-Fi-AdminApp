import { AddWithdrawnCertificationRunStatus1794000000009 } from './1794000000009-AddWithdrawnCertificationRunStatus';
import {
  createMockQueryRunner,
  runMigrationSmokeTest,
} from '../../../test/helpers/migration-smoke-test.helper';

runMigrationSmokeTest(AddWithdrawnCertificationRunStatus1794000000009);

describe('AddWithdrawnCertificationRunStatus1794000000009 (pgsql)', () => {
  it.each(['up', 'down'] as const)(
    '%s rebuilds both open-run indexes without deleting runs',
    async (direction) => {
      const runner = createMockQueryRunner();
      await new AddWithdrawnCertificationRunStatus1794000000009()[direction](runner);
      const statements = (runner.query as jest.Mock).mock.calls.map(([sql]) => String(sql));
      const up = direction === 'up';
      expect(statements).toHaveLength(up ? 4 : 5);
      expect(statements[0]).toContain('DROP INDEX "cert"."UQ_cert_certification_run_open_ods"');
      expect(statements[1]).toContain('DROP INDEX "cert"."UQ_cert_certification_run_open_no_ods"');
      if (!up) {
        expect(statements[2]).toContain(`SET "status" = 'REJECTED' WHERE "status" = 'WITHDRAWN'`);
      }
      const creates = statements.slice(up ? 2 : 3);
      expect(creates[0]).toContain(
        'ON "cert"."certification_run" ("edfiTenantId", "odsId", "certificationModel")',
      );
      expect(creates[0]).toContain('"odsId" IS NOT NULL');
      expect(creates[1]).toContain(
        'ON "cert"."certification_run" ("edfiTenantId", "certificationModel")',
      );
      expect(creates[1]).toContain('"odsId" IS NULL');
      for (const index of creates) {
        expect(index).toContain('CREATE UNIQUE INDEX');
        if (up) {
          expect(index).toContain(`"status" NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN')`);
        } else {
          expect(index).toContain(`"status" NOT IN ('APPROVED', 'REJECTED')`);
          expect(index).not.toContain('WITHDRAWN');
        }
      }
      expect(statements.join('\n')).not.toMatch(/DROP TABLE|DELETE FROM/);
    },
  );
});
