export async function testSharing({ db, id, A, B, actor, other, admin, context, call, eq, ok, denied }) {
  await db.exec('RESET ROLE; SAVEPOINT sharing_cases');
  const third = id(10), inactive = id(11), deniedPage = id(12), foreign = id(13), cellHidden = id(14), legacy = id(15), noPermission = id(16);
  for (const [who, active, permissions, cells, sector] of [
    [third, true, { view_order_consultation: true }, ['A'], A],
    [inactive, false, { view_order_consultation: true }, ['A'], A],
    [deniedPage, true, { view_order_consultation: false, view_traceability: true }, ['A'], A],
    [foreign, true, { view_order_consultation: true }, ['A'], B],
    [cellHidden, true, { view_order_consultation: true }, ['B'], A],
    [legacy, true, { view_traceability: true }, ['A'], A],
    [noPermission, true, {}, ['A'], A],
  ]) {
    await db.query('INSERT INTO public.profiles(id,role,active,permissions,cells,name) VALUES($1,\'viewer\',$2,$3::jsonb,$4,$5)', [who, active, JSON.stringify(permissions), cells, `Pessoa ${who.slice(-3)}`]);
    await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)', [who, sector]);
  }
  await db.query("UPDATE public.profiles SET name=CASE id WHEN $1 THEN 'Pessoa proprietária' WHEN $2 THEN 'Pessoa destinatária' ELSE 'Administrador' END", [actor, other]);
  await context();
  const directory = await call('recipients', [], 2, 0);
  eq(directory.rows.length, 2, 'directory is paginated'); eq(directory.has_more, true, 'directory has server next flag');
  const everyPerson = (await call('recipients')).rows;
  eq(new Set(everyPerson.map(p => p.id)), new Set([other, admin, third, cellHidden, legacy]), 'only active effective page+selected-sector candidates, owner implicit');
  ok(everyPerson.every(p => Object.keys(p).sort().join(',') === 'id,name'), 'directory exposes only ID and name, no email/profile metadata');
  eq(everyPerson.some(p => p.id === actor), false, 'owner excluded from optional selection');
  const first = await call('save', [id(1000)], 50, 0, [other, other, actor]);
  eq(first.saved_count, 1, 'owner always receives own label'); eq(first.shared_count, 1, 'selected recipients dedup and owner implicit');
  eq(first.rows[0].is_owner, true, 'owner card explicit'); eq(first.rows[0].is_shared, false, 'own card not mislabeled incoming');
  eq(first.rows[0].shared_by, null, 'own card has no false sharer'); eq(first.rows[0].owner, { id: actor, name: 'Pessoa proprietária' }, 'owner provenance fresh');
  const ref = first.rows[0].id;
  await context(other);
  let rows = (await call('list')).rows;
  eq(rows.map(p => p.piece_id), [id(1000)], 'recipient receives selected piece');
  eq(rows[0].id, ref, 'one saved source reference shared without copying PDF/business data');
  eq(rows[0].is_owner, false, 'incoming card not owned'); eq(rows[0].is_shared, true, 'incoming source explicit');
  eq(rows[0].shared_by, { id: actor, name: 'Pessoa proprietária' }, 'shared-by is truthful');
  eq(rows[0].shared_by_name, 'Pessoa proprietária', 'shared-by display alias');
  await db.query('UPDATE private.saved_piece_labels_v1 SET removed_at=clock_timestamp() WHERE id=$1', [ref]);
  eq((await call('list')).rows.length, 1, 'recipient UPDATE does not alter owner reference through RLS');
  await context();
  await call('save', [id(1000)], 50, 0, [third]);
  await context(other); eq((await call('list')).rows.length, 1, 'a later save with another selection does not revoke earlier share');
  await context(third); eq((await call('list')).rows.length, 1, 'new optional recipient appended');
  await context(); await call('remove', [id(1000)]);
  eq((await call('list')).rows, [], 'owner remove hides only owner inbox');
  await context(other); eq((await call('list')).rows.length, 1, 'owner removal never deletes recipient inbox');
  eq((await call('remove', [id(1000)])).removed_count, 1, 'recipient hides own entry');
  eq((await call('list')).rows, [], 'recipient entry hidden');
  await context(third); eq((await call('list')).rows.length, 1, 'recipient removal does not affect another recipient');
  await context(); await call('save', [id(1000)], 50, 0, []);
  await context(other); eq((await call('list')).rows, [], 'owner no-selection save does not silently re-add removed recipient');
  await context(); await call('save', [id(1000)], 50, 0, [other]);
  await context(other); eq((await call('list')).rows.length, 1, 'explicit later share can re-add the same recipient reference');
  const own = await call('save', [id(1000)], 50, 0, []);
  eq(own.rows[0].is_owner, true, 'recipient can independently save its own original reference');
  eq((await call('list')).rows.length, 1, 'own plus received sources dedup to one physical piece');
  await context(admin); await call('save', [id(1000)], 50, 0, [other]);
  await context(other); eq((await call('list')).rows.length, 1, 'multiple senders still give one physical card');
  eq((await call('remove', [id(1000)])).removed_count, 1, 'remove count is physical pieces, not duplicate share refs');
  eq((await call('list')).rows, [], 'remove hides every own inbox source for this piece');
  await context(); eq((await call('list')).rows.length, 1, 'remove by recipient leaves sender reference intact');
  await context(admin); eq((await call('list')).rows.length, 1, 'remove by recipient leaves second sender intact');
  await context();
  for (const unavailable of [inactive, deniedPage, foreign, noPermission, id(99999)]) {
    const error = await denied(() => call('save', [id(1001)], 50, 0, [third, unavailable]), '42501', 'inactive/revoked/foreign/missing recipient rejects whole save');
    eq(error.message, 'SAVED_PIECE_LABELS_RECIPIENT_NOT_AVAILABLE', 'generic denial does not disclose unavailable profile details');
    ok(!(await call('list')).rows.some(p => p.piece_id === id(1001)), 'recipient failure does not partially create owner reference');
  }
  await call('save', [id(1000)], 50, 0, [other, cellHidden]);
  await context(cellHidden); eq((await call('list')).rows, [], 'sharing grants no new piece/cell RLS access');
  await context(other); eq((await call('list')).rows.length, 1, 'eligible recipient sees original piece');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [actor]);
  await context(other); eq((await call('list')).rows, [], 'owner deactivation hides owned shared metadata');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [actor]);
  await context(other); eq((await call('list')).rows.length, 1, 'owner restoration re-evaluated without cached authorization');
  await call('remove', [id(1000)]);
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [actor]);
  await context(other); eq((await call('list')).rows, [], 'removed recipient stays hidden while owner is inactive');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [actor]);
  await context(other); eq((await call('list')).rows, [], 'restoring owner never resurrects recipient-removed reference');
  await context(); await call('save', [id(1000)], 50, 0, [other]);
  await context(other); eq((await call('list')).rows.length, 1, 'only explicit selected reshare restores recipient-removed reference');

  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [other]);
  await context(other); await denied(() => call('list'), '42501', 'recipient deactivation blocks list');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=true,permissions=\'{"view_order_consultation":false}\' WHERE id=$1', [other]);
  await context(other); await denied(() => call('list'), '42501', 'recipient page permission revoked');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET permissions=\'{"view_order_consultation":true}\' WHERE id=$1', [other]);
  await db.query('DELETE FROM public.sector_profiles WHERE profile_id=$1 AND sector_id=$2', [other, A]);
  await context(other); await denied(() => call('list'), '42501', 'recipient sector revoked');
  await db.exec('RESET ROLE'); await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)', [other, A]);
  await context();
  await denied(() => call('save', [id(1000)], 50, 0, Array(21).fill(other)), '22023', 'recipient selection count hard bounded');
  await denied(() => call('save', Array.from({ length: 11 }, (_, i) => id(1000 + i)), 50, 0, Array.from({ length: 20 }, (_, i) => id(8000 + i))), '22023', 'cross-product recipient writes hard bounded before data access');
  await denied(() => call('recipients', [], 51), '22023', 'directory limit hard bounded');
  await denied(() => call('recipients', [], 50, 0, [other]), '22023', 'list action cannot smuggle target changes');
  for (const column of ['owner_id', 'recipient_id', 'sector_id', 'piece_id', 'label_id', 'created_at']) {
    await denied(() => db.query(`UPDATE private.saved_piece_label_recipients_v1 SET ${column}=${column}`), '42501', `share identity immutable: ${column}`);
  }
  await denied(() => db.query('UPDATE private.saved_piece_label_recipients_v1 SET removed_at=clock_timestamp() WHERE label_id=$1 AND recipient_id=$2', [ref, third]), '42501', 'owner cannot remove someone else inbox reference directly');
  await denied(() => db.query('INSERT INTO private.saved_piece_label_recipients_v1(label_id,owner_id,sector_id,piece_id,recipient_id) VALUES($1,$2,$3,$4,$5)', [ref, other, A, id(1000), third]), '42501', 'cannot forge another owner');
  await denied(() => db.query('INSERT INTO private.saved_piece_label_recipients_v1(label_id,owner_id,sector_id,piece_id,recipient_id) VALUES($1,$2,$3,$4,$5)', [ref, actor, B, id(1000), third]), '42501', 'cannot forge another sector');
  await context(other);
  await denied(() => db.query('INSERT INTO private.saved_piece_label_recipients_v1(label_id,owner_id,sector_id,piece_id,recipient_id) VALUES($1,$2,$3,$4,$5)', [ref, other, A, id(1000), legacy]), '23503', 'compound FK prevents relabeling a foreign label as own');
  for (const [role, claim] of [[null, 'authenticated'], ['service_role', 'authenticated'], ['authenticated', 'service_role']]) {
    await context(actor, A, role, claim);
    await denied(() => db.query('SELECT * FROM private.saved_piece_label_people_v1($1,NULL,20,0)', [A]), '42501', 'directory rejects SQL role/claim forgery');
  }
  await context(actor, A);
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [actor]);
  await context(other); await denied(() => call('save', [id(1002)], 50, 0, [actor]), '42501', 'inactive owner is not an eligible future recipient');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [actor]);
  await context(); await call('save', [id(1003)], 50, 0, [other]);
  await db.exec('RESET ROLE'); await db.query('DELETE FROM public.production_pieces WHERE id=$1', [id(1003)]);
  eq((await db.query('SELECT count(*)::int n FROM private.saved_piece_label_recipients_v1 WHERE piece_id=$1', [id(1003)])).rows[0].n, 0, 'piece cascade removes shared recipients without orphan');
  await context(); await call('save', [id(1004)], 50, 0, [third]);
  await db.exec('RESET ROLE'); await db.query('DELETE FROM public.profiles WHERE id=$1', [third]);
  eq((await db.query('SELECT count(*)::int n FROM private.saved_piece_label_recipients_v1 WHERE recipient_id=$1', [third])).rows[0].n, 0, 'recipient deletion cascades shared references only');
  await context(); ok((await call('list')).rows.some(p => p.piece_id === id(1004)), 'recipient deletion preserves owner reference');
  await db.exec('RESET ROLE; ROLLBACK TO SAVEPOINT sharing_cases; RELEASE SAVEPOINT sharing_cases');
}
