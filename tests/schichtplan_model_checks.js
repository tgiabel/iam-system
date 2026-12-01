const assert = require('assert');
const path = require('path');

const model = require(path.join(__dirname, '..', 'app', 'static', 'js', 'reports', 'schichtplan_model.js'));

const block = (start, end, label) => ({start, end, label});
const shift = (...blocks) => ({start: blocks[0].start, end: blocks[blocks.length - 1].end, blocks});
const person = (id, extra = {}) => ({
    person_id: id, pnr: null, wfm_ids: [], user_id: null, name: null, display_name: id, shifts: [], ...extra,
});

// ---------- Kalender ----------
assert.strictEqual(model.mondayFor('2026-12-01'), '2026-11-30');
assert.strictEqual(model.mondayFor('2026-12-06'), '2026-11-30');
assert.strictEqual(model.mondayFor('2026-12-07'), '2026-12-07');
assert.strictEqual(model.mondayFor('2026-02-30'), null);
assert.strictEqual(model.addDays('2026-12-28', 7), '2027-01-04');
assert.deepStrictEqual(model.isoWeek('2026-12-28'), {year: 2026, week: 53});
assert.deepStrictEqual(model.isoWeek('2027-01-04'), {year: 2027, week: 1});
assert.strictEqual(model.formatWeek('2026-11-30'), 'KW 49 · 30.11.–06.12.2026');

// ---------- URL: Woche und exakte Personenfilter ----------
assert.deepStrictEqual(model.readUrl(''), {week: null, persons: []});
assert.deepStrictEqual(model.readUrl('?week_start=2026-12-07&person=pnr%3A00123&person=wfm%3A42&person=pnr%3A00123'),
    {week: '2026-12-07', persons: ['pnr:00123', 'wfm:42']});
assert.deepStrictEqual(model.readUrl('?person=pnr:00123').persons, ['pnr:00123']);
assert.deepStrictEqual(model.readUrl('?person=').persons, [''], 'leerer Filter bleibt Filter, keine Gesamtansicht');
assert.strictEqual(model.writeUrl('2026-11-30', [], '2026-11-30'), '');
assert.strictEqual(model.writeUrl('2026-12-07', ['pnr:00123', 'wfm:42'], '2026-11-30'),
    '?week_start=2026-12-07&person=pnr%3A00123&person=wfm%3A42');
assert.deepStrictEqual(model.readUrl(model.writeUrl('2026-12-07', ['pnr:00123'], '2026-11-30')),
    {week: '2026-12-07', persons: ['pnr:00123']}, 'PNR mit führenden Nullen übersteht den Rundweg');
assert.strictEqual(model.apiQuery(['pnr:00123', 'pnr:123']), 'person=pnr%3A00123&person=pnr%3A123');

// ---------- Wochenbereich: nie zurück, nur bis zur Freigabe ----------
const range = model.weekRange('2026-12-01', '2026-12-20');
assert.deepStrictEqual(range, {first: '2026-11-30', last: '2026-12-14'});
assert.strictEqual(model.weekStatus('2026-11-30', range), 'ok');
assert.strictEqual(model.weekStatus('2026-12-14', range), 'ok');
assert.strictEqual(model.weekStatus('2026-11-23', range), 'past');
assert.strictEqual(model.weekStatus('2026-12-21', range), 'unreleased');
assert.strictEqual(model.weekStatus('2026-12-08', range), 'invalid', 'kein Montag');
assert.strictEqual(model.weekStatus('morgen', range), 'invalid');
assert.strictEqual(model.shiftWeek('2026-11-30', -1, range), null);
assert.strictEqual(model.shiftWeek('2026-11-30', 1, range), '2026-12-07');
assert.strictEqual(model.shiftWeek('2026-12-14', 1, range), null);
assert.deepStrictEqual(model.weekRange('2026-12-01', '2026-11-28'), {first: '2026-11-30', last: '2026-11-30'},
    'abgelaufene Freigabe: nur die aktuelle Woche');
assert.strictEqual(model.dayState('2026-11-30', '2026-12-01', '2026-12-20'), 'past');
assert.strictEqual(model.dayState('2026-12-01', '2026-12-01', '2026-12-20'), 'open');
assert.strictEqual(model.dayState('2026-12-20', '2026-12-01', '2026-12-20'), 'open');
assert.strictEqual(model.dayState('2026-12-21', '2026-12-01', '2026-12-20'), 'unreleased');

