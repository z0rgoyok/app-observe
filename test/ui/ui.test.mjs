/**
 * Generic UI helpers: waitFor/act над caller-defined Condition без bridge.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { waitFor, act, TimeoutError, AbortError, ActionFailedError } from 'app-observe/ui';

function stateCondition(stateProvider, description = 'state flag') {
  return {
    description,
    read: async () => stateProvider(),
    satisfied: (value) => value === true,
  };
}

test('waitFor: выполняет немедленную первую проверку и возвращает наблюдение', async () => {
  let state = { open: true };
  const value = await waitFor(stateCondition(() => state.open), { timeoutMs: 1000 });
  assert.equal(value, true);
  state = { open: false };
});

test('waitFor: ожидает изменения состояния (bounded polling)', async () => {
  let flag = false;
  setTimeout(() => {
    flag = true;
  }, 60);
  const value = await waitFor(stateCondition(() => flag), { timeoutMs: 2000, pollMs: 10 });
  assert.equal(value, true);
});

test('waitFor: TimeoutError по единому deadline', async () => {
  await assert.rejects(
    waitFor(stateCondition(() => false, 'never'), { timeoutMs: 150, pollMs: 20 }),
    (error) => error instanceof TimeoutError && /never/.test(error.message),
  );
});

test('waitFor: AbortSignal прерывает ожидание', async () => {
  const controller = new AbortController();
  const pending = waitFor(stateCondition(() => false, 'abortable'), {
    timeoutMs: 5000,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(pending, (error) => error instanceof AbortError);
});

test('act: action один раз; результат — свежее наблюдение + priorSatisfied', async () => {
  let open = false;
  let actionCalls = 0;
  const result = await act(
    async () => {
      actionCalls += 1;
      setTimeout(() => {
        open = true;
      }, 30);
    },
    { until: stateCondition(() => open, 'opened'), timeoutMs: 2000, pollMs: 10 },
  );
  assert.equal(result.value, true);
  assert.equal(result.priorSatisfied, false);
  assert.equal(actionCalls, 1);
});

test('act: priorSatisfied=true, когда условие выполнено до action', async () => {
  const result = await act(async () => {}, {
    until: stateCondition(() => true, 'already'),
    timeoutMs: 1000,
  });
  assert.equal(result.value, true);
  assert.equal(result.priorSatisfied, true);
});

test('act: ошибка action → ActionFailedError, ожидание не продолжается', async () => {
  await assert.rejects(
    act(
      async () => {
        throw new Error('tap boom');
      },
      { until: stateCondition(() => false, 'after'), timeoutMs: 1000 },
    ),
    (error) => error instanceof ActionFailedError && /tap boom/.test(error.message),
  );
});

test('act: deadline применяется и к action-фазе, и к ожиданию условия', async () => {
  await assert.rejects(
    act(
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      },
      { until: stateCondition(() => false, 'late'), timeoutMs: 150, pollMs: 20 },
    ),
    TimeoutError,
  );
});

test('waitFor: read, завершившийся ПОСЛЕ deadline, не принимается (нет late success)', async () => {
  const slow = {
    description: 'slow late',
    read: async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return true;
    },
    satisfied: (value) => value === true,
  };
  const startedAt = Date.now();
  await assert.rejects(waitFor(slow, { timeoutMs: 10 }), TimeoutError);
  assert.ok(Date.now() - startedAt < 1000, 'таймаут по общему бюджету, не после late read');
});

test('act: истёкший preflight не диспатчит action', async () => {
  let actions = 0;
  const slowCondition = {
    description: 'slow never',
    read: async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return false;
    },
    satisfied: (value) => value === true,
  };
  await assert.rejects(
    act(
      async () => {
        actions += 1;
      },
      { until: slowCondition, timeoutMs: 10 },
    ),
    TimeoutError,
  );
  assert.equal(actions, 0, 'истёкший preflight: action не вызывается');
});

test('act: action превышает общий deadline — TimeoutError, action не повторяется', async () => {
  let actions = 0;
  await assert.rejects(
    act(
      async () => {
        actions += 1;
        await new Promise((resolve) => setTimeout(resolve, 150));
      },
      {
        until: { description: 'never', read: async () => false, satisfied: (v) => v === true },
        timeoutMs: 20,
      },
    ),
    TimeoutError,
  );
  assert.equal(actions, 1, 'action вызван ровно один раз');
});

test('waitFor: pre-aborted signal не выполняет read', async () => {
  const controller = new AbortController();
  controller.abort();
  let reads = 0;
  await assert.rejects(
    waitFor(
      {
        description: 'aborted early',
        read: async () => {
          reads += 1;
          return false;
        },
        satisfied: (v) => v === true,
      },
      { timeoutMs: 5000, signal: controller.signal },
    ),
    (error) => error instanceof AbortError,
  );
  assert.equal(reads, 0);
});

test('waitFor: повторные вызовы read идут в рамках одного deadline (нет рестарта бюджета)', async () => {
  let reads = 0;
  const condition = {
    description: 'slow-never',
    read: async () => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return false;
    },
    satisfied: (value) => value === true,
  };
  await assert.rejects(waitFor(condition, { timeoutMs: 300, pollMs: 100 }), TimeoutError);
  assert.ok(reads >= 2, `ожидалось несколько проверок, было ${reads}`);
});
