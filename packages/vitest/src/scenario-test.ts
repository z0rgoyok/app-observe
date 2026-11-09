import {
  runScenario,
  scenarioStep,
  cleanupStep,
  type ScenarioArtifactStore,
  type ScenarioContext,
  type ScenarioDefinition,
  type ScenarioRunResult,
  type ScenarioStep,
} from '@app-observe/core';

export interface ScenarioTestRegistrar {
  (name: string, test: () => Promise<void>): void;
}

export interface ScenarioTestOptions {
  readonly runId?: string;
  readonly artifacts: ScenarioArtifactStore | (() => ScenarioArtifactStore | Promise<ScenarioArtifactStore>);
}

export interface ScenarioEnvironment<T> {
  prepare(context: ScenarioContext): Promise<T>;
  cleanup(resource: T, context: ScenarioContext): Promise<void>;
}

export function attachEnvironment<T>(
  definition: ScenarioDefinition,
  environment: ScenarioEnvironment<T>,
): ScenarioDefinition {
  let resource: T | undefined;
  const prepare = scenarioStep(
    'environment.prepare',
    'Prepare scenario environment',
    'prepare',
    async (context) => {
      resource = await environment.prepare(context);
    },
  );
  const cleanup = cleanupStep(
    'environment.cleanup',
    'Clean scenario environment',
    async (context) => {
      if (resource !== undefined) await environment.cleanup(resource, context);
    },
  );
  return {
    ...definition,
    steps: [prepare, ...definition.steps],
    cleanup: [cleanup, ...(definition.cleanup ?? [])],
  };
}

export function createScenarioTest(
  register: ScenarioTestRegistrar,
  defaultOptions: Pick<ScenarioTestOptions, 'artifacts'>,
): (
  name: string,
  definition: ScenarioDefinition,
  options?: Omit<ScenarioTestOptions, 'artifacts'> & { artifacts?: ScenarioArtifactStore },
) => void {
  return (name, definition, options = {}) => {
    register(name, async () => {
      const artifacts = options.artifacts ?? await resolveArtifacts(defaultOptions.artifacts);
      await runScenario(definition, {
        artifacts,
        ...(options.runId === undefined ? {} : { runId: options.runId }),
      });
    });
  };
}

export async function runObservedScenario(
  definition: ScenarioDefinition,
  artifacts: ScenarioArtifactStore,
  runId?: string,
): Promise<ScenarioRunResult> {
  return runScenario(definition, {
    artifacts,
    ...(runId === undefined ? {} : { runId }),
  });
}

export function requiredStep(
  id: string,
  description: string,
  run: ScenarioStep['run'],
): ScenarioStep {
  return scenarioStep(id, description, 'assertion', run);
}

async function resolveArtifacts(
  artifacts: ScenarioTestOptions['artifacts'],
): Promise<ScenarioArtifactStore> {
  return typeof artifacts === 'function' ? artifacts() : artifacts;
}
