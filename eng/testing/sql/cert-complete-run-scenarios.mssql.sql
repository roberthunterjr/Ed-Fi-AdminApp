-- SQL Server test/demo helper for Send to Review. Never run in production.
-- T-SQL twin of cert-complete-run-scenarios.pgsql.sql.
--
-- Marks every scenario of one certification run as completed, the way running every step
-- successfully would, so "Send to Review" button becomes enabled without running each scenario.
-- Both levels are written, so they agree the way a real run does: every enabled step gets a
-- passed result ([cert].[scenario_step]) and every scenario is completed ([cert].[certification_run_scenario]).
-- No response snapshot is written (the API encrypts it), so a step's response details show none.
--
-- "Every scenario" is what the API checks: enabled scenarios in enabled domains of the run's
-- catalog version.
--
-- Usage: set the run ID below (the number at the end of /certification/runs/<runId>), select
-- the Admin App database, then run the whole script in one batch (SSMS, Azure Data Studio,
-- sqlcmd...).

SET XACT_ABORT ON;
SET NOCOUNT ON;

DROP TABLE IF EXISTS #cert_demo_params;
CREATE TABLE #cert_demo_params (run_id INT NOT NULL);
INSERT INTO #cert_demo_params (run_id)
VALUES (0); -- <-- [EDIT THIS] SET THE RUN ID HERE

BEGIN TRANSACTION;

-- 1. The run before the change. Expect one row with status DRAFT or CHANGES_REQUESTED.
SELECT r.[certificationRunId], r.[status], r.[certificationModel], r.[catalogVersionId]
FROM [cert].[certification_run] r
JOIN #cert_demo_params p ON p.run_id = r.[certificationRunId];

-- 2. Every enabled scenario of the run's catalog version becomes completed.
MERGE [cert].[certification_run_scenario] WITH (HOLDLOCK) AS target
USING (
  SELECT r.[certificationRunId], s.[scenarioId]
  FROM #cert_demo_params p
  JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id
  JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
  JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
) AS source
  ON target.[certificationRunId] = source.[certificationRunId]
 AND target.[scenarioId] = source.[scenarioId]
WHEN MATCHED THEN
  UPDATE SET [status] = 'completed', [updatedAt] = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT ([certificationRunId], [scenarioId], [status], [updatedAt])
  VALUES (source.[certificationRunId], source.[scenarioId], 'completed', SYSUTCDATETIME());

-- 3. Every enabled step of those scenarios passes, with errors from earlier failed runs removed.
--    A step that already passed for real is left as it ran (time, response code, snapshot);
--    a step that failed for real is overwritten to passed, keeping its inputs and snapshot.
MERGE [cert].[scenario_step] WITH (HOLDLOCK) AS target
USING (
  SELECT r.[certificationRunId], s.[scenarioId], st.[stepId]
  FROM #cert_demo_params p
  JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id
  JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
  JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
  JOIN [cert].[step_catalog] st ON st.[scenarioId] = s.[scenarioId] AND st.[isEnabled] = 1
) AS source
  ON target.[certificationRunId] = source.[certificationRunId]
 AND target.[stepId] = source.[stepId]
WHEN MATCHED AND target.[status] <> 'success' THEN
  UPDATE SET [status] = 'success', [runAt] = SYSUTCDATETIME(), [responseStatus] = 200
WHEN NOT MATCHED THEN
  INSERT ([certificationRunId], [scenarioId], [stepId], [status], [inputs], [runAt], [responseStatus])
  VALUES (source.[certificationRunId], source.[scenarioId], source.[stepId], 'success', '{}',
          SYSUTCDATETIME(), 200);

DELETE e
FROM [cert].[scenario_step_error] e
JOIN [cert].[scenario_step] ss ON ss.[stepRunId] = e.[stepRunId]
JOIN #cert_demo_params p ON p.run_id = ss.[certificationRunId]
WHERE ss.[status] = 'success';

-- 4. OPTIONAL: demo "Send it again after changes were requested". Uncomment to put the run in
--    Changes requested (normally a reviewer does this, AC-660). This skips the workflow rules.
-- UPDATE r
-- SET [status] = 'CHANGES_REQUESTED', [updatedAt] = SYSUTCDATETIME()
-- FROM [cert].[certification_run] r
-- JOIN #cert_demo_params p ON p.run_id = r.[certificationRunId];

COMMIT TRANSACTION;

-- 5. Check: completed must equal enabled for Send to Review to be enabled.
SELECT
  (SELECT count(*)
   FROM #cert_demo_params p
   JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id
   JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
   JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1) AS enabled_scenarios,
  (SELECT count(*)
   FROM #cert_demo_params p
   JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id
   JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
   JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
   JOIN [cert].[certification_run_scenario] rs
     ON rs.[certificationRunId] = r.[certificationRunId]
    AND rs.[scenarioId] = s.[scenarioId]
    AND rs.[status] = 'completed') AS completed_scenarios,
  (SELECT r.[status]
   FROM [cert].[certification_run] r
   JOIN #cert_demo_params p ON p.run_id = r.[certificationRunId]) AS run_status;

-- Other handy statements (replace <runId>):
--
-- Make one scenario fail again, to see Send to Review disable:
--   UPDATE [cert].[certification_run_scenario] SET [status] = 'failed', [updatedAt] = SYSUTCDATETIME()
--   WHERE [certificationRunId] = <runId>
--     AND [scenarioId] = (SELECT min([scenarioId]) FROM [cert].[certification_run_scenario]
--                         WHERE [certificationRunId] = <runId>);
--
-- Put a sent run back to Draft to repeat the demo (skips the workflow rules):
--   UPDATE [cert].[certification_run] SET [status] = 'DRAFT', [updatedAt] = SYSUTCDATETIME()
--   WHERE [certificationRunId] = <runId>;
--
-- Undo this script (removes every scenario and step result of the run, including real ones;
-- step errors go with their steps):
--   DELETE FROM [cert].[scenario_step] WHERE [certificationRunId] = <runId>;
--   DELETE FROM [cert].[certification_run_scenario] WHERE [certificationRunId] = <runId>;
