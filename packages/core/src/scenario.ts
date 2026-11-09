import { Deadline, withinBudget } from './deadline.js';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ScenarioStage =
  | 'prepare'
  | 'action'
  | 'observe'
  | 'network'
  | 'assertion'
  | 'cleanup';

export interface ScenarioArtifact {
  readonly name: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export interface ScenarioArtifactReceipt {
  readonly id: string;
  readonly name: string;
  readonly mediaType: string;
  readonly byteLength: number;
}

export interface ScenarioArtifactStore {
  put(artifact: ScenarioArtifact): Promise<ScenarioArtifactReceipt>;
}

export interface ScenarioEvidenceRecorder {
  capture(
    name: string,
    value: unknown,
    mediaType?: string,
  ): Promise<ScenarioArtifactReceipt>;
}

export interface ScenarioContext {
  readonly runId: string;
  readonly deadline: Deadline;
  readonly signal?: AbortSignal | undefined;
  readonly evidence: ScenarioEvidenceRecorder;
}

export interface ScenarioStep {
  readonly id: string;
  readonly description: string;
  readonly stage: Exclude<ScenarioStage, 'cleanup'>;
  run(context: ScenarioContext): Promise<void>;
}

export interface ScenarioCleanupStep {
  readonly id: string;
  readonly description: string;
  run(context: ScenarioContext): Promise<void>;
}

export interface ScenarioDefinition {
  readonly id: string;
  readonly description?: string;
  readonly timeoutMs?: number;
  readonly cleanupTimeoutMs?: number;
  readonly steps: readonly ScenarioStep[];
  readonly cleanup?: readonly ScenarioCleanupStep[];
}

export interface ScenarioRunOptions {
  readonly runId?: string;
  readonly signal?: AbortSignal | undefined;
  readonly artifacts: ScenarioArtifactStore;
}

export interface ScenarioFailure {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
}

export interface ScenarioStepResult {
  readonly id: string;
  readonly description: string;
  readonly stage: ScenarioStage;
  readonly status: 'passed' | 'failed';
  readonly startedAt: string;
  readonly durationMs: number;
  readonly failure?: ScenarioFailure;
}

export interface ScenarioRunResult {
  readonly scenarioId: string;
  readonly runId: string;
  readonly status: 'passed' | 'failed';
  readonly startedAt: string;
  readonly durationMs: number;
  readonly steps: readonly ScenarioStepResult[];
  readonly summaryArtifact: ScenarioArtifactReceipt;
}

export class ScenarioRunError extends Error {
  constructor(
    message: string,
    readonly result: ScenarioRunResult,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = 'ScenarioRunError';
  }
}

export function scenarioStep(
  id: string,
  description: string,
  stage: ScenarioStep['stage'],
  run: ScenarioStep['run'],
): ScenarioStep {
  return { id, description, stage, run };
}

export function cleanupStep(
  id: string,
  description: string,
  run: ScenarioCleanupStep['run'],
): ScenarioCleanupStep {
  return { id, description, run };
}

export async function runScenario(
  definition: ScenarioDefinition,
  options: ScenarioRunOptions,
): Promise<ScenarioRunResult> {
  validateDefinition(definition);
  const runId = options.runId ?? `${definition.id}-${Date.now().toString(36)}`;
  const startedAt = new Date();
  const deadline = new Deadline({
    timeoutMs: definition.timeoutMs ?? 60_000,
    signal: options.signal,
  });
  const evidence = createEvidenceRecorder(options.artifacts, runId);
  const context: ScenarioContext = {
    runId,
    deadline,
    signal: options.signal,
    evidence,
  };
  const results: ScenarioStepResult[] = [];
  let failure: unknown;

  for (const step of definition.steps) {
    const result = await runStep(step, context, deadline);
    results.push(result);
    if (result.status === 'failed') {
      failure = new Error(result.failure?.message ?? `scenario step '${step.id}' failed`);
      break;
    }
  }

  const cleanupFailure = await runCleanup(definition, context, results);
  if (failure === undefined && cleanupFailure !== undefined) {
    failure = cleanupFailure;
  }

  const status = failure === undefined ? 'passed' : 'failed';
  const resultWithoutSummary = {
    scenarioId: definition.id,
    runId,
    status,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    steps: results,
  } as const;
  const summaryArtifact = await evidence.capture(
    'scenario-result.json',
    toJsonValue(resultWithoutSummary),
    'application/json',
  );
  const result: ScenarioRunResult = { ...resultWithoutSummary, summaryArtifact };

  if (failure !== undefined) {
    throw new ScenarioRunError(
      `scenario '${definition.id}' failed`,
      result,
      failure,
    );
  }
  return result;
}

function createEvidenceRecorder(
  store: ScenarioArtifactStore,
  runId: string,
): ScenarioEvidenceRecorder {
  let sequence = 0;
  return {
    capture: async (name, value, mediaType = 'application/octet-stream') => {
      const normalizedName = safeArtifactName(name);
      sequence += 1;
      const artifact = toArtifact(
        `${runId}/${String(sequence).padStart(3, '0')}-${normalizedName}`,
        value,
        mediaType,
      );
      return store.put(artifact);
    },
  };
}

function toArtifact(
  name: string,
  value: unknown,
  mediaType: string,
): ScenarioArtifact {
  if (typeof value === 'string') {
    return { name, mediaType, bytes: Buffer.from(value, 'utf8') };
  }
  if (value instanceof Uint8Array) {
    return { name, mediaType, bytes: Uint8Array.from(value) };
  }
  return {
    name,
    mediaType,
    bytes: Buffer.from(JSON.stringify(value, null, 2), 'utf8'),
  };
}

async function runStep(
  step: ScenarioStep,
  context: ScenarioContext,
  deadline: Deadline,
): Promise<ScenarioStepResult> {
  const startedAt = new Date();
  try {
    await withinBudget(
      deadline,
      () => step.run(context),
      `scenario step '${step.id}'`,
    );
    return resultFor(step, startedAt, 'passed');
  } catch (error) {
    return resultFor(step, startedAt, 'failed', failureOf(error));
  }
}

async function runCleanup(
  definition: ScenarioDefinition,
  context: ScenarioContext,
  results: ScenarioStepResult[],
): Promise<unknown> {
  let firstFailure: unknown;
  const deadline = new Deadline({
    timeoutMs: definition.cleanupTimeoutMs ?? 10_000,
  });
  for (const step of [...(definition.cleanup ?? [])].reverse()) {
    const startedAt = new Date();
    try {
      await withinBudget(
        deadline,
        () => step.run(context),
        `cleanup step '${step.id}'`,
      );
      results.push(resultFor({ ...step, stage: 'cleanup' }, startedAt, 'passed'));
    } catch (error) {
      results.push(resultFor({ ...step, stage: 'cleanup' }, startedAt, 'failed', failureOf(error)));
      firstFailure ??= error;
    }
  }
  return firstFailure;
}

function resultFor(
  step: ScenarioStep | ScenarioCleanupStep & { readonly stage: ScenarioStage },
  startedAt: Date,
  status: ScenarioStepResult['status'],
  failure?: ScenarioFailure,
): ScenarioStepResult {
  const base = {
    id: step.id,
    description: step.description,
    stage: step.stage,
    status,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
  } satisfies Omit<ScenarioStepResult, 'failure'>;
  return failure === undefined ? base : { ...base, failure };
}

function failureOf(error: unknown): ScenarioFailure {
  if (error instanceof Error) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    return code === undefined
      ? { name: error.name, message: error.message }
      : { name: error.name, message: error.message, code };
  }
  return { name: 'Error', message: String(error) };
}

function toJsonValue(value: unknown): JsonValue {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    throw new TypeError('scenario result is not JSON serializable');
  }
  const serialized = JSON.stringify(value);
  return JSON.parse(serialized) as JsonValue;
}

function safeArtifactName(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw new TypeError('artifact name must be a safe relative name');
  }
  return value;
}

function validateDefinition(definition: ScenarioDefinition): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(definition.id)) {
    throw new TypeError('scenario id is invalid');
  }
  const ids = [
    ...definition.steps.map((step) => step.id),
    ...(definition.cleanup ?? []).map((step) => step.id),
  ];
  if (ids.some((id) => !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))) {
    throw new TypeError('scenario step id is invalid');
  }
  if (new Set(ids).size !== ids.length) {
    throw new TypeError('scenario step ids must be unique');
  }
  if (definition.steps.length === 0) {
    throw new TypeError('scenario must contain at least one step');
  }
}
