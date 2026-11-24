(function (root, factory) {
    // Logik der IKS-Konfiguration ohne DOM; im Browser über window, im Node-Test über require().
    const model = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = model;
    }
    if (root) {
        root.ControlConfigModel = model;
    }
}(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    const TYPES = [
        { id: "role", label: "Rollen" },
        { id: "system", label: "Systeme" },
        { id: "process", label: "Prozess" },
    ];
    const INTERVALS = { MONTHLY: "Monat", QUARTERLY: "Quartal", SEMIANNUAL: "Halbjahr", ANNUAL: "Jahr", NONE: "keine" };
    // Rollen gruppiert nach Typ, Systeme nach Schutzbedarf (kritisch zuerst).
    const ROLE_GROUPS = [
        ["TEMPLATE", "Vorlagen"], ["PRIMARY", "Hauptrollen"], ["TEAM", "Teamrollen"], ["SKILL", "Skills"],
        ["FUNCTION", "Funktionsrollen"], ["TEMPORARY", "Temporäre Rollen"],
    ];
    const SYSTEM_GROUPS = [["CRITICAL", "Kritisch"], ["ELEVATED", "Erhöht"], ["LOW", "Gering"], ["", "Ohne Einstufung"]];
    const GAPS = {
        no_control_role: "Keine Prüferrolle",
        control_role_without_holders: "Prüferrolle ohne Inhaber",
        no_interval: "Kein Turnus",
        no_account_resource: "Keine Konto-Ressource",
    };
    const QUICK_FILTERS = [
        { id: "gaps", label: "Lücken", className: "is-warning" },
        { id: "off", label: "Keine Kontrolle" },
    ];
    const FIELD_LABELS = {
        control_role_id: "Prüferrolle", control_interval: "Turnus", control_list_source: "Listenlieferant",
        completion_days: "Bearbeitungsfrist", active_from: "Aktiv ab",
    };

    const fold = value => String(value ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    const german = value => (value ? String(value).slice(0, 10).split("-").reverse().join(".") : "");

    function rowsOf(data, type) {
        if (!data) return [];
        if (type === "process") return data.process ? [data.process] : [];
        return (type === "system" ? data.systems : data.roles) || [];
    }

    const isOff = row => row.control_interval === "NONE";
    const hasGap = row => (row.gaps || []).length > 0;

    function matchesQuick(row, quick) {
        if (quick === "gaps") return hasGap(row);
        if (quick === "off") return isOff(row);
        return true;
    }

    function matchesSearch(row, search) {
        const needle = fold(search);
        if (!needle) return true;
        return [row.name, row.short_name, row.control_role?.name, row.deputy_role?.name, row.control_list_source]
            .some(value => fold(value).includes(needle));
    }

    function filterRows(rows, view) {
        return rows.filter(row => matchesQuick(row, view.quick) && matchesSearch(row, view.search)
            && (!view.reviewer || row.control_role?.id === view.reviewer));
    }

    // Zustand einer Zeile für Punkt und Farbe: Lücke vor „keine Kontrolle“ vor aktiv.
    function stateOf(row) {
        if (hasGap(row)) return "gap";
        return isOff(row) ? "off" : "ok";
    }

    // Takt im Jahr: je Monat ein Strich, gefüllt, wenn dort ein Lauf entsteht (kalenderbündig ab Januar).
    const STEP = { MONTHLY: 1, QUARTERLY: 3, SEMIANNUAL: 6, ANNUAL: 12 };
    function cadence(interval) {
        if (interval === "NONE") return Array(12).fill(0);
        return STEP[interval] ? Array.from({ length: 12 }, (_, month) => (month % STEP[interval] === 0 ? 1 : 0)) : null;
    }

    // Wer prüft wie viel: Prüferrollen der Kontrollart mit Zahl ihrer aktiven Gegenstände, größte zuerst.
    function reviewerSummary(rows, search = "") {
        const counts = new Map();
        rows.filter(row => row.control_role && !isOff(row) && matchesSearch(row, search)).forEach(row => {
            const entry = counts.get(row.control_role.id) || { ...row.control_role, count: 0 };
            entry.count += 1;
            counts.set(row.control_role.id, entry);
        });
        return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "de"));
    }

    function stateCounts(rows) {
        const counts = { ok: 0, gap: 0, off: 0 };
        rows.forEach(row => { counts[stateOf(row)] += 1; });
        return counts;
    }

    function initials(name) {
        return String(name || "").split(/\s+/).filter(Boolean).map(part => part[0]).join("").slice(0, 2).toUpperCase();
    }

    function quickCounts(rows, view) {
        const base = rows.filter(row => matchesSearch(row, view.search));
        return Object.fromEntries(QUICK_FILTERS.map(filter => [filter.id, base.filter(row => matchesQuick(row, filter.id)).length]));
    }

    // Gruppen in fester Reihenfolge, leere entfallen; innerhalb alphabetisch.
    function groupRows(rows, type) {
        const byName = (a, b) => String(a.name).localeCompare(String(b.name), "de", { numeric: true, sensitivity: "base" });
        if (type === "process") return [{ id: "process", label: "", rows }];
        const groups = type === "system" ? SYSTEM_GROUPS : ROLE_GROUPS;
        const keyOf = row => (type === "system" ? row.protection || "" : row.type);
        const known = new Set(groups.map(([id]) => id));
        const result = groups.map(([id, label]) => ({ id, label, rows: rows.filter(row => keyOf(row) === id).sort(byName) }));
        const rest = rows.filter(row => !known.has(keyOf(row))).sort(byName);
        if (rest.length) result.push({ id: "other", label: "Weitere", rows: rest });
        return result.filter(group => group.rows.length);
    }

    // Auswahlliste der Prüferrollen: alle Rollen außer den gewählten selbst (eine Rolle prüft sich nicht selbst).
    function roleOptions(data, selectedKeys) {
        const excluded = new Set([...selectedKeys].filter(key => key.startsWith("role:")).map(key => Number(key.slice(5))));
        return (data?.roles || []).filter(role => !excluded.has(role.id))
            .map(role => ({ id: role.id, name: role.name }))
            .sort((a, b) => a.name.localeCompare(b.name, "de"));
    }

    // Einträge für PUT /config: je gewählter Zeile nur die gesetzten Felder. Leere Werte heißen „unverändert“.
    function buildEntries(selectedKeys, form, type) {
        const fields = {};
        if (form.control_role_id) fields.control_role_id = Number(form.control_role_id);
        if (type !== "process" && form.control_interval) fields.control_interval = form.control_interval;
        if (type === "system" && String(form.control_list_source || "").trim()) {
            fields.control_list_source = String(form.control_list_source).trim();
        }
        if (!Object.keys(fields).length) return [];
        return [...selectedKeys].map(subject_key => ({ subject_key, ...fields }));
    }

    // Wert eines Protokolleintrags lesbar (side „old“ | „new“): Rollen mit dem Namen aus dem Protokoll
    // (old_label/new_label, M4), Turnus mit Beschriftung, Datum deutsch.
    function logValue(entry, side) {
        const value = entry[`${side}_value`];
        if (value === null || value === undefined || value === "") return "–";
        if (entry.field === "control_role_id") return entry[`${side}_label`] || `#${value}`;
        if (entry.field === "control_interval") return INTERVALS[value] || value;
        if (entry.field === "active_from") return german(value);
        if (entry.field === "completion_days") return `${value} Tage`;
        return String(value);
    }

    // Eine Speicherung setzt oft denselben Wert für viele Gegenstände: im Protokoll ein Eintrag je Änderung.
    function groupLogs(entries) {
        const groups = [];
        entries.forEach(entry => {
            const last = groups[groups.length - 1];
            const same = last && last.at === entry.at && last.by?.id === entry.by?.id && last.field === entry.field
                && last.old_value === entry.old_value && last.new_value === entry.new_value;
            if (same) last.subjects.push(entry.subject);
            else groups.push({ ...entry, subjects: [entry.subject] });
        });
        return groups;
    }

    function gapCount(data, type) {
        return rowsOf(data, type).filter(hasGap).length;
    }

    return {
        TYPES, INTERVALS, ROLE_GROUPS, SYSTEM_GROUPS, GAPS, QUICK_FILTERS, FIELD_LABELS,
        fold, german, rowsOf, isOff, hasGap, stateOf, cadence, reviewerSummary, stateCounts, initials, filterRows, quickCounts, groupRows, roleOptions, buildEntries, logValue, groupLogs, gapCount,
    };
}));
