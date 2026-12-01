// Schichtplan ohne DOM: URL, Wochen, Tagesteile der Dienste, Zeilenfolge aus Pins/Suche, Warnungen.
// Quellzeiten sind Berliner Ortszeit ohne Offset und werden nur zerlegt, nie als Date geparst.
// Kalenderrechnung über Date.UTC ist reine Datumsarithmetik und hängt nicht von der Browser-Zeitzone ab.
(function (root, factory) {
    const model = factory();
    if (typeof module === "object" && module.exports) module.exports = model;
    if (root) root.SchichtplanModel = model;
}(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
    const LOCAL = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/;
    const DAY_MS = 86400000;
    const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
    const STALE_SECONDS = 24 * 3600;
    const MAX_PERSON_FILTERS = 100;

    // ---------- Kalendertage "JJJJ-MM-TT" ----------

    function dayIndex(value) {
        const match = DATE.exec(value || "");
        if (!match) return null;
        const [year, month, day] = match.slice(1).map(Number);
        const parsed = new Date(Date.UTC(year, month - 1, day));
        if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1
                || parsed.getUTCDate() !== day) return null;
        return Math.round(parsed.getTime() / DAY_MS);
    }

    function dayFromIndex(index) {
        return new Date(index * DAY_MS).toISOString().slice(0, 10);
    }

    function addDays(value, amount) {
        const index = dayIndex(value);
        return index === null ? null : dayFromIndex(index + amount);
    }

    function weekday(value) {
        return new Date(dayIndex(value) * DAY_MS).getUTCDay();
    }

    function mondayFor(value) {
        if (dayIndex(value) === null) return null;
        const day = weekday(value);
        return addDays(value, -(day === 0 ? 6 : day - 1));
    }

    function weekDays(weekStart) {
        return Array.from({length: 7}, (_, offset) => addDays(weekStart, offset));
    }

    function isoWeek(value) {
        const thursday = addDays(mondayFor(value), 3);
        const year = Number(thursday.slice(0, 4));
        return {year, week: Math.floor((dayIndex(thursday) - dayIndex(`${year}-01-01`)) / 7) + 1};
    }

    function shortDate(value) {
        return `${value.slice(8, 10)}.${value.slice(5, 7)}.`;
    }

    function formatDay(value) {
        return {weekday: WEEKDAYS[weekday(value)], date: shortDate(value)};
    }

    function formatWeek(weekStart) {
        const end = addDays(weekStart, 6);
        return `KW ${isoWeek(weekStart).week} · ${shortDate(weekStart)}–${shortDate(end)}${end.slice(0, 4)}`;
    }

    // ---------- Ortszeiten der Quelle ----------

    // Minuten seit 1970-01-01 00:00 Ortszeit, nur als Ordnungs- und Rechengröße für Tagesteile.
    function localMinutes(value) {
        const match = LOCAL.exec(value || "");
        if (!match) return null;
        const day = dayIndex(match[1]);
        const hours = Number(match[2]);
        const minutes = Number(match[3]);
        if (day === null || hours > 23 || minutes > 59) return null;
        return day * 1440 + hours * 60 + minutes;
    }

    function clock(minutes) {
        return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    }

    // "Mo 22:00" für den Originalbeginn/-ende eines geteilten Dienstes.
    function formatLocal(value) {
        const total = localMinutes(value);
        if (total === null) return String(value ?? "");
        const day = dayFromIndex(Math.floor(total / 1440));
        return `${WEEKDAYS[weekday(day)]} ${shortDate(day)} ${clock(total % 1440)}`;
    }

    // Ein Dienst als Teile je Kalendertag; jeder Block erscheint vollständig in den Teilen der Tage,
    // die er berührt. Es entstehen keine neuen Dienste, nur Anzeigeabschnitte desselben Dienstes.
    function splitShift(shift) {
        const shiftStart = localMinutes(shift.start);
        const shiftEnd = localMinutes(shift.end);
        const parts = new Map();
        for (const block of shift.blocks || []) {
            const start = localMinutes(block.start);
            const end = localMinutes(block.end);
            if (start === null || end === null || end <= start) continue;
            for (let day = Math.floor(start / 1440); day * 1440 < end; day += 1) {
                const from = Math.max(start, day * 1440) - day * 1440;
                const to = Math.min(end, (day + 1) * 1440) - day * 1440;
                const date = dayFromIndex(day);
                if (!parts.has(date)) parts.set(date, []);
                parts.get(date).push({from, to, label: block.label, block});
            }
        }
        return [...parts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, items]) => {
            const dayStart = dayIndex(date) * 1440;
            return {
                date,
                items,
                continuesFrom: shiftStart !== null && shiftStart < dayStart,
                continuesTo: shiftEnd !== null && shiftEnd > dayStart + 1440,
                shiftStart: shift.start,
                shiftEnd: shift.end,
            };
        });
    }

    // Tagesteile einer Person für die Woche, je Tag chronologisch.
    function personWeek(person, weekStart) {
        const days = Object.fromEntries(weekDays(weekStart).map(day => [day, []]));
        for (const shift of person.shifts || []) {
            for (const part of splitShift(shift)) {
                if (days[part.date]) days[part.date].push(part);
            }
        }
        for (const parts of Object.values(days)) {
            parts.sort((a, b) => a.items[0].from - b.items[0].from || a.items[0].to - b.items[0].to);
        }
        return days;
    }

    function hasPlanInWeek(person, weekStart) {
        return Object.values(personWeek(person, weekStart)).some(parts => parts.length > 0);
    }

    function formatItem(item) {
        return `${clock(item.from)}–${clock(item.to)}`;
    }

    // ---------- Woche und Freigabe ----------

    // Navigierbar von der aktuellen Woche bis zur Woche der letzten Freigabe; nie zurück.
    function weekRange(today, released) {
        const first = mondayFor(today);
        const releasedMonday = mondayFor(released);
        return {first, last: releasedMonday && releasedMonday > first ? releasedMonday : first};
    }

    function weekStatus(weekStart, range) {
        if (!weekStart || mondayFor(weekStart) !== weekStart) return "invalid";
        if (weekStart < range.first) return "past";
        if (weekStart > range.last) return "unreleased";
        return "ok";
    }

    function dayState(day, today, released) {
        if (day < today) return "past";
        if (day > released) return "unreleased";
        return "open";
    }

    function shiftWeek(weekStart, amount, range) {
        const target = addDays(weekStart, amount * 7);
        return target && target >= range.first && target <= range.last ? target : null;
    }

    // ---------- URL ----------

    // week: null ohne Parameter, sonst der Rohwert (die Seite prüft ihn mit weekStatus).
    // persons: exakte person_id-Werte in Reihenfolge, Duplikate einmal; leere Werte bleiben als Filter erhalten.
    function readUrl(search) {
        const params = new URLSearchParams(search || "");
        const week = params.has("week_start") ? params.get("week_start") : null;
        const persons = [...new Set(params.getAll("person"))];
        return {week, persons};
    }

    function writeUrl(weekStart, persons, currentWeek) {
        const params = new URLSearchParams();
        if (weekStart && weekStart !== currentWeek) params.set("week_start", weekStart);
        for (const person of persons || []) params.append("person", person);
        const query = params.toString();
        return query ? `?${query}` : "";
    }

    function apiQuery(persons) {
        const params = new URLSearchParams();
        for (const person of persons || []) params.append("person", person);
        return params.toString();
    }

    // ---------- Zeilen ----------

    function normalize(value) {
        return String(value ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    }

    function matchesSearch(person, term) {
        const needle = normalize(term);
        if (!needle) return true;
        const values = [person.display_name, person.name, person.pnr, person.person_id, ...(person.wfm_ids || [])];
        return values.some(value => normalize(value).includes(needle));
    }

    // Gepinnte Personen oben in Pin-Reihenfolge, darunter je nach Lage:
    // Suchtreffer (auch ohne Planung), sonst bei Deep-Link-Filter alle gelieferten, sonst nur mit Planung in der Woche.
    function orderRows(persons, {pins = [], term = "", weekStart, filtered = false} = {}) {
        const byId = new Map(persons.map(person => [person.person_id, person]));
        const pinned = pins.filter(id => byId.has(id)).map(id => ({person: byId.get(id), pinned: true}));
        const pinnedIds = new Set(pins);
        const searching = Boolean(normalize(term));
        const rest = persons.filter(person => !pinnedIds.has(person.person_id) && (
            searching ? matchesSearch(person, term) : filtered || hasPlanInWeek(person, weekStart)
        ));
        return [...pinned, ...rest.map(person => ({person, pinned: false}))];
    }

    function togglePin(pins, personId) {
        return pins.includes(personId) ? pins.filter(id => id !== personId) : [...pins, personId];
    }

    function filterStatus(requested, persons) {
        const known = new Set(persons.map(person => person.person_id));
        return requested.map(id => ({id, found: known.has(id)}));
    }

    // ---------- Datenstand und Warnungen ----------

    const WARNINGS = {
        rows_without_pnr: count => `${count} Buchungen ohne PNR`,
        rows_without_skillname: count => `${count} Buchungen ohne Tätigkeitsnamen`,
        rows_invalid_time: count => `${count} Zeilen mit unlesbarer Zeit ausgelassen`,
        release_rows_deviating: count => `${count} abweichende Freigabezeilen`,
        plan_days_below_minimum: () => "Freigabe kürzer als vorgesehen",
    };

    // {text, details}: details als [Schlüssel, Wert]-Paare, auch für unbekannte Typen und Zusatzfelder.
    function describeWarning(warning) {
        const value = warning && typeof warning === "object" ? warning : {value: warning};
        const type = typeof value.type === "string" ? value.type : "";
        const count = Number.isFinite(value.count) ? value.count : null;
        const known = Object.prototype.hasOwnProperty.call(WARNINGS, type) ? WARNINGS[type] : null;
        const text = known && count !== null ? known(count)
            : `Hinweis ${type || "ohne Typ"}${count !== null ? ` · ${count}` : ""}`;
        const details = Object.entries(value).map(([key, item]) => [key,
            item !== null && typeof item === "object" ? JSON.stringify(item) : String(item)]);
        return {text, details};
    }

    function formatAge(seconds) {
        const value = Math.max(0, Number(seconds) || 0);
        if (value < 3600) return `${Math.max(1, Math.round(value / 60))} Min.`;
        if (value < 48 * 3600) return `${Math.round(value / 3600)} Std.`;
        return `${Math.round(value / 86400)} Tage`;
    }

    function snapshotState(report) {
        const snapshot = report.snapshot;
        return {
            expired: snapshot.freigegeben_bis < report.today,
            stale: snapshot.age_seconds > STALE_SECONDS,
        };
    }

    return {
        MAX_PERSON_FILTERS, STALE_SECONDS,
        addDays, mondayFor, weekDays, isoWeek, formatDay, formatWeek, shortDate,
        localMinutes, formatLocal, formatItem, splitShift, personWeek, hasPlanInWeek,
        weekRange, weekStatus, dayState, shiftWeek,
        readUrl, writeUrl, apiQuery,
        matchesSearch, orderRows, togglePin, filterStatus,
        describeWarning, formatAge, snapshotState,
    };
}));