// ---------- Nachtdienst mit mehreren Tätigkeiten über Mitternacht ----------
const night = shift(
    block('2026-12-02T22:00:00', '2026-12-03T00:00:00', 'Schulung'),
    block('2026-12-03T00:00:00', '2026-12-03T02:00:00', 'Schulung'),
    block('2026-12-03T02:00:00', '2026-12-03T06:00:00', '1042'),
);
const parts = model.splitShift(night);
assert.deepStrictEqual(parts.map(part => [part.date, part.continuesFrom, part.continuesTo]),
    [['2026-12-02', false, true], ['2026-12-03', true, false]]);
assert.deepStrictEqual(parts[0].items.map(model.formatItem), ['22:00–24:00']);
assert.deepStrictEqual(parts[1].items.map(item => `${model.formatItem(item)} ${item.label}`),
    ['00:00–02:00 Schulung', '02:00–06:00 1042']);
assert.strictEqual(parts[1].shiftStart, '2026-12-02T22:00:00', 'Originalbeginn bleibt Kontext');
assert.strictEqual(model.formatLocal(parts[1].shiftStart), 'Mi 02.12. 22:00');
const minutes = items => items.reduce((sum, item) => sum + item.to - item.from, 0);
assert.strictEqual(parts.reduce((sum, part) => sum + minutes(part.items), 0), 8 * 60, 'keine Minute verloren');
assert.strictEqual(parts.reduce((sum, part) => sum + part.items.length, 0), 3, 'kein Block verloren');

// Ein Block, der selbst über Mitternacht läuft, erscheint an beiden Tagen als Teil desselben Blocks.
const crossing = model.splitShift(shift(block('2026-12-05T20:00:00', '2026-12-06T04:00:00', 'Beratung')));
assert.deepStrictEqual(crossing.map(part => part.items.map(model.formatItem)), [['20:00–24:00'], ['00:00–04:00']]);
assert.strictEqual(crossing[0].items[0].block, crossing[1].items[0].block);

// Über den Wochenwechsel: Sonntag zeigt den Anfang (→), der Montag der Folgewoche den Rest (←).
const sunday = person('pnr:00123', {shifts: [shift(
    block('2026-12-06T22:00:00', '2026-12-07T00:00:00', 'Nacht'),
    block('2026-12-07T00:00:00', '2026-12-07T06:00:00', 'Nacht 2'),
)]});
const weekA = model.personWeek(sunday, '2026-11-30');
const weekB = model.personWeek(sunday, '2026-12-07');
assert.strictEqual(weekA['2026-12-06'].length, 1);
assert.strictEqual(weekA['2026-12-06'][0].continuesTo, true);
assert.strictEqual(weekB['2026-12-07'][0].continuesFrom, true);
assert.deepStrictEqual(weekB['2026-12-07'][0].items.map(item => item.label), ['Nacht 2']);
assert.strictEqual(model.hasPlanInWeek(sunday, '2026-11-30'), true);
assert.strictEqual(model.hasPlanInWeek(sunday, '2026-12-14'), false);

// Mehrere Dienste an einem Tag bleiben getrennt und chronologisch; Überschneidungen werden nicht repariert.
const busy = person('pnr:7', {shifts: [
    shift(block('2026-12-01T13:00:00', '2026-12-01T17:00:00', 'Spät')),
    shift(block('2026-12-01T06:00:00', '2026-12-01T10:00:00', 'Früh')),
    shift(block('2026-12-01T09:00:00', '2026-12-01T11:00:00', 'Überlappend')),
]});
assert.deepStrictEqual(model.personWeek(busy, '2026-11-30')['2026-12-01'].map(part => part.items[0].label),
    ['Früh', 'Überlappend', 'Spät']);

// Zeitumstellung: Wandzeiten bleiben unverändert, unabhängig von TZ des Prozesses.
const dst = model.splitShift(shift(block('2027-03-28T01:00:00', '2027-03-28T05:00:00', 'Umstellung')));
assert.deepStrictEqual(dst.map(part => [part.date, model.formatItem(part.items[0])]), [['2027-03-28', '01:00–05:00']]);

// ---------- Pins, Suche, Filter ----------
const ada = person('pnr:00123', {display_name: 'Ada Beispiel', pnr: '00123', wfm_ids: [10],
    shifts: [shift(block('2026-12-01T06:00:00', '2026-12-01T14:00:00', 'Beratung'))]});
const bert = person('pnr:00456', {display_name: 'Bert Muster', pnr: '00456', wfm_ids: [11],
    shifts: [shift(block('2026-12-09T06:00:00', '2026-12-09T14:00:00', 'Beratung'))]});
