(function (root, factory) {
    // Im Browser ueber window, im Node-Test ueber require(); wie tasks_board_model.js.
    const model = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = model;
    }
    if (root) {
        root.ControlsModel = model;
    }
}(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    const TYPE_LABELS = { ROLE: "Rollenkontrolle", PROCESS: "Prozesskontrolle", SYSTEM: "Systemkontrolle" };
    // Kurzform für die Kachel: auf der Seite ist alles eine Kontrolle, Platz braucht das Statusbadge.
    const SUBJECT_LABELS = { ROLE: "Rolle", PROCESS: "Prozesse", SYSTEM: "System" };
    const TYPE_ORDER = { ROLE: 0, PROCESS: 1, SYSTEM: 2 };
    const TYPES = ["all", "ROLE", "PROCESS", "SYSTEM"];
    const GRANULARITIES = ["quarter", "year"];
    const QUICK_FILTERS = [
        { id: "overdue", label: "Überfällig", className: "is-warning" },
        { id: "action", label: "Für mich offen" },
        { id: "open", label: "Offen" },
        { id: "progress", label: "In Bearbeitung" },
        { id: "done", label: "Erledigt" },
    ];
    const DAY_MS = 24 * 60 * 60 * 1000;
    const PLANNED_OPEN_DAYS = 31;

    const BERLIN_DAY = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
    });

    // ---------- Datum (immer Berliner Kalendertag, unabhängig von der Zeitzone des Browsers) ----------

    function dayKey(value) {
        if (!value) return "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
        return BERLIN_DAY.format(new Date(value));
    }

    function dayParts(key) {
        const [y, m, d] = key.split("-").map(Number);
        return { y, m, d };
    }

    function dayNumber(key) {
        const { y, m, d } = dayParts(key);
        return Date.UTC(y, m - 1, d) / DAY_MS;
    }

    function shiftDay(key, days) {
        return new Date((dayNumber(key) + days) * DAY_MS).toISOString().slice(0, 10);
    }

    function formatDay(key, withYear = true) {
        if (!key) return "";
        const { y, m, d } = dayParts(key);
        const base = `${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}.`;
        return withYear ? `${base}${y}` : base;
    }

    function formatDateTime(value) {
        if (!value) return "";
        const date = new Date(value);
        const time = date.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
        return `${formatDay(dayKey(value))}, ${time}`;
    }

    // ---------- Zeitachse ----------

    function bucketOf(key, granularity) {
        const { y, m } = dayParts(key);
        return granularity === "year" ? String(y) : `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    }

    function bucketTitle(bucket) {
        const [year, quarter] = bucket.split("-");
        return quarter ? `${quarter}/${year}` : year;
    }

    // Geprüfter Zeitraum: kalenderbündig als Q3/2026, H2/2026 oder 2026, sonst als Datumsbereich.
    function coveredLabel(period) {
        const from = dayKey(period?.from);
        const to = dayKey(period?.to);
        if (!from || !to) return "";
        const a = dayParts(from);
        const b = dayParts(to);
        const months = (b.y - a.y) * 12 + (b.m - a.m);
        if (a.d === 1 && b.d === 1) {
            if (months === 3 && (a.m - 1) % 3 === 0) return `Q${(a.m - 1) / 3 + 1}/${a.y}`;
            if (months === 6 && (a.m === 1 || a.m === 7)) return `H${a.m === 1 ? 1 : 2}/${a.y}`;
            if (months === 12 && a.m === 1) return String(a.y);
        }
        return `${formatDay(from)} – ${formatDay(shiftDay(to, -1))}`;
    }

    // ---------- Zustand einer Kachel ----------

    function isPlanned(item) {
        return !item.run_id;
    }

    // Stand der Kachel aus dem Kopf (die SD-API liefert kein board_stage): erledigt mit dem Abschluss, in Bearbeitung
    // ab der ersten Entscheidung, sonst offen.
    function stageOf(item) {
        if (isPlanned(item)) return "planned";
        if (item.status === "COMPLETED") return "done";
        return item.started_at || (item.progress?.decided || 0) > 0 ? "progress" : "open";
    }

    function openFor(item) {
        const progress = item.progress || {};
        return Math.max(0, (progress.required || 0) - (progress.decided || 0));
    }

    // Kann ich jetzt etwas tun? Prüfer: entscheidbare Positionen oder Upload. Die Vertretung hat dieselben Rechte, wird
    // aber erst bei Überfälligkeit einbezogen (Eskalation, finales Konzept 1.7).
    function needsMe(item) {
        if (isPlanned(item) || item.status === "COMPLETED") return false;
        const progress = item.progress || {};
        if (item.my_capacity === "DEPUTY") return Boolean(item.overdue);
        if (item.my_capacity !== "REVIEWER") return false;
        if (item.status === "AWAITING_UPLOAD") return true;
        return openFor(item) - (progress.self_blocked || 0) - (progress.no_decider || 0) > 0;
    }

    // Statusbadge (ui-status-badge) für Kachel, Panel und Kontrollfenster; icon: check, alert oder leer.
    function statusOf(item) {
        if (item.overdue) return { label: "Überfällig", cls: "ui-status-error", icon: "alert" };
        return {
            planned: { label: "Bevorstehend", cls: "ui-status-neutral", icon: "" },
            open: { label: "Offen", cls: "ui-status-open", icon: "" },
            progress: { label: "In Bearbeitung", cls: "ui-status-progress", icon: "" },
            done: { label: "Erledigt", cls: "ui-status-completed", icon: "check" },
        }[stageOf(item)];
    }

    function dueInfo(item, today) {
        if (isPlanned(item) || item.status === "COMPLETED" || !item.due_at) return null;
        const days = dayNumber(dayKey(item.due_at)) - dayNumber(today);
        if (item.overdue || days < 0) {
            const late = Math.max(0, -days);
            return { text: late ? `${late} ${late === 1 ? "Tag" : "Tage"} überfällig` : "Überfällig", tone: "error" };
        }
        if (days === 0) return { text: "Heute fällig", tone: "warning" };
        return { text: `Fällig ${formatDay(dayKey(item.due_at), false)}`, tone: days <= 3 ? "warning" : null };
    }

    function plural(count, one, many) {
        return `${count} ${count === 1 ? one : many}`;
    }

    // Hinweise auf der Kachel, wichtigste zuerst.
    function flags(item) {
        if (isPlanned(item)) return [];
        const progress = item.progress || {};
        const result = [];
        if (item.config_gap?.code === "control_role_without_holders") result.push({ label: "Keine Prüfer", tone: "error" });
        if (item.status === "COMPLETED") return result;
        if (progress.no_decider) result.push({ label: `${progress.no_decider} ohne Entscheider`, tone: "error" });
        if (progress.self_blocked) result.push({ label: `${progress.self_blocked} eigene gesperrt`, tone: "neutral" });
        return result;
    }

    // Kennzahlen offener Läufe wie beim erledigten: was noch offen ist und wie viele Befunde der Lauf hat
    // (Abweichungen stehen im Panel).
    // Ohne Liste (Systemkontrolle vor dem Upload) gibt es noch keine Positionen.
    function openParts(item) {
        if (item.status === "AWAITING_UPLOAD") return [];
        const progress = item.progress || {};
        const parts = [{ count: openFor(item), label: "offen" }];
        if (progress.findings) parts.push({ count: progress.findings, label: progress.findings === 1 ? "Befund" : "Befunde" });
        return parts;
    }

    // Leiste der Kachel: entschieden, für mich gesperrt (eigene, ohne Entscheider), offen.
    function barParts(item) {
        const progress = item.progress || {};
        const required = progress.required || 0;
        const decided = Math.min(progress.decided || 0, required);
        const blocked = Math.min((progress.self_blocked || 0) + (progress.no_decider || 0), required - decided);
        return { required, decided, blocked, open: required - decided - blocked };
    }

    function shortName(name) {
        const parts = String(name || "").trim().split(/\s+/);
        return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : parts[0] || "";
    }

    function contributorsText(contributors, max = 2) {
        const names = (contributors || []).map(person => shortName(person.name));
        if (names.length <= max) return names.join(", ");
        return `${names.slice(0, max).join(", ")} +${names.length - max}`;
    }

    // Ergebnis eines erledigten Laufs als Kennzahlen; leer heißt „Ohne Befund“.
    function resultParts(item) {
        const progress = item.progress || {};
        if (!progress.findings) return [];
        const deviations = progress.deviations || 0;
        return [
            { count: progress.findings, label: progress.findings === 1 ? "Befund" : "Befunde" },
            { count: deviations, label: deviations === 1 ? "Abweichung" : "Abweichungen" },
        ];
    }

    // ---------- Filtern, Sortieren, Abschnitte ----------

    function normalizeView(view) {
        const value = view && typeof view === "object" ? view : {};
        return {
            granularity: GRANULARITIES.includes(value.granularity) ? value.granularity : "quarter",
            type: TYPES.includes(value.type) ? value.type : "all",
            quick: QUICK_FILTERS.some(filter => filter.id === value.quick) ? value.quick : null,
            onlyMine: Boolean(value.onlyMine),
            search: String(value.search || ""),
            allPlanned: Boolean(value.allPlanned),
            toggled: value.toggled && typeof value.toggled === "object" ? value.toggled : {},
        };
    }

    function matchesBase(item, view) {
        if (view.type !== "all" && item.control_type !== view.type) return false;
        if (view.onlyMine && !item.my_capacity) return false;
        const query = view.search.trim().toLowerCase();
        if (!query) return true;
        const haystack = [item.title, item.subject?.name, item.reviewer_role?.name, item.display_id]
            .filter(Boolean).join(" ").toLowerCase();
        return haystack.includes(query);
    }

    function matchesQuick(item, quick) {
        if (!quick) return true;
        if (isPlanned(item)) return false;
        if (quick === "overdue") return Boolean(item.overdue);
        if (quick === "action") return needsMe(item);
        return stageOf(item) === quick;
    }

    function quickCounts(runs, view) {
        const base = runs.filter(item => matchesBase(item, view));
        return Object.fromEntries(QUICK_FILTERS.map(filter => [filter.id, base.filter(item => matchesQuick(item, filter.id)).length]));
    }

    function rank(item) {
        if (isPlanned(item)) return 5;
        if (item.overdue) return 0;
        if (needsMe(item)) return 1;
        return { open: 2, progress: 3, done: 4 }[stageOf(item)] ?? 4;
    }

    function compareItems(a, b) {
        return rank(a) - rank(b)
            || dayKey(a.due_at || a.planned_at).localeCompare(dayKey(b.due_at || b.planned_at))
            || (TYPE_ORDER[a.control_type] ?? 9) - (TYPE_ORDER[b.control_type] ?? 9)
            || String(a.subject?.name || "").localeCompare(String(b.subject?.name || ""), "de");
    }

    function summarize(items) {
        const summary = { overdue: 0, open: 0, progress: 0, done: 0, planned: 0, findings: 0, deviations: 0 };
        items.forEach(item => {
            const stage = stageOf(item);
            summary[stage] += 1;
            if (item.overdue) summary.overdue += 1;
            if (stage === "done") {
                summary.findings += item.progress?.findings || 0;
                summary.deviations += item.progress?.deviations || 0;
            }
        });
        return summary;
    }

    // Maßgeblicher Tag eines Eintrags auf der Zeitachse: erledigt am Abschlusstag, offen an der Fälligkeit,
    // bevorstehend am Erzeugungstag. Sonst stünde alles im ersten Monat (Läufe entstehen kalenderbündig).
    function anchorDay(item) {
        if (isPlanned(item)) return item.planned_at;
        if (item.status === "COMPLETED") return dayKey(item.completed?.at || item.due_at || item.created_at);
        return dayKey(item.due_at || item.created_at);
    }

    const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September",
        "Oktober", "November", "Dezember"];

    // Spalten eines Abschnitts: Monate im Quartal bzw. Quartale im Jahr, auch leere.
    function columnsOf(section, granularity) {
        const year = Number(section.bucket.slice(0, 4));
        const firstMonth = granularity === "year" ? 1 : (Number(section.bucket.slice(-1)) - 1) * 3 + 1;
        const columns = granularity === "year"
            ? [1, 2, 3, 4].map(q => ({ key: `${year}-Q${q}`, label: `Q${q}`, items: [] }))
            : [0, 1, 2].map(i => ({ key: `${year}-${firstMonth + i}`, label: MONTHS[firstMonth + i - 1], items: [] }));
        section.items.forEach(item => {
            const { m } = dayParts(anchorDay(item));
            const index = granularity === "year" ? Math.floor((m - 1) / 3) : m - firstMonth;
            columns[Math.min(Math.max(index, 0), columns.length - 1)].items.push(item);
        });
        return columns;
    }

    // Abschnitte von oben nach unten: Bevorstehendes, spätere Läufe, aktueller Abschnitt, Vergangenes.
    // Vom Bevorstehenden ist nur der nächste Stapel sichtbar, solange allPlanned nicht gesetzt ist.
    function buildSections(runs, planned, rawView, today) {
        const view = normalizeView(rawView);
        const current = bucketOf(today, view.granularity);
        const groups = new Map();
        const add = (kind, bucket, item) => {
            const key = `${kind}:${bucket}`;
            if (!groups.has(key)) groups.set(key, { key, kind, bucket, items: [] });
            groups.get(key).items.push(item);
        };

        runs.filter(item => matchesBase(item, view) && matchesQuick(item, view.quick)).forEach(item => {
            const bucket = bucketOf(anchorDay(item), view.granularity);
            add(bucket === current ? "current" : bucket > current ? "next" : "past", bucket, item);
        });

        const upcoming = view.quick ? [] : planned.filter(item => matchesBase(item, view));
        const nextBatch = upcoming.reduce((min, item) => (!min || item.planned_at < min ? item.planned_at : min), "");
        const hiddenPlanned = view.allPlanned ? 0 : upcoming.filter(item => item.planned_at !== nextBatch).length;
        upcoming.filter(item => view.allPlanned || item.planned_at === nextBatch)
            .forEach(item => add("planned", bucketOf(item.planned_at, view.granularity), item));

        const order = { planned: 0, next: 1, current: 2, past: 3 };
        const sections = [...groups.values()].sort((a, b) => order[a.kind] - order[b.kind] || b.bucket.localeCompare(a.bucket));
        sections.forEach(section => {
            section.items.sort(compareItems);
            section.columns = columnsOf(section, view.granularity);
            section.title = bucketTitle(section.bucket);
            section.summary = summarize(section.items);
            const unfinished = section.items.some(item => !isPlanned(item) && item.status !== "COMPLETED");
            const firstStart = section.items.reduce((min, item) => (!min || item.planned_at < min ? item.planned_at : min), "");
            section.startsAt = section.kind === "planned" ? firstStart : "";
            // Bevorstehendes erst aufgeklappt, wenn es innerhalb eines Monats beginnt.
            const soon = section.kind === "planned" && dayNumber(firstStart) - dayNumber(today) <= PLANNED_OPEN_DAYS;
            const defaultOpen = section.kind === "planned" ? soon || Boolean(view.search.trim())
                : section.kind !== "past" || unfinished || Boolean(view.quick) || Boolean(view.search.trim());
            section.open = section.key in view.toggled ? Boolean(view.toggled[section.key]) : defaultOpen;
        });
        return { sections, hiddenPlanned, current };
    }

    function sectionSummaryText(section) {
        const s = section.summary;
        if (section.kind === "planned") {
            return `${plural(s.planned, "Kontrolle", "Kontrollen")} · ab ${formatDay(section.startsAt)}`;
        }
        const parts = [];
        if (s.overdue) parts.push(`${s.overdue} überfällig`);
        if (s.open) parts.push(`${s.open} offen`);
        if (s.progress) parts.push(`${s.progress} in Bearbeitung`);
        if (s.done) parts.push(`${s.done} erledigt`);
        if (section.kind === "past" && s.done) parts.push(plural(s.deviations, "Abweichung", "Abweichungen"));
        return parts.join(" · ");
    }

    // Abschlussblocker der API (strukturiert) als kurze Texte.
    function blockerText(blocker) {
        const count = blocker.count || 0;
        switch (blocker.code) {
        case "awaiting_upload": return "Benutzerliste fehlt";
        case "items_open": return plural(count, "Pflichtposition offen", "Pflichtpositionen offen");
        case "no_decider": return plural(count, "Position ohne Entscheider", "Positionen ohne Entscheider");
        case "deviation_incomplete": return plural(count, "Abweichung ohne Maßnahme", "Abweichungen ohne Maßnahme");
        default: return blocker.code;
        }
    }

    return {
        TYPE_LABELS, SUBJECT_LABELS, TYPES, GRANULARITIES, QUICK_FILTERS,
        dayKey, formatDay, formatDateTime, bucketOf, bucketTitle, coveredLabel, anchorDay,
        isPlanned, stageOf, statusOf, openFor, needsMe, dueInfo, flags, openParts, barParts, shortName, contributorsText, resultParts,
        normalizeView, quickCounts, buildSections, sectionSummaryText, blockerText,
    };
}));
