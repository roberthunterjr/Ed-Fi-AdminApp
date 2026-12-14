// SPDX-License-Identifier: Apache-2.0
// Licensed to the Ed-Fi Alliance under one or more agreements.
// The Ed-Fi Alliance licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Direct access to the Admin App database for the certification E2E, the way
 * eng/testing/sql/cert-complete-run-scenarios.pgsql.sql is used by hand: completing every
 * scenario of a run (running each one through the UI would take too long) and flipping a run
 * status that the workflow rules would refuse (Approved and Rejected are terminal).
 *
 * Connection settings come from compose/.env — the same file that provisions the stack — with
 * same-named environment variables taking precedence. The passwords are never logged.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import mssql from 'mssql';
import { Client } from 'pg';

type DbEngine = 'pgsql' | 'mssql';

type AdminAppDbSettings = {
  engine: DbEngine;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

// The tests run from the repo root (playwright.config.ts lives there).
const ENV_FILE = resolve(process.cwd(), 'compose/.env');

const parseEnvFile = (): Record<string, string> => {
  if (!existsSync(ENV_FILE)) return {};
  const entries: Record<string, string> = {};
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    // docker compose reads an unquoted value up to a ` #` inline comment; do the same.
    entries[match[1]] = match[2].replace(/\s+#.*$/, '').trim();
  }
  return entries;
};

const setting = (entries: Record<string, string>, key: string, fallback?: string): string => {
  const value = process.env[key] ?? entries[key] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`${key} is not set: define it in compose/.env or as an environment variable`);
  }
  return value;
};

const dbSettings = (): AdminAppDbSettings => {
  const entries = parseEnvFile();
  const engine = setting(entries, 'DB_ENGINE', 'pgsql');
  const database = setting(entries, 'ADMIN_APP_DB_NAME', 'sbaa');
  if (engine === 'mssql') {
    return {
      engine,
      host: '127.0.0.1',
      port: Number(setting(entries, 'MSSQL_PORT_EXPOSED', '1433')),
      user: 'sa',
      password: setting(entries, 'MSSQL_SA_PASSWORD'),
      database,
    };
  }
  return {
    engine: 'pgsql',
    host: '127.0.0.1',
    port: Number(setting(entries, 'POSTGRES_PORT_EXPOSED', '5432')),
    user: setting(entries, 'POSTGRES_USER', 'postgres'),
    password: setting(entries, 'POSTGRES_PASSWORD'),
    database,
  };
};

/** PostgreSQL compares booleans to true; SQL Server's bit columns compare to 1. */
const TRUE_LITERAL: Record<DbEngine, string> = { pgsql: 'true', mssql: '1' };

const runStatements = async (statements: string[]): Promise<void> => {
  const config = dbSettings();
  if (config.engine === 'mssql') {
    const pool = await mssql.connect({
      server: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      options: { encrypt: true, trustServerCertificate: true },
    });
    try {
      for (const statement of statements) await pool.request().query(statement);
    } finally {
      await pool.close();
    }
    return;
  }
  const client = new Client({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
  });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
};

const toRunId = (runId: number): number => {
  if (!Number.isInteger(runId) || runId <= 0) throw new Error(`Invalid run ID: ${runId}`);
  return runId;
};

/** Every enabled scenario of the run's catalog version — what the API checks before review. */
const enabledScenariosOfRun = (isEnabled: string): string => `
  FROM cert.certification_run r
  JOIN cert.domain_catalog d
    ON d."catalogVersionId" = r."catalogVersionId" AND d."isEnabled" = ${isEnabled}
  JOIN cert.scenario_catalog s ON s."domainId" = d."domainId" AND s."isEnabled" = ${isEnabled}`;

/**
 * Marks every scenario of the run as completed, the way running every step successfully would,
 * so Send to Review becomes enabled. Both levels are written so they agree the way a real run
 * does: every enabled step gets a passed result and every scenario is completed. Results of
 * earlier real runs (including failures and their errors) are replaced.
 */
export const completeAllScenarios = async (runId: number): Promise<void> => {
  const id = toRunId(runId);
  const isEnabled = TRUE_LITERAL[dbSettings().engine];
  await runStatements([
    `DELETE FROM cert.scenario_step_error WHERE "stepRunId" IN
      (SELECT "stepRunId" FROM cert.scenario_step WHERE "certificationRunId" = ${id})`,
    `DELETE FROM cert.scenario_step WHERE "certificationRunId" = ${id}`,
    `DELETE FROM cert.certification_run_scenario WHERE "certificationRunId" = ${id}`,
    `INSERT INTO cert.certification_run_scenario
      ("certificationRunId", "scenarioId", "status", "updatedAt")
     SELECT r."certificationRunId", s."scenarioId", 'completed', CURRENT_TIMESTAMP
     ${enabledScenariosOfRun(isEnabled)}
     WHERE r."certificationRunId" = ${id}`,
    `INSERT INTO cert.scenario_step
      ("certificationRunId", "scenarioId", "stepId", "status", "inputs", "runAt", "responseStatus")
     SELECT r."certificationRunId", s."scenarioId", st."stepId", 'success', '{}', CURRENT_TIMESTAMP, 200
     ${enabledScenariosOfRun(isEnabled)}
     JOIN cert.step_catalog st ON st."scenarioId" = s."scenarioId" AND st."isEnabled" = ${isEnabled}
     WHERE r."certificationRunId" = ${id}`,
  ]);
};

const CERT_RUN_STATUSES = [
  'DRAFT',
  'READY_FOR_REVIEW',
  'IN_REVIEW',
  'CHANGES_REQUESTED',
  'READY_FOR_REVIEW_WITH_CHANGES',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export type CertRunDbStatus = (typeof CERT_RUN_STATUSES)[number];

/** Writes the run's status directly, skipping the workflow rules (CERT_RUN_TRANSITIONS). */
export const setRunStatusInDatabase = async (
  runId: number,
  status: CertRunDbStatus,
): Promise<void> => {
  const id = toRunId(runId);
  if (!CERT_RUN_STATUSES.includes(status)) throw new Error(`Invalid run status: ${status}`);
  await runStatements([
    `UPDATE cert.certification_run SET "status" = '${status}', "updatedAt" = CURRENT_TIMESTAMP
     WHERE "certificationRunId" = ${id}`,
  ]);
};
