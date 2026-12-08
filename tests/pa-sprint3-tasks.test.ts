import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { organizationMessages } from '../src/features/organization/messages';
import * as logic from '../src/features/organization/logic';
import type { ActionState } from '../src/app/actions';
import type { FunctionComponent } from 'react';

const home = '11111111-1111-4111-8111-111111111111';
const chore = '33333333-3333-4333-8333-333333333333';
const ana = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pablo = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const lucia = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

// The real Server Action with its database and router replaced by recorders.
async function actions(locale: 'es' | 'en') {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const redirects: { url: string; type?: string }[] = [];
  const exports = {} as {
    organizationAction: (
      home: string,
      op: string,
      state: ActionState,
      form: FormData,
    ) => Promise<ActionState>;
  };
  const dependencies: Record<string, unknown> = {
    'next/cache': { revalidatePath: () => {} },
    'next/navigation': {
      RedirectType: { replace: 'replace', push: 'push' },
      redirect: (url: string, type?: string) => {
        redirects.push({ url, type });
        throw new Error('NEXT_REDIRECT');
      },
      unstable_rethrow: (e: Error) => {
        if (e.message === 'NEXT_REDIRECT') throw e;
      },
    },
    '@/lib/data': {
      getMembers: async () => [ana, pablo, lucia].map((user_id) => ({ user_id, active: true })),
      requireUser: async () => ({
        db: {
          rpc: async (name: string, args: Record<string, unknown>) => {
            calls.push({ name, args });
            return { data: args.chore ?? chore, error: null };
          },
        },
      }),
    },
    '@/lib/i18n/server': { i18n: async () => ({ locale }) },
    './messages': { organizationMessages },
    './logic': logic,
  };
  const source = await readFile('src/features/organization/actions.ts', 'utf8');
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
      },
    },
  );
  return {
    run: async (form: FormData) => {
      try {
        return await exports.organizationAction(home, 'save_chore', {}, form);
      } catch (e) {
        if ((e as Error).message !== 'NEXT_REDIRECT') throw e;
        return 'redirected' as const;
      }
    },
    calls,
    redirects,
  };
}

// Values created inside the VM context have other prototypes: compare their JSON.
const same = (actual: unknown, expected: unknown) =>
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));

const choreForm = (values: Record<string, string | string[]> = {}) => {
  const form = new FormData();
  const base: Record<string, string | string[]> = {
    id: '',
    name: 'Cocina',
    description: '',
    difficulty: '3',
    recurrence: 'weekly',
    interval_count: '1',
    anchor_date: '2026-12-07',
    assignment_mode: 'automatic',
    active: 'on',
    ...values,
  };
  for (const [key, value] of Object.entries(base))
    for (const item of Array.isArray(value) ? value : [value]) form.append(key, item);
  return form;
};

test('PA 4275: empty or whitespace-only task names are rejected with the required-name message', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = organizationMessages(locale);
    const action = await actions(locale);
    for (const name of ['', '   ', '\t \n'])
      same(await action.run(choreForm({ name })), { error: t.nameRequired });
    same(action.calls, []);
    same(action.redirects, []);
  }
  assert.equal(organizationMessages('es').nameRequired, 'El nombre es obligatorio.');
});

test('PA 4274: saving closes the form by redirecting to the full task list with a notice', async () => {
  const action = await actions('es');
  assert.equal(await action.run(choreForm({ name: '  Cocina  ' })), 'redirected');
  assert.equal(action.calls[0].name, 'save_chore');
  assert.equal(action.calls[0].args.task_name, 'Cocina');
  assert.equal(action.calls[0].args.mode, 'automatic');
  same(action.redirects.at(-1), {
    url: `/homes/${home}/community?tab=tasks&view=all&saved=${chore}&savedKind=created`,
    type: 'replace',
  });
  assert.equal(await action.run(choreForm({ id: chore, name: 'Cocina a fondo' })), 'redirected');
  assert.equal(action.calls[1].args.chore, chore);
  assert.equal(
    action.redirects.at(-1)?.url,
    `/homes/${home}/community?tab=tasks&view=all&saved=${chore}&savedKind=updated`,
  );
});

