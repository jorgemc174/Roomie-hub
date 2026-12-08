import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { organizationDatabase } from './helpers/database';

// UT 381 · PA 4316/4317: persistencia del asistente aislada por piso y usuario, sin mensajes vacíos,
// sin duplicados por doble envío y propuestas que solo se ejecutan una vez.
test('UT 381: assistant conversation storage', async (t) => {
  const { db, as, home, scalar, users } = await organizationDatabase();
  const [alice, bob, cara, outside] = users;
  const flat2 = await home(3); // Alice, Bob y Cara
  const flat1 = await home(1); // solo Alice
  const post = (target: string, request: string, body: string) =>
    scalar<{ id: string; duplicate: boolean }>('select assistant_post_message($1,$2,$3) v', [
      target,
      request,
      body,
    ]);
  const reply = (target: string, question: string, body = 'Respuesta', proposal: unknown = null) =>
    scalar<string>('select assistant_save_reply($1,$2,$3,$4,$5) v', [
      target,
      question,
      body,
      'text',
      proposal === null ? null : JSON.stringify(proposal),
    ]);
  const visible = async (target?: string) =>
    (
      await db.query<{ body: string; home_id: string; user_id: string }>(
        `select body,home_id,user_id from assistant_messages ${target ? 'where home_id=$1' : ''} order by created_at,id`,
        target ? [target] : [],
      )
    ).rows;
  try {
    await t.test('PA 4316: rejects empty, whitespace-only and overlong messages', async () => {
      await as(alice);
      for (const body of ['', '   ', '\n\t  ', 'x'.repeat(1001)])
        await assert.rejects(post(flat1, randomUUID(), body), /invalid_message/);
      assert.equal((await visible()).length, 0);
    });

    await t.test('PA 4316: a double send with the same request stores one entry', async () => {
      await as(alice);
      const request = randomUUID();
      const first = await post(flat1, request, '  ¿Qué tareas hay?  ');
      const second = await post(flat1, request, '¿Qué tareas hay?');
      assert.equal(first.duplicate, false);
      assert.equal(second.duplicate, true);
      assert.equal(second.id, first.id);
      assert.equal(
        await scalar<number>("select count(*)::int v from assistant_messages where role='user'"),
        1,
      );
      assert.equal((await visible())[0].body, '¿Qué tareas hay?');
      await assert.rejects(post(flat1, request, 'otra cosa'), /idempotency_conflict/);
      // Otro envío distinto mientras la pregunta anterior espera respuesta se rechaza.
      await assert.rejects(post(flat1, randomUUID(), 'segunda'), /assistant_busy/);
      const answer = await reply(flat1, first.id, 'Tienes 2 tareas.');
      // Guardar dos veces la misma respuesta no la duplica.
      assert.equal(await reply(flat1, first.id, 'otra'), answer);
      assert.equal((await visible()).length, 2);
    });

    await t.test('PA 4317: conversations are isolated per home and per user', async () => {
      await as(alice);
      const q = await post(flat2, randomUUID(), 'Pregunta de Alice en el piso 2');
      await reply(flat2, q.id);
      assert.deepEqual(
        (await visible(flat2)).map((m) => m.body),
        ['Pregunta de Alice en el piso 2', 'Respuesta'],
      );
      assert.equal((await visible(flat1)).length, 2);
      await as(bob);
      assert.equal((await visible()).length, 0, 'Bob no ve conversaciones de Alice');
      await assert.rejects(post(flat1, randomUUID(), 'Datos del piso 1'), /unauthorized/);
      await assert.rejects(reply(flat2, q.id, 'suplantación'), /not_found/);
      const bq = await post(flat2, randomUUID(), 'Pregunta de Bob');
      await reply(flat2, bq.id);
      assert.deepEqual(
        (await visible()).map((m) => m.user_id),
        [bob, bob],
      );
      await as(outside);
      assert.equal((await visible()).length, 0);
      await assert.rejects(post(flat2, randomUUID(), 'hola'), /unauthorized/);
      await as(alice);
      assert.equal((await visible()).length, 4, 'Alice solo ve sus dos conversaciones');
    });

    await t.test('clients cannot write the table directly', async () => {
      await as(cara);
      await assert.rejects(
        db.query(
          "insert into assistant_messages(home_id,user_id,role,body,request_id) values($1,$2,'user','x',gen_random_uuid())",
          [flat2, cara],
        ),
        /permission denied/,
      );
      await as(alice);
      await assert.rejects(
        db.query("update assistant_messages set body='x'"),
        /permission denied/,
      );
      await db.exec('reset role; set role anon');
      await assert.rejects(db.query('select * from assistant_messages'), /permission denied/);
      await as(alice);
    });

    await t.test('PA 4315: proposals are claimed once, cancel closes them', async () => {
      await as(cara);
      const q = await post(flat2, randomUUID(), 'Añade pan');
      const proposal = { version: 1, operations: [{ type: 'add_shopping_items', items: ['Pan'] }] };
      const msg = await reply(flat2, q.id, 'Te propongo añadir pan.', proposal);
      assert.equal(
        await scalar<string>('select proposal_status v from assistant_messages where id=$1', [msg]),
        'pending',
      );
      await as(bob);
      assert.equal(
        await scalar('select assistant_claim_proposal($1,$2) v', [flat2, msg]),
        null,
        'Otro usuario no puede confirmar la propuesta',
      );
      await as(cara);
      assert.deepEqual(await scalar('select assistant_claim_proposal($1,$2) v', [flat2, msg]), proposal);
      assert.equal(await scalar('select assistant_claim_proposal($1,$2) v', [flat2, msg]), null);
      await assert.rejects(
        db.query("select assistant_finish_proposal($1,$2,'cancelled')", [flat2, msg]),
        /proposal_closed/,
      );
      await db.query(
        "select assistant_finish_proposal($1,$2,'confirmed',$3,'Hecho: pan añadido.')",
        [flat2, msg, JSON.stringify({ ok: true })],
      );
      await db.query(
        "select assistant_finish_proposal($1,$2,'failed',null,null)",
        [flat2, msg],
      ).then(
        () => assert.fail('no debe cerrarse dos veces'),
        (e: Error) => assert.match(e.message, /proposal_closed/),
      );
      const rows = await visible(flat2);
      assert.equal(rows.at(-1)?.body, 'Hecho: pan añadido.');

      const q2 = await post(flat2, randomUUID(), 'Propón una cena');
      const msg2 = await reply(flat2, q2.id, 'Te propongo una cena.', proposal);
      await db.query("select assistant_finish_proposal($1,$2,'cancelled')", [flat2, msg2]);
      assert.equal(
        await scalar<string>('select proposal_status v from assistant_messages where id=$1', [msg2]),
        'cancelled',
      );
      assert.equal(await scalar('select assistant_claim_proposal($1,$2) v', [flat2, msg2]), null);
    });

    await t.test('rate limit per user: 5 questions per minute', async () => {
      await as(bob);
      for (let i = 0; i < 4; i++) {
        const q = await post(flat2, randomUUID(), `Pregunta ${i}`);
        await reply(flat2, q.id);
      }
      await assert.rejects(post(flat2, randomUUID(), 'Una más'), /rate_limited/);
    });

    await t.test('former members lose access to their conversation', async () => {
      await as(cara);
      assert.ok((await visible(flat2)).length > 0);
      await db.exec('reset role');
      await db.query('update home_members set active=false,left_at=now() where home_id=$1 and user_id=$2', [
        flat2,
        cara,
      ]);
      await as(cara);
      assert.equal((await visible(flat2)).length, 0);
      await assert.rejects(post(flat2, randomUUID(), 'hola'), /unauthorized/);
    });
  } finally {
    await db.close();
  }
});