const cora = person('wfm:42', {display_name: 'WFM 42', wfm_ids: [42],
    shifts: [shift(block('2026-12-02T06:00:00', '2026-12-02T14:00:00', 'Chat'))]});
const all = [ada, bert, cora];
const ids = rows => rows.map(row => `${row.pinned ? '*' : ''}${row.person.person_id}`);

assert.deepStrictEqual(ids(model.orderRows(all, {weekStart: '2026-11-30'})), ['pnr:00123', 'wfm:42'],
    'ohne Suche nur Personen mit Planung in der Woche');
let pins = model.togglePin([], 'wfm:42');
pins = model.togglePin(pins, 'pnr:00456');
assert.deepStrictEqual(ids(model.orderRows(all, {pins, weekStart: '2026-11-30'})),
    ['*wfm:42', '*pnr:00456', 'pnr:00123'], 'Pins oben in Pin-Reihenfolge, auch ohne Planung');
assert.deepStrictEqual(ids(model.orderRows(all, {pins, weekStart: '2026-12-07'})),
    ['*wfm:42', '*pnr:00456'], 'Pins bleiben beim Wochenwechsel');
assert.deepStrictEqual(ids(model.orderRows(all, {pins, term: 'muster', weekStart: '2026-11-30'})),
    ['*wfm:42', '*pnr:00456'], 'Suchtreffer, die schon gepinnt sind, erscheinen nicht doppelt');
assert.deepStrictEqual(ids(model.orderRows(all, {pins: ['wfm:42'], term: '00456', weekStart: '2026-11-30'})),
    ['*wfm:42', 'pnr:00456'], 'PNR-Suche findet Personen auch ohne Planung in der Woche');
assert.deepStrictEqual(ids(model.orderRows(all, {term: '42', weekStart: '2026-11-30'})), ['wfm:42'], 'WFM-ID');
assert.deepStrictEqual(ids(model.orderRows(all, {term: 'ADA beisp', weekStart: '2026-11-30'})), ['pnr:00123']);
assert.deepStrictEqual(ids(model.orderRows(all, {term: 'niemand', weekStart: '2026-11-30'})), []);
assert.deepStrictEqual(model.togglePin(pins, 'wfm:42'), ['pnr:00456']);
assert.deepStrictEqual(ids(model.orderRows([ada, bert], {filtered: true, weekStart: '2026-11-30'})),
    ['pnr:00123', 'pnr:00456'], 'Deep-Link-Filter zeigt gefilterte Personen auch ohne Planung');
assert.deepStrictEqual(ids(model.orderRows([ada], {pins: ['pnr:00456'], filtered: true, weekStart: '2026-11-30'})),
    ['pnr:00123'], 'Pins erweitern den Filter nicht');
assert.deepStrictEqual(model.filterStatus(['pnr:00123', 'pnr:123'], [ada]),
    [{id: 'pnr:00123', found: true}, {id: 'pnr:123', found: false}]);

// ---------- Warnungen und Datenstand ----------
assert.strictEqual(model.describeWarning({type: 'rows_without_pnr', count: 2}).text, '2 Buchungen ohne PNR');
assert.strictEqual(model.describeWarning({type: 'plan_days_below_minimum', count: 1}).text,
    'Freigabe kürzer als vorgesehen');
const unknown = model.describeWarning({type: 'future_type', count: 3, extra: {a: 1}});
assert.strictEqual(unknown.text, 'Hinweis future_type · 3');
assert.deepStrictEqual(unknown.details, [['type', 'future_type'], ['count', '3'], ['extra', '{"a":1}']]);
assert.strictEqual(model.describeWarning({extra: 'x'}).text, 'Hinweis ohne Typ');
assert.strictEqual(model.describeWarning({type: 'constructor', count: 1}).text, 'Hinweis constructor · 1');
assert.strictEqual(model.formatAge(120), '2 Min.');
assert.strictEqual(model.formatAge(3 * 3600), '3 Std.');
assert.strictEqual(model.formatAge(4 * 86400), '4 Tage');
assert.deepStrictEqual(model.snapshotState({today: '2026-12-01',
    snapshot: {freigegeben_bis: '2026-12-20', age_seconds: 3600}}), {expired: false, stale: false});
assert.deepStrictEqual(model.snapshotState({today: '2026-12-21',
    snapshot: {freigegeben_bis: '2026-12-20', age_seconds: 90000}}), {expired: true, stale: true});

console.log('schichtplan model checks ok');
