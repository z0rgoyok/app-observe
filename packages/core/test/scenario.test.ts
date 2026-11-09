import { describe, expect, it } from 'vitest';
import {
  MemoryArtifactStore,
  ScenarioRunError,
  cleanupStep,
  runScenario,
  scenarioStep,
  type ScenarioRunResult,
} from '@app-observe/core';

describe('scenario runner', () => {
  it('выполняет шаги, сохраняет evidence и очищает ресурсы в обратном порядке', async () => {
    const store = new MemoryArtifactStore();
    const order: string[] = [];
    const result = await runScenario({
      id: 'scenario-success',
      timeoutMs: 2_000,
      steps: [
        scenarioStep('prepare', 'prepare environment', 'prepare', async (context) => {
          order.push('prepare');
          await context.evidence.capture('prepare.txt', 'ready');
        }),
        scenarioStep('action', 'perform action', 'action', () => {
          order.push('action');
          return Promise.resolve();
        }),
        scenarioStep('assert', 'verify result', 'assertion', () => {
          order.push('assert');
          return Promise.resolve();
        }),
      ],
      cleanup: [
        cleanupStep('cleanup-a', 'first cleanup', () => {
          order.push('cleanup-a');
          return Promise.resolve();
        }),
        cleanupStep('cleanup-b', 'second cleanup', () => {
          order.push('cleanup-b');
          return Promise.resolve();
        }),
      ],
    }, { runId: 'run-success', artifacts: store });

    expect(result.status).toBe('passed');
    expect(order).toEqual(['prepare', 'action', 'assert', 'cleanup-b', 'cleanup-a']);
    expect(result.steps.map((step) => step.stage)).toEqual([
      'prepare',
      'action',
      'assertion',
      'cleanup',
      'cleanup',
    ]);
    expect(store.list().map((entry) => entry.name)).toEqual([
      'run-success/001-prepare.txt',
      'run-success/002-scenario-result.json',
    ]);
    expect(parseSummary(result, store)).toMatchObject({ status: 'passed', runId: 'run-success' });
  });

  it('останавливает сценарий после ошибки, но выполняет cleanup и сохраняет отчёт', async () => {
    const store = new MemoryArtifactStore();
    let cleaned = false;
    let failure: ScenarioRunError | undefined;
    try {
      await runScenario({
        id: 'scenario-failure',
        timeoutMs: 2_000,
        steps: [
          scenarioStep('action', 'perform action', 'action', () => {
            return Promise.reject(new Error('action failed'));
          }),
          scenarioStep('never', 'must not run', 'assertion', () => {
            return Promise.reject(new Error('unexpected step'));
          }),
        ],
        cleanup: [
          cleanupStep('cleanup', 'release environment', () => {
            cleaned = true;
            return Promise.resolve();
          }),
        ],
      }, { runId: 'run-failure', artifacts: store });
    } catch (error) {
      expect(error).toBeInstanceOf(ScenarioRunError);
      failure = error as ScenarioRunError;
    }

    expect(cleaned).toBe(true);
    expect(failure?.result.status).toBe('failed');
    expect(failure?.result.steps.map((step) => step.id)).toEqual(['action', 'cleanup']);
    expect(failure?.result.steps[0]?.failure?.message).toBe('action failed');
    expect(parseSummary(failure?.result, store)).toMatchObject({ status: 'failed' });
  });
});

describe('scenario validation', () => {
  it('отклоняет повторяющиеся идентификаторы шагов до выполнения', async () => {
    const store = new MemoryArtifactStore();
    await expect(runScenario({
      id: 'duplicate-steps',
      steps: [
        scenarioStep('same', 'first', 'action', () => Promise.resolve()),
        scenarioStep('same', 'second', 'assertion', () => Promise.resolve()),
      ],
    }, { artifacts: store })).rejects.toThrow('scenario step ids must be unique');
    expect(store.list()).toEqual([]);
  });
});

function parseSummary(result: ScenarioRunResult | undefined, store: MemoryArtifactStore): unknown {
  if (result === undefined) return null;
  const entry = store.list().find((artifact) => artifact.id === result.summaryArtifact.id);
  if (entry === undefined) throw new Error('summary artifact is missing');
  return JSON.parse(new TextDecoder().decode(entry.bytes)) as unknown;
}
