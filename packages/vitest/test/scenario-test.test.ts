import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MemoryArtifactStore,
  runScenario,
  scenarioStep,
  type ScenarioContext,
} from '@app-observe/core';
import { DirectoryArtifactStore, attachEnvironment } from '@app-observe/vitest';

describe('Vitest scenario integration', () => {
  it('подготавливает и очищает environment вокруг шагов', async () => {
    const order: string[] = [];
    const definition = attachEnvironment({
      id: 'environment-scenario',
      steps: [
        scenarioStep('action', 'run action', 'action', () => {
          order.push('action');
          return Promise.resolve();
        }),
      ],
    }, {
      prepare: (_context: ScenarioContext) => {
        order.push('prepare');
        return Promise.resolve({ token: 'ready' });
      },
      cleanup: (resource, _context) => {
        order.push(`cleanup:${resource.token}`);
        return Promise.resolve();
      },
    });

    await runScenario(definition, {
      runId: 'run-environment',
      artifacts: new MemoryArtifactStore(),
    });
    expect(order).toEqual(['prepare', 'action', 'cleanup:ready']);
  });

  it('пишет artifacts в каталог и запрещает выход за его границы', async () => {
    const root = await mkdtemp(join(tmpdir(), 'app-observe-vitest-'));
    try {
      const store = new DirectoryArtifactStore(root);
      const receipt = await store.put({
        name: 'run-1/result.json',
        mediaType: 'application/json',
        bytes: Buffer.from('{"ok":true}', 'utf8'),
      });
      expect(receipt.name).toBe('run-1/result.json');
      expect(await readFile(join(root, 'run-1/result.json'), 'utf8')).toBe('{"ok":true}');
      await expect(store.put({
        name: '../escape.txt',
        mediaType: 'text/plain',
        bytes: Buffer.from('escape', 'utf8'),
      })).rejects.toThrow('artifact path escapes its root');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
