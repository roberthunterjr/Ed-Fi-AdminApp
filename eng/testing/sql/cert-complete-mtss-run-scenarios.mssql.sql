-- SQL Server test/demo helper for MTSS runs (AC-666). Never run in production.
-- T-SQL twin of cert-complete-mtss-run-scenarios.pgsql.sql.
--
-- Completes one MTSS certification run the way a vendor would: every required step passes along
-- ONE path of each path group ("Associate Staff with Intervention Delivery" PATH 1 or PATH 2),
-- so "Send to Review" becomes enabled without running each step. Afterwards:
--   - the readiness bar shows "6 of 6": a path group counts as one item;
--   - the other path's scenario, and the other path's steps in "Recovery and Resubmission",
--     show "Not required";
--   - optional steps stay not run (set include_optional below to pass them too).
-- Both levels are written, so they agree the way a real run does: passed step results
-- ([cert].[scenario_step]) and completed scenarios ([cert].[certification_run_scenario]). No
-- response snapshot and no captured values are written (the API encrypts the snapshot and the
-- values come from the ODS), so executing a step after this script gets no values from other
-- scenarios.
--
-- Only runs whose model is MTSS are changed. "Every scenario" is what the API checks: enabled
-- scenarios in enabled domains of the run's catalog version.
--
-- Usage: set the run ID below (the number at the end of /certification/runs/<runId>), select
-- the Admin App database, then run the whole script in one batch (SSMS, Azure Data Studio,
-- sqlcmd...).

SET XACT_ABORT ON;
SET NOCOUNT ON;

DROP TABLE IF EXISTS #cert_demo_params;
CREATE TABLE #cert_demo_params (run_id INT NOT NULL, path_choice INT NOT NULL, include_optional BIT NOT NULL);
INSERT INTO #cert_demo_params (run_id, path_choice, include_optional)
VALUES (
  0, -- <-- [EDIT THIS] SET THE RUN ID HERE
  1, -- path to complete in every path group: 1 or 2
  0  -- 1: optional steps pass too
);

BEGIN TRANSACTION;

-- 1. The run before the change. Expect one row with model MTSS and status DRAFT or
--    CHANGES_REQUESTED. No row means the run doesn't exist or isn't MTSS: nothing is changed.
SELECT r.[certificationRunId], r.[status], r.[certificationModel], r.[catalogVersionId]
FROM [cert].[certification_run] r
JOIN #cert_demo_params p ON p.run_id = r.[certificationRunId]
WHERE r.[certificationModel] = 'MTSS';

-- 2. Every enabled scenario outside a path group, and the chosen path's scenarios, become
--    completed.
MERGE [cert].[certification_run_scenario] WITH (HOLDLOCK) AS target
USING (
  SELECT r.[certificationRunId], s.[scenarioId]
  FROM #cert_demo_params p
  JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id AND r.[certificationModel] = 'MTSS'
  JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
  JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
  WHERE s.[pathGroup] IS NULL OR s.[pathChoice] = p.path_choice
) AS source
  ON target.[certificationRunId] = source.[certificationRunId]
 AND target.[scenarioId] = source.[scenarioId]
WHEN MATCHED THEN
  UPDATE SET [status] = 'completed', [updatedAt] = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT ([certificationRunId], [scenarioId], [status], [updatedAt])
  VALUES (source.[certificationRunId], source.[scenarioId], 'completed', SYSUTCDATETIME());

-- 3. Their enabled steps pass, except the other path's steps and (by default) optional steps,
--    with errors from earlier failed runs removed. A step that already passed for real is left
--    as it ran; a step that failed for real is overwritten to passed, keeping its inputs and
--    snapshot.
MERGE [cert].[scenario_step] WITH (HOLDLOCK) AS target
USING (
  SELECT r.[certificationRunId], s.[scenarioId], st.[stepId]
  FROM #cert_demo_params p
  JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id AND r.[certificationModel] = 'MTSS'
  JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
  JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
  JOIN [cert].[step_catalog] st ON st.[scenarioId] = s.[scenarioId] AND st.[isEnabled] = 1
  WHERE (s.[pathGroup] IS NULL OR s.[pathChoice] = p.path_choice)
    AND (st.[pathGroup] IS NULL OR st.[pathChoice] = p.path_choice)
    AND (st.[isOptional] = 0 OR p.include_optional = 1)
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
--    Changes requested (normally a reviewer does this). This skips the workflow rules.
-- UPDATE r
-- SET [status] = 'CHANGES_REQUESTED', [updatedAt] = SYSUTCDATETIME()
-- FROM [cert].[certification_run] r
-- JOIN #cert_demo_params p ON p.run_id = r.[certificationRunId];

COMMIT TRANSACTION;

-- 5. Check, counted the way the readiness bar counts (a path group is one item):
--    completed_items must equal required_items for Send to Review to be enabled.
WITH run_scenarios AS (
  SELECT
    COALESCE(s.[pathGroup], CONCAT('scenario:', s.[scenarioId])) AS item,
    CASE WHEN rs.[status] = 'completed' THEN 1 ELSE 0 END AS is_completed
  FROM #cert_demo_params p
  JOIN [cert].[certification_run] r ON r.[certificationRunId] = p.run_id AND r.[certificationModel] = 'MTSS'
  JOIN [cert].[domain_catalog] d ON d.[catalogVersionId] = r.[catalogVersionId] AND d.[isEnabled] = 1
  JOIN [cert].[scenario_catalog] s ON s.[domainId] = d.[domainId] AND s.[isEnabled] = 1
  LEFT JOIN [cert].[certification_run_scenario] rs
    ON rs.[certificationRunId] = r.[certificationRunId] AND rs.[scenarioId] = s.[scenarioId]
),
items AS (
  SELECT item, MAX(is_completed) AS is_completed
  FROM run_scenarios
  GROUP BY item
)
SELECT
  (SELECT count(*) FROM items) AS required_items,
  (SELECT count(*) FROM items WHERE is_completed = 1) AS completed_items,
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
-- step errors go with their steps). Do this before switching path_choice, or both paths stay
-- completed:
--   DELETE FROM [cert].[scenario_step] WHERE [certificationRunId] = <runId>;
--   DELETE FROM [cert].[certification_run_scenario] WHERE [certificationRunId] = <runId>;
