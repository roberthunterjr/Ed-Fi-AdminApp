import * as fs from 'fs';
import * as path from 'path';
import { ScenarioNeed } from '@edanalytics/models';

export interface ScenarioPath {
  group: string;
  choice: number;
}

export interface ScenarioStepConfig {
  optional: boolean;
  path: ScenarioPath | null;
}

export interface ScenarioConfig {
  path: ScenarioPath | null;
  needs: ScenarioNeed[];
  provides: string[];
  steps: Record<string, ScenarioStepConfig>;
}

export const EMPTY_SCENARIO_CONFIG: ScenarioConfig = {
  path: null,
  needs: [],
  provides: [],
  steps: {},
};

export class ScenarioConfigError extends Error {}

const CONFIG_FILE_NAME = 'scenario.config.json';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1;

const isScenarioPath = (value: unknown): value is ScenarioPath =>
  isRecord(value) &&
  hasOnlyKeys(value, ['group', 'choice']) &&
  typeof value.group === 'string' &&
  isPositiveInteger(value.choice);

const isNeed = (value: unknown): value is ScenarioNeed =>
  isRecord(value) &&
  hasOnlyKeys(value, ['scenario', 'vars']) &&
  typeof value.scenario === 'string' &&
  isStringArray(value.vars);

const isStepConfig = (value: unknown): value is { optional?: boolean; path?: ScenarioPath } =>
  isRecord(value) &&
  hasOnlyKeys(value, ['optional', 'path']) &&
  (value.optional === undefined || typeof value.optional === 'boolean') &&
  (value.path === undefined || isScenarioPath(value.path));

const parseConfig = (raw: unknown): ScenarioConfig | null => {
  if (
    !isRecord(raw) ||
    !hasOnlyKeys(raw, ['$schema', 'version', 'path', 'provides', 'needs', 'steps']) ||
    !isPositiveInteger(raw.version) ||
    (raw.$schema !== undefined && typeof raw.$schema !== 'string') ||
    (raw.path !== undefined && !isScenarioPath(raw.path)) ||
    (raw.provides !== undefined && !isStringArray(raw.provides)) ||
    (raw.needs !== undefined && !(Array.isArray(raw.needs) && raw.needs.every(isNeed))) ||
    (raw.steps !== undefined &&
      !(isRecord(raw.steps) && Object.values(raw.steps).every(isStepConfig)))
  ) {
    return null;
  }

  const steps = (raw.steps ?? {}) as Record<string, { optional?: boolean; path?: ScenarioPath }>;
  return {
    path: (raw.path as ScenarioPath | undefined) ?? null,
    needs: (raw.needs as ScenarioNeed[] | undefined) ?? [],
    provides: (raw.provides as string[] | undefined) ?? [],
    steps: Object.fromEntries(
      Object.entries(steps).map(([name, step]) => [
        name,
        { optional: step.optional ?? false, path: step.path ?? null },
      ]),
    ),
  };
};

export function readScenarioConfig(scenarioPath: string): ScenarioConfig {
  const filePath = path.join(scenarioPath, CONFIG_FILE_NAME);
  if (!fs.existsSync(filePath)) {
    return EMPTY_SCENARIO_CONFIG;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new ScenarioConfigError(`Invalid JSON in ${filePath}: ${(error as Error).message}`);
  }

  const config = parseConfig(raw);
  if (!config) {
    throw new ScenarioConfigError(`${filePath} does not match the scenario config schema`);
  }
  return config;
}
