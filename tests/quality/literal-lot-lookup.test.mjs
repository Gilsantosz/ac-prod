import assert from 'node:assert/strict';
import { literalLotCodePattern } from '../../src/lib/literalLotCodePattern.mjs';
const { PGlite } = await import(process.env.PGLITE_MODULE);
const db = new PGlite();
try {
  await db.exec('create table batches(id serial primary key,code text)');
  const codes = ['Lot_*%', 'A_B', 'a/b', 'a\\b', 'A.*(B)[c]|D?+^$', 'Misto', 'mISTO'];
  for (const code of codes) await db.query('insert into batches(code) values($1)',[code]);
  for (const code of codes.slice(0,-2)) {
    const result = (await db.query('select code from batches where code ~* $1',[literalLotCodePattern(` ${code.toLowerCase()} `)])).rows;
    assert.deepEqual(result,[{code}]);
  }
  assert.equal((await db.query('select code from batches where code ~* $1 limit 2',[literalLotCodePattern('MISTO')])).rows.length,2);
  assert.equal((await db.query('select code from batches where code ~* $1',[literalLotCodePattern('LOT_AB%')])).rows.length,0);
  console.log(JSON.stringify({passed:true,postgres_literal_lookup_checks:7,ambiguity_preserved:true}));
} finally { await db.close(); }