test('PA 4274: an automatic task may name who goes first, stored as a rotation of every active member', async () => {
  const action = await actions('es');
  await action.run(choreForm({ first_assignee: pablo }));
  assert.equal(action.calls[0].args.mode, 'manual');
  same(action.calls[0].args.rotation, [pablo, ana, lucia]);
  // Without a choice the task stays automatic and balanced.
  await action.run(choreForm({ first_assignee: '' }));
  assert.equal(action.calls[1].args.mode, 'automatic');
  same(action.calls[1].args.rotation, []);
  // The first-turn choice only applies when creating; editing keeps the chosen mode.
  await action.run(choreForm({ id: chore, first_assignee: pablo }));
  assert.equal(action.calls[2].args.mode, 'automatic');
  // Someone who is not an active member is rejected before any SQL call.
  const outsider = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const before = action.calls.length;
  same(await action.run(choreForm({ first_assignee: outsider })), {
    error: organizationMessages('es').invalid,
  });
  same(await action.run(choreForm({ first_assignee: 'not-a-uuid' })), {
    error: organizationMessages('es').invalid,
  });
  assert.equal(action.calls.length, before);
});

test('PA 4274/4275: the new-task form offers the first-turn person only for automatic creation', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const react = await import('react');
  const { createElement } = react;
  const jsxRuntime = await import('react/jsx-runtime');
  const actionForm = await import('../src/components/action-form');
  // Load the client component without its Server Action module (server-only).
  const { outputText } = ts.transpileModule(
    await readFile('src/features/organization/chore-form.tsx', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  );
  const loaded = {} as { ChoreForm: FunctionComponent<Record<string, unknown>> };
  const deps: Record<string, unknown> = {
    react,
    'react/jsx-runtime': jsxRuntime,
    '@/components/action-form': actionForm,
    './actions': { organizationAction: async () => ({}) },
  };
  vm.runInNewContext(outputText, {
    exports: loaded,
    require: (name: string) => {
      assert.ok(name in deps, name);
      return deps[name];
    },
  });
  const { ChoreForm } = loaded;
  const members = [ana, pablo].map((user_id, i) => ({
    user_id,
    active: true,
    joined_at: '2026-01-01',
    profiles: { name: i ? 'Pablo' : 'Ana', avatar_path: null },
  }));
  for (const locale of ['es', 'en'] as const) {
    const t = organizationMessages(locale);
    const props = {
      homeId: home,
      rotations: [],
      members,
      t,
      today: '2026-12-08',
      homeTimezone: 'Europe/Madrid',
    };
    const created = renderToStaticMarkup(createElement(ChoreForm, props));
    assert.ok(created.includes('name="first_assignee"'));
    assert.ok(created.includes(t.firstAssignee));
    assert.ok(created.includes(t.firstAssigneeAuto));
    assert.ok(created.includes(`value="${pablo}">Pablo`));
    assert.ok(!created.includes(t.nameRequired));
    assert.match(created, /<input required="" maxLength="100" name="name"\/>/);
    const edited = renderToStaticMarkup(
      createElement(ChoreForm, {
        ...props,
        chore: {
          id: chore,
          home_id: home,
          name: 'Cocina',
          description: '',
          difficulty: 3,
          active: true,
          recurrence: 'weekly',
          interval_count: 1,
          anchor_date: '2026-12-07',
          assignment_mode: 'automatic',
          deadline_days: null,
          deadline_time: '20:00',
          deadline_timezone: 'Europe/Madrid',
          seed_key: null,
          awaiting_assignment: false,
          deleted_at: null,
          created_at: '',
          updated_at: '',
        },
      }),
    );
    assert.ok(!edited.includes('name="first_assignee"'));
  }
});
