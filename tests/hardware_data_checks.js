const assert = require('node:assert/strict');
const H = require('../app/static/js/hardware_data.js');
const L = require('../app/static/js/list_page.js');
const max = 18446744073709551615n;
assert.equal(H.integer(max.toString()), max);
assert.equal(H.integer('0'), 0n);
for (const value of ['-1','1.5','1e3','true','','18446744073709551616']) assert.throws(()=>H.integer(value));
assert.throws(()=>H.integer('0',1n));
assert.deepEqual(H.balance({lager:-3,buero:5,total:2,revision:7}),{lager:-3n,buero:5n,total:2n,revision:7});
const payload = {quantity:max,expected_revision:max,from_holder_type:null,acknowledged_warnings:['literal " key'],reason:'<img> \\ test'};
const encoded = H.encode(payload);
assert(encoded.includes('"quantity":18446744073709551615'));
assert(encoded.includes('"expected_revision":18446744073709551615'));
if (typeof JSON.rawJSON === 'function') {
    assert.deepEqual(H.parse(encoded),payload);
    assert.equal(H.parse('{"lager":-18446744073709551615}').lager,-max);
    assert.equal(H.parse('{"comment":"18446744073709551615"}').comment,max.toString());
} else {
    // Alte Engines dürfen große Zahlen ablehnen, aber niemals gerundet weiterverarbeiten.
    assert.throws(()=>H.parse(encoded),/nicht exakt/);
}
assert.deepEqual(L.sortBy([{n:10n},{n:-2n},{n:2n},{n:null},{n:-10n}],{n:x=>x.n},{key:'n',dir:'asc'}).map(x=>x.n),[-10n,-2n,2n,10n,null]);
assert.deepEqual(L.sortBy([{n:10n},{n:2},{n:null}],{n:x=>x.n},{key:'n',dir:'desc'}).map(x=>x.n),[10n,2,null]);
console.log('hardware data checks passed');
