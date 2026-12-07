/* Hardwareverwaltung: API-Bestände, begründete Änderungen und serverseitiger Verlauf. */
(() => {
    "use strict";
    const {escapeHtml: esc, apiErrorMessage} = window.SofaUtils;
    const $ = id => document.getElementById(id);
    let canEdit = $("hwPage").dataset.canEdit === "true";
    const H = window.HardwareData;
    const sameId = (a,b) => String(a ?? "") === String(b ?? "");
    const state = {category: "PC", tab: "stock", categories: [], models: [], balances: [], overview: [],
        assets: new Map(), movements: new Map(), sorts: new Map(), ready: false};
    let loadId = 0, refreshId = 0, detailId = 0, activeDetail = null, submitAction = null, editing = null, busy = false, blocked = false, confirmation = null;
    const labels = {LAGER: "Lager", BUERO: "Büro", AKTIV: "Aktiv", DEAKTIVIERT: "Deaktiviert", ARCHIVIERT: "Archiviert",
        JA: "Ja", NEIN: "Nein", UNBEKANNT: "Unbekannt", CREATE: "Erfasst", UPDATE: "Stammdaten geändert",
        IDENTIFIER: "Kennung gewechselt", MOVE: "Verbleib geändert", DEACTIVATE: "Deaktiviert", REACTIVATE: "Reaktiviert",
        ARCHIVE: "Archiviert", ZUGANG: "Zugang", ABGANG: "Abgang", UMBUCHUNG: "Umbuchung", KORREKTUR: "Inventurkorrektur"};
    const paths = {PC: 'M4 3h16v13H4z M2 20h20 M9 16v4 M15 16v4', NB: 'M5 4h14v12H5z M2 20l3-4h14l3 4z',
        MON: 'M2 3h20v14H2z M8 21h8 M12 17v4', MOBIL: 'M7 2h10v20H7z M10 18h4',
        TOKEN: 'M8 3h8v18H8z M10 6h4 M11 17h2', HEADSET: 'M4 13v-2a8 8 0 0 1 16 0v2 M4 11h3v9H4z M17 11h3v9h-3z',
        MAUS: 'M6 9a6 6 0 0 1 12 0v6a6 6 0 0 1-12 0z M12 3v6', TASTATUR: 'M2 6h20v13H2z M5 10h2 M10 10h2 M15 10h2 M5 15h14'};
    const category = () => state.categories.find(c => c.category_code === state.category);
    const serial = () => category()?.tracking === "SERIAL";
    const hasModel = () => category()?.model_mode === "REQUIRED";
    const models = () => state.models.filter(m => m.category_code === state.category);
    const balances = () => state.balances.filter(b => b.category_code === state.category);
    const modelName = m => m ? `${m.manufacturer} ${m.model_name}` : "Ohne Modell";
    const fmt = n => new Intl.NumberFormat("de-DE").format(n ?? 0);
    const date = v => v ? new Date(v).toLocaleString("de-DE", {dateStyle:"medium", timeStyle:"short", timeZone:"Europe/Berlin"}) : "–";
    const chip = (value, type = "neutral") => `<span class="ui-chip ui-chip-sm ui-chip-${type}">${esc(value)}</span>`;
    const statusChip = status => chip(labels[status] || status, status === "AKTIV" ? "success" : status === "DEAKTIVIERT" ? "warning" : "neutral");
    const error = message => { $("hwError").textContent = message || ""; $("hwError").hidden = !message; };
    async function request(method, path, payload, params = {}) {
        let response, data;
        try {
            response = await fetch(`/api/hardware/${path}?${new URLSearchParams(params)}`, {
                method, cache:"no-store", headers:{Accept:"application/json", ...(payload ? {"Content-Type":"application/json"} : {})},
                ...(payload ? {body:H.encode(payload)} : {})
            });
            data = H.parse(await response.text());
            if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Ungültige Inventarantwort.");
        } catch (cause) {
            const failure = new Error(method === "GET" ? cause.message || "Inventardaten konnten nicht geladen werden." : "Das Ergebnis konnte nicht bestätigt werden. Bestand und Verlauf vor einer weiteren Änderung prüfen.");
            failure.uncertain = method !== "GET";
            throw failure;
        }
        if (!response.ok) {
            const failure = new Error(apiErrorMessage(data, "Die Inventaranfrage ist fehlgeschlagen."));
            Object.assign(failure, {code:data?.detail?.code, fields:data?.detail?.context?.fields || [],
                warnings:data?.detail?.context?.warnings || [], uncertain:method !== "GET" && response.status >= 500});
            throw failure;
        }
        return data;
    }
    const get = (path, params) => request("GET", path, null, params);
    async function all(path, params = {}) {
        const items = [];
        let page;
        do {
            page = await get(path, {...params, limit:200, offset:items.length});
            if (!Array.isArray(page.items) || (!page.items.length && items.length < page.total)) throw new Error("Die Liste ist unvollständig. Bitte neu laden.");
            items.push(...page.items);
        } while (items.length < page.total);
        return items;
    }
    function overview(code) {
        return state.overview.find(o => o.category_code === code) || {};
    }
    function renderCategories() {
        $("hwCategories").innerHTML = ["SERIAL", "QUANTITY"].map(tracking =>
            `<div class="hw-category-group" role="group" aria-label="${tracking === "SERIAL" ? "Einzelgeräte" : "Mengenbestand"}">` +
            state.categories.filter(c => c.tracking === tracking).map(c => `<button type="button" class="hw-category" data-category="${esc(c.category_code)}" aria-pressed="${state.category === c.category_code}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[c.category_code] || paths.PC}"/></svg><span>${esc(c.name)}</span><span class="hw-cat-count">${fmt(overview(c.category_code).total)}</span></button>`).join("") + "</div>"
        ).join("");
    }
    function renderSummary() {
        const o = overview(state.category);
        // Verbleib und Gerätestatus überschneiden sich: vier disjunkte Segmente bilden den Bestand ab.
        const data = serial() ? ["LAGER","BUERO"].flatMap(holder => {
            const counts = o.holders?.find(h => h.holder_type === holder);
            return [{label:`${labels[holder]} aktiv`, value:counts?.active || 0, color:holder === "LAGER" ? "var(--color-primary)" : "var(--ui-green-text)"},
                {label:`${labels[holder]} deaktiviert`, value:counts?.deactivated || 0, color:holder === "LAGER" ? "var(--ui-orange-text)" : "var(--ui-purple-text)"}];
        }) : [{label:"Lager",value:o.lager || 0,color:"var(--color-primary)"},
            {label:"Büro",value:o.buero || 0,color:"var(--ui-green-text)"}];
        const total = o.total || 0;
        // Negative Salden lassen sich nicht als Anteil eines Kreisdiagramms darstellen.
        const drawable = total > 0 && data.every(d => d.value >= 0);
        let angle = 0;
        const stops = drawable ? data.map(d => {
            const start = angle; angle += Number(d.value) / Number(total) * 360;
            return `${d.color} ${start}deg ${angle}deg`;
        }).join(",") : "var(--ui-border) 0deg 360deg";
        const description = `${category()?.name || "Hardware"}: ${fmt(total)} im Bestand. ${data.map(d => `${d.label}: ${fmt(d.value)}`).join(". ")}`;
        $("hwSummary").innerHTML = `<div class="hw-donut" role="img" aria-label="${esc(description)}" style="--hw-ring:conic-gradient(${stops})"><strong aria-hidden="true">${fmt(total)}</strong></div><ul class="hw-legend">${data.map(d => `<li><span class="hw-legend-dot" style="background:${d.color}" aria-hidden="true"></span><span>${d.label}</span><strong>${fmt(d.value)}</strong></li>`).join("")}</ul>${o.has_negative_stock ? '<span class="hw-stock-warning">Unterdeckung</span>' : ""}`;
    }
    async function loadCategory() {
        const current = ++loadId, code = state.category, tab = state.tab;
        const isSerial = serial();
        state.ready = false; error(""); renderCategories(); renderSummary(); renderChrome();
        $("hwHead").innerHTML = "";
        $("hwBody").innerHTML = '<tr><td class="hw-empty">Bestand wird geladen …</td></tr>';
        try {
            if (tab === "stock" && isSerial && !state.assets.has(code)) {
                const [currentAssets, archived] = await Promise.all([all("assets", {category_code:code}), all("assets", {category_code:code, status:"ARCHIVIERT"})]);
                if (current !== loadId) return;
                state.assets.set(code, [...currentAssets, ...archived]);
            }
            if (tab === "journal" && !state.movements.has(code)) {
                const movements = await all("stock/movements", {category_code:code});
                if (current !== loadId) return;
                state.movements.set(code,movements);
            }
            if (current !== loadId) return;
            state.ready = true; render();
        } catch (e) {
            if (current !== loadId) return;
            error(e.message); $("hwBody").innerHTML = '<tr><td class="hw-empty">Daten konnten nicht geladen werden. Bitte erneut laden.</td></tr>';
        }
    }
    async function refresh() {
        const current = ++refreshId;
        ++loadId;
        state.ready = false; renderChrome();
        state.assets.clear(); state.movements.clear();
        try {
            const [categories,modelData,balanceData,assetOverview,stockOverview] = await Promise.all([
                get("categories"), all("models"), all("stock/balances"), get("assets/overview"), get("stock/overview")]);
            if (current !== refreshId) return;
            const order = ["PC","NB","MON","MOBIL","TOKEN","HEADSET","MAUS","TASTATUR"];
            state.categories=categories.items.sort((a,b) => order.indexOf(a.category_code)-order.indexOf(b.category_code));
            state.models=modelData; state.balances=balanceData.map(H.balance);
            state.overview=[...assetOverview.items,...stockOverview.items];
            if (!category()) state.category=state.categories[0]?.category_code;
            await loadCategory();
        } catch(e) {
            if (current !== refreshId) return;
            error(e.message);
            $("hwBody").innerHTML='<tr><td class="hw-empty">Inventardaten nicht verfügbar. Bitte neu laden.</td></tr>';
        }
    }
    function renderChrome() {
        const isSerial = serial();
        $("hwTitle").textContent = category()?.name || "Hardware";
        const tabs = [["stock", "Bestand"], ...(hasModel() ? [["models", "Modelle"]] : []), ...(!isSerial ? [["journal", "Buchungsjournal"]] : [])];
        $("hwTabs").innerHTML = tabs.map(([key,title]) => `<button type="button" class="ui-tab ${state.tab === key ? "is-active" : ""}" data-tab="${key}" aria-current="${state.tab === key ? "page" : "false"}">${title}</button>`).join("");
        $("hwCreate").textContent = state.tab === "models" ? "+ Modell anlegen" : isSerial ? "+ Gerät erfassen" : "+ Bestand buchen";
        $("hwCreate").disabled = !state.ready;
        $("hwCreate").hidden = !canEdit;
        $("hwHolder").hidden = state.tab === "models";
        $("hwStatus").hidden = !isSerial || state.tab !== "stock";
        $("hwSearch").placeholder = isSerial && state.tab === "stock" ? "Kennung, Seriennummer oder Modell suchen" : "Modell oder Hersteller suchen";
    }
    function currentSort() {
        const view = `${state.category}/${state.tab}`;
        if (!state.sorts.has(view)) state.sorts.set(view, {key:state.tab === "journal" ? "time" : "", dir:"desc"});
        return state.sorts.get(view);
    }
    function sortRows(items, columns) {
        const keys = Object.fromEntries(columns.filter(c => c[1]).map(([,key,value]) => [key,value]));
        keys._tie = row => row.asset_id ?? row.movement_id ?? row.model_id ?? 0;
        return window.SofaList.sortBy(items, keys, currentSort());
    }
    function render() {
        renderCategories(); renderSummary(); renderChrome();
        const query = $("hwSearch").value.trim().toLocaleLowerCase("de");
        const holder = $("hwHolder").value, status = $("hwStatus").value;
        let headings, rows;
        const match = values => values.join(" ").toLocaleLowerCase("de").includes(query);
        if (state.tab === "models") {
            headings = [["Hersteller / Modell","model",modelName], ["Kategorie","category",() => category().name], ["Status","status",m => m.is_active ? "Aktiv" : "Inaktiv"], [""]];
            rows = sortRows(models().filter(m => match([modelName(m)])), headings).map(m => `<tr><td><button class="hw-link" data-model="${m.model_id}">${esc(m.model_name)}</button><span class="hw-secondary">${esc(m.manufacturer)}</span></td><td>${esc(category().name)}</td><td>${chip(m.is_active ? "Aktiv" : "Inaktiv", m.is_active ? "success" : "neutral")}</td><td><button class="hw-link" data-model="${m.model_id}" aria-label="Details zu ${esc(m.model_name)}">→</button></td></tr>`);
        } else if (state.tab === "journal") {
            headings = [["Zeitpunkt","time",m => Date.parse(m.created_at)], ["Buchung","type",m => labels[m.movement_type]], ["Modell","model",m => modelName(m.model_snapshot)], ["Menge","quantity",m => BigInt(m.quantity)], ["Richtung","direction",m => `${labels[m.from_holder_type] || "Extern"} → ${labels[m.to_holder_type] || "Extern"}`], ["Begründung","reason",m => m.reason]];
            rows = sortRows((state.movements.get(state.category) || []).filter(m => (!holder || [m.from_holder_type,m.to_holder_type].includes(holder)) && match([modelName(m.model_snapshot)])), headings).map(m => `<tr><td>${esc(date(m.created_at))}<span class="hw-secondary">Buchung #${m.movement_id} · Akteur #${esc(m.actor_id)}</span></td><td>${chip(labels[m.movement_type])}</td><td>${esc(modelName(m.model_snapshot))}</td><td class="hw-number">${fmt(m.quantity)}</td><td>${esc(labels[m.from_holder_type] || "Extern")} → ${esc(labels[m.to_holder_type] || "Extern")}</td><td>${esc(m.reason)}${m.counted_quantity != null ? `<span class="hw-secondary">Gezählt: ${fmt(m.counted_quantity)} Stück</span>` : ""}${m.acknowledged_warnings?.length ? `<span class="hw-secondary">Unterdeckung ausdrücklich bestätigt</span>` : ""}</td></tr>`);
        } else if (serial()) {
            headings = [["Gerät / Modell","device",a => a.identifier || `${category().name} · #${a.asset_id}`], ["Seriennummer","serial",a => a.serial_number], ["Status","status",a => labels[a.status]], ["Verbleib","holder",a => labels[a.holder_type]], ...(["PC","NB"].includes(state.category) ? [["Rolle Mobil","mobile",a => labels[a.mobile_role]]] : []), [""]];
            rows = sortRows((state.assets.get(state.category) || []).filter(a => (status ? a.status === status : a.status !== "ARCHIVIERT") && (!holder || a.holder_type === holder) && match([a.identifier || "",a.serial_number || "",modelName(a.model)])), headings).map(a => `<tr><td><button class="hw-link" data-asset="${a.asset_id}">${esc(a.identifier || `${category().name} · #${a.asset_id}`)}</button><span class="hw-secondary">${esc(modelName(a.model))}</span></td><td>${a.serial_number ? esc(a.serial_number) : '<span class="hw-muted">Nicht erfasst</span>'}</td><td>${statusChip(a.status)}</td><td>${esc(labels[a.holder_type] || "–")}</td>${["PC","NB"].includes(state.category) ? `<td>${esc(labels[a.mobile_role] || "–")}</td>` : ""}<td><button class="hw-link" data-asset="${a.asset_id}" aria-label="Gerätedetails öffnen">→</button></td></tr>`);
        } else {
            headings = [[hasModel() ? "Hersteller / Modell" : "Artikel","model",b => b.model ? modelName(b.model) : category().name], ["Lager","lager",b => b.lager], ["Büro","buero",b => b.buero], ["Gesamt","total",b => b.total], ["Befund","finding",b => b.lager < 0 || b.buero < 0 ? "Unterdeckung klären" : null], [""]];
            rows = sortRows(balances().filter(b => match([modelName(b.model)])), headings).map(b => `<tr><td><span class="hw-primary">${esc(b.model?.model_name || category().name)}</span><span class="hw-secondary">${b.model ? esc(b.model.manufacturer) : "Ohne Modellführung"}${b.model?.is_active === false ? " · Modell inaktiv" : ""}</span></td><td class="hw-number">${fmt(b.lager)}</td><td class="hw-number">${fmt(b.buero)}</td><td class="hw-number hw-primary">${fmt(b.total)}</td><td>${b.lager < 0 || b.buero < 0 ? chip("Unterdeckung klären", "warning") : '<span class="hw-muted">–</span>'}</td><td>${canEdit ? `<button class="hw-link" data-book="${b.model_id || 0}">Buchen →</button>` : ""}</td></tr>`);
        }
        $("hwCaption").textContent = `${category().name} · ${state.tab === "stock" ? "Bestand" : state.tab === "models" ? "Modelle" : "Buchungsjournal"}`;
        const sort = currentSort();
        $("hwHead").innerHTML = `<tr>${headings.map(([title,key]) => key ? `<th scope="col" aria-sort="${sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="ui-table-sort-button" data-sort="${key}">${title}<span data-sort-indicator aria-hidden="true"></span></button></th>` : '<th scope="col"><span class="ui-visually-hidden">Aktionen</span></th>').join("")}</tr>`;
        $("hwBody").innerHTML = rows.join("") || `<tr><td colspan="${headings.length}" class="hw-empty">${query || holder || status ? "Keine passenden Einträge. Suche oder Filter anpassen." : "Hier sind noch keine Einträge vorhanden."}</td></tr>`;
        $("hwCount").textContent = `${fmt(rows.length)} ${state.tab === "journal" ? "Buchungen" : state.tab === "models" ? "Modelle" : serial() ? "Geräte" : "Bestände"}`;
    }
    const field = (name,title,value = "",extra = "") => `<label>${title}<input class="ui-input" name="${name}" value="${esc(value)}" ${extra}></label>`;
    const select = (name,title,options,value) => `<label>${title}<select class="ui-input" name="${name}">${options.map(([key,text]) => `<option value="${esc(key)}" ${String(key) === String(value) ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
    const reason = () => field("reason", "Begründung", "", 'required minlength="3" maxlength="500" placeholder="Was wurde geändert und warum?"');
    const modelOptions = (code, current) => state.models.filter(m => m.category_code === code && (m.is_active || sameId(m.model_id, current))).map(m => [m.model_id,`${modelName(m)}${m.is_active ? "" : " (inaktiv)"}`]);
    function editor(title, fields, action, context, submitLabel = "Speichern") {
        if (!canEdit) return;
        $("hwEditorTitle").textContent = title;
        $("hwFields").innerHTML = fields;
        $("hwFields").disabled = false;
        $("hwForm").oninput = null;
        $("hwForm").querySelector('[type="submit"]').textContent = submitLabel;
        $("hwForm").querySelector('[type="submit"]').disabled = false;
        submitAction = action; editing = context; blocked = false; confirmation = null;
        $("hwEditor").showModal();
    }
    function timeline(events) {
        if (!events.length) return '<p class="hw-muted">Noch keine Änderungen dokumentiert.</p>';
        const titles = {serial_number:"Seriennummer", identifier:"Kennung", model_id:"Modell", category_code:"Kategorie", status:"Status", holder_type:"Verbleib", mobile_role:"Rolle Mobil", comment:"Kommentar", manufacturer:"Hersteller", model_name:"Modellname", is_active:"Aktiv"};
        const display = (key,value,obj) => key === "model_id" ? modelName(obj.model) : typeof value === "boolean" ? (value ? "Ja" : "Nein") : labels[value] || value || "–";
        return `<ol class="hw-timeline">${events.map(e => {
            const changes = e.before ? Object.entries(titles).filter(([key]) => H.encode(e.before[key]) !== H.encode(e.after[key])).map(([key,title]) => `<div>${title}: ${esc(display(key,e.before[key],e.before))} → ${esc(display(key,e.after[key],e.after))}</div>`).join("") : "";
            return `<li><strong>${esc(labels[e.action] || e.action)}</strong><span class="hw-secondary">${date(e.created_at)} · Akteur #${esc(e.actor_id)}</span><p>${esc(e.reason || "Erstmalig erfasst")}</p>${changes ? `<details><summary>Änderungen anzeigen</summary>${changes}</details>` : ""}</li>`;
        }).join("")}</ol>`;
    }
    async function detail(kind,id) {
        const key = `${kind}/${id}`, sequence = ++detailId, code = state.category;
        $("hwDetailContent").innerHTML = '<header class="hw-dialog-head"><h2 id="hwDetailTitle">Details werden geladen …</h2><button class="ui-icon-button" data-close="hwDetail" aria-label="Details schließen">×</button></header>';
        if (!$("hwDetail").open) $("hwDetail").showModal();
        try {
            const [record, events] = await Promise.all([
                kind === "assets" ? get(key) : all("models", {category_code:code}), all(`${key}/events`)]);
            if (sequence !== detailId) return;
            let obj;
            if (kind === "assets") {
                obj = record;
                const list = state.assets.get(code) || [];
                const index = list.findIndex(a=>sameId(a.asset_id,id));
                if (index >= 0) list[index] = obj;
            } else {
                state.models=state.models.filter(m=>m.category_code !== code).concat(record);
                obj=record.find(m=>sameId(m.model_id,id));
                if (!obj) throw new Error("Das Modell ist nicht mehr vorhanden.");
            }
            activeDetail=obj;
            const isAsset = kind === "assets";
            const info = isAsset ? [["Kategorie",state.categories.find(c=>c.category_code === obj.category_code)?.name || obj.category_code], ["Modell", modelName(obj.model)], ["Seriennummer",obj.serial_number || "Nicht erfasst"], ["Verbleib",labels[obj.holder_type] || "–"],
                ...(["PC","NB"].includes(obj.category_code) ? [["Rolle Mobil",labels[obj.mobile_role]], ["Aktuelle Kennung",obj.identifier || "–"]] : [])] : [["Hersteller",obj.manufacturer],["Modell",obj.model_name],["Kategorie",category().name],["Status",obj.is_active ? "Aktiv" : "Inaktiv"]];
            const actions = isAsset ? `<button class="btn btn-secondary" data-edit-asset="${id}">Stammdaten bearbeiten</button>${obj.status !== "ARCHIVIERT" ? `<button class="ui-tool-btn" data-asset-action="move" data-id="${id}">Umbuchen</button><button class="ui-tool-btn" data-asset-action="${obj.status === "AKTIV" ? "deactivate" : "reactivate"}" data-id="${id}">${obj.status === "AKTIV" ? "Deaktivieren" : "Reaktivieren"}</button>${obj.status === "AKTIV" && ["PC","NB"].includes(obj.category_code) ? `<button class="ui-tool-btn" data-asset-action="identifier" data-id="${id}">Kennung wechseln</button>` : ""}${obj.status === "DEAKTIVIERT" ? `<button class="ui-tool-btn" data-asset-action="archive" data-id="${id}">Archivieren</button>` : ""}` : ""}` : `<button class="btn btn-secondary" data-edit-model="${id}">Modell bearbeiten</button>`;
            $("hwDetailContent").innerHTML = `<header class="hw-dialog-head"><div><p class="hw-eyebrow">${isAsset ? `GERÄT #${id}` : "MODELL"}</p><h2 id="hwDetailTitle">${esc(isAsset ? obj.identifier || obj.serial_number || category().name : obj.model_name)}</h2><span class="hw-secondary">${esc(isAsset ? modelName(obj.model) : obj.manufacturer)}</span></div><button class="ui-icon-button" type="button" data-close="hwDetail" aria-label="Details schließen">×</button></header><div class="hw-detail-body">${isAsset ? `<div>${statusChip(obj.status)} ${obj.status_comment ? `<p class="hw-secondary">${esc(obj.status_comment)}</p>` : ""}</div>` : ""}<dl class="hw-detail-grid">${info.map(([title,value]) => `<div><dt>${title}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>${canEdit ? `<div class="hw-detail-actions">${actions}</div>` : ""}${isAsset && obj.comment ? `<h3>Kommentar</h3><p style="white-space:pre-wrap">${esc(obj.comment)}</p>` : ""}${isAsset && obj.identifier_history?.length ? `<h3>Kennungshistorie</h3>${obj.identifier_history.map(h => `<div><strong>${esc(h.identifier)}</strong><span class="hw-secondary">${date(h.assigned_at)} → ${h.released_at ? date(h.released_at) : "aktuell vergeben"}</span></div>`).join("")}` : ""}<h3>Verlauf</h3>${timeline(events)}</div>`;
        } catch(e) { if (sequence !== detailId) return; $("hwDetailContent").innerHTML = `<header class="hw-dialog-head"><h2 id="hwDetailTitle">Details</h2><button class="ui-icon-button" data-close="hwDetail" aria-label="Details schließen">×</button></header><div class="hw-detail-body"><p role="alert">${esc(e.message)}</p></div>`; }
    }
    function editModel(obj) {
        $("hwDetail").close();
        const code = state.category;
        editor(obj ? "Modell bearbeiten" : "Modell anlegen", field("manufacturer","Hersteller",obj?.manufacturer || "",'required maxlength="100"') + field("model_name","Modellname",obj?.model_name || "",'required maxlength="200"') + (obj ? select("is_active","Status",[["true","Aktiv"],["false","Inaktiv"]],String(obj.is_active)) + reason() : ""), data => {
            const payload = {manufacturer:data.get("manufacturer").trim(), model_name:data.get("model_name").trim()};
            if (!payload.manufacturer || !payload.model_name) throw new Error("Hersteller und Modellname ausfüllen.");
            if (obj) Object.assign(payload, {is_active:data.get("is_active") === "true", expected_revision:obj.revision, reason:data.get("reason").trim()});
            else payload.category_code = code;
            return {method:obj ? "PATCH" : "POST", path:obj ? `models/${obj.model_id}` : "models", payload};
        }, {kind:"models",id:obj?.model_id});
    }
    function editAsset(obj) {
        $("hwDetail").close();
        const code = obj?.category_code || state.category;
        const computer = ["PC","NB"].includes(code), options = modelOptions(code,obj?.model_id);
        if (!options.length) { error("Bitte zuerst ein aktives Modell in dieser Kategorie anlegen."); state.tab = "models"; render(); return; }
        const categoryField = obj && computer ? select("category_code","Kategorie",[["PC","Desktop-PC"],["NB","Notebook"]],code) : "";
        editor(obj ? "Stammdaten bearbeiten" : "Gerät erfassen", categoryField + select("model_id","Modell",options,obj?.model_id) + field("serial_number",`Seriennummer${computer ? " (optional)" : ""}`,obj?.serial_number || "",`${computer ? "" : "required"} maxlength="100"`) +
            (!obj ? `<div class="hw-form-row">${select("status","Status",[["AKTIV","Aktiv"],["DEAKTIVIERT","Deaktiviert"]],"DEAKTIVIERT")}${select("holder_type","Verbleib",[["LAGER","Lager"],["BUERO","Büro"]],"LAGER")}</div>${computer ? field("identifier","Rechnerkennung","",'maxlength="100"') : ""}<div id="hwStatusReason">${field("status_comment","Begründung der Deaktivierung","",'minlength="3" maxlength="500" required')}</div>` : "") +
            (computer ? select("mobile_role","Rolle Mobil",[["UNBEKANNT","Unbekannt"],["JA","Ja"],["NEIN","Nein"]],obj?.mobile_role || "UNBEKANNT") : "") + `<label>Kommentar (optional)<textarea class="ui-input" rows="3" name="comment" maxlength="4000">${esc(obj?.comment || "")}</textarea></label>` + (obj ? reason() : ""), data => {
                const targetCode = data.get("category_code") || code;
                const targetModel = state.models.find(m => sameId(m.model_id,data.get("model_id")) && m.category_code === targetCode);
                if (!targetModel) throw new Error("Bitte ein Modell der gewählten Kategorie auswählen.");
                const payload = {model_id:targetModel.model_id, serial_number:data.get("serial_number").trim() || null, comment:data.get("comment").trim() || null};
                if (computer) payload.mobile_role=data.get("mobile_role");
                if (obj) {
                    Object.assign(payload, {expected_revision:obj.revision, reason:data.get("reason").trim()});
                    if (targetCode !== code) payload.category_code=targetCode;
                } else {
                    Object.assign(payload, {category_code:code, status:data.get("status"), holder_type:data.get("holder_type")});
                    if (payload.status === "DEAKTIVIERT") payload.status_comment=data.get("status_comment").trim();
                    if (computer && payload.status === "AKTIV") {
                        payload.identifier=data.get("identifier").trim();
                        if (!payload.identifier) throw new Error("Aktive Rechner benötigen eine Kennung.");
                    }
                }
                return {method:obj ? "PATCH" : "POST",path:obj ? `assets/${obj.asset_id}` : "assets",payload};
            }, {kind:"assets",id:obj?.asset_id});
        const form = $("hwForm");
        form.elements.model_id.required = true;
        if (obj && computer) form.elements.category_code.addEventListener("change", () => {
            const values = modelOptions(form.elements.category_code.value,form.elements.category_code.value === code ? obj.model_id : null);
            form.elements.model_id.innerHTML = values.length ? values.map(([id,text])=>`<option value="${id}">${esc(text)}</option>`).join("") : '<option value="">Kein aktives Modell vorhanden</option>';
        });
        if (!obj) {
            const statusInput = form.elements.status, identifierInput = form.elements.identifier;
            statusInput.addEventListener("change",() => {
                const deactivated = statusInput.value === "DEAKTIVIERT";
                $("hwStatusReason").hidden = !deactivated;
                form.elements.status_comment.required = deactivated;
                if (identifierInput) { identifierInput.required = !deactivated; identifierInput.disabled = deactivated; if(deactivated) identifierInput.value = ""; }
            });
            statusInput.dispatchEvent(new Event("change"));
        }
    }
    function assetAction(id,action) {
        const obj = sameId(activeDetail?.asset_id,id) ? activeDetail : (state.assets.get(state.category) || []).find(a => sameId(a.asset_id,id));
        if (!obj) return;
        $("hwDetail").close();
        const computer = ["PC","NB"].includes(obj.category_code);
        const titles = {move:"Gerät umbuchen",deactivate:"Gerät deaktivieren",reactivate:"Gerät reaktivieren",identifier:"Kennung wechseln",archive:"Gerät archivieren"};
        const note = action === "deactivate" ? "Die Kennung wird freigegeben." : action === "archive" ? "Die Archivierung ist endgültig." : "";
        editor(titles[action], `<p>${esc(obj.identifier || obj.serial_number || `Gerät #${obj.asset_id}`)} · ${esc(modelName(obj.model))}</p>${note ? `<p class="hw-preview-result">${note}</p>` : ""}` + (action === "move" ? select("holder_type","Neuer Verbleib",[[obj.holder_type === "LAGER" ? "BUERO" : "LAGER",obj.holder_type === "LAGER" ? "Büro" : "Lager"]]) : "") + ((action === "reactivate" && computer) || action === "identifier" ? field("identifier","Neue Rechnerkennung","",'required maxlength="100"') : "") + reason(), data => {
            const payload = {expected_revision:obj.revision, reason:data.get("reason").trim()};
            if (action === "move") payload.holder_type=data.get("holder_type");
            if (data.has("identifier")) payload.identifier=data.get("identifier").trim();
            return {method:"POST",path:`assets/${obj.asset_id}/${action}`,payload};
        }, {kind:"assets",id:obj.asset_id}, {move:"Umbuchen",deactivate:"Deaktivieren",reactivate:"Reaktivieren",identifier:"Kennung wechseln",archive:"Archivieren"}[action]);
    }
    function book(modelId) {
        const pools = balances();
        const options = pools.map(b => [b.model_id || 0,modelName(b.model)]);
        if (!options.length) { error("Bitte zuerst ein Modell anlegen."); state.tab="models"; render(); return; }
        const code = state.category;
        const modelSelect = hasModel() ? select("model_id","Modell",options,modelId ?? options[0][0]) : '<input type="hidden" name="model_id" value="0">';
        editor("Bestand buchen", modelSelect + select("movement_type","Buchungsart",[["ZUGANG","Zugang"],["ABGANG","Abgang"],["UMBUCHUNG","Lager / Büro umbuchen"],["KORREKTUR","Inventur · gezählten Bestand erfassen"]],"ZUGANG") + '<div class="hw-form-row">' + select("holder_type","Verbleib / Quelle",[["LAGER","Lager"],["BUERO","Büro"]],"LAGER") + field("quantity","Menge","1",'required inputmode="numeric" pattern="[0-9]+" maxlength="20"') + '</div>' + reason() + '<div id="hwProjection" class="hw-preview-result" aria-live="polite"></div>', data => {
            const b = pools.find(b => sameId(b.model_id || 0,data.get("model_id")));
            if (!b) throw new Error("Bitte einen Bestand auswählen.");
            const type = data.get("movement_type"), holder = data.get("holder_type");
            const quantity = H.integer(data.get("quantity"),type === "KORREKTUR" ? 0n : 1n);
            if (type === "ZUGANG" && b.model?.is_active === false) throw new Error("Zugänge erfordern ein aktives Modell.");
            const payload = {category_code:code, model_id:b.model_id, expected_revision:b.revision, reason:data.get("reason").trim()};
            if (type === "KORREKTUR") Object.assign(payload,{holder_type:holder,counted_quantity:quantity});
            else Object.assign(payload,{movement_type:type,quantity,from_holder_type:type === "ZUGANG" ? null : holder,
                to_holder_type:type === "ABGANG" ? null : type === "UMBUCHUNG" ? (holder === "LAGER" ? "BUERO" : "LAGER") : holder});
            return {method:"POST",path:type === "KORREKTUR" ? "stock/corrections" : "stock/movements",payload};
        }, {kind:"stock"}, "Buchen");
        const form = $("hwForm");
        const projection = () => {
            try {
                const data = new FormData(form), b = pools.find(b => sameId(b.model_id || 0,data.get("model_id")));
                const key = data.get("holder_type") === "LAGER" ? "lager" : "buero", type = data.get("movement_type");
                const q = H.integer(data.get("quantity"),type === "KORREKTUR" ? 0n : 1n);
                const delta = type === "KORREKTUR" ? q-b[key] : type === "ZUGANG" ? q : -q;
                const negative = ["ABGANG","UMBUCHUNG"].includes(type) && b[key]+delta < 0n;
                const newLager = b.lager + (key === "lager" ? delta : type === "UMBUCHUNG" ? q : 0n);
                const newBuero = b.buero + (key === "buero" ? delta : type === "UMBUCHUNG" ? q : 0n);
                $("hwProjection").innerHTML = `<strong>Lager ${fmt(b.lager)} → ${fmt(newLager)} · Büro ${fmt(b.buero)} → ${fmt(newBuero)}</strong>${type === "KORREKTUR" ? `<br>Inventurdifferenz: ${delta > 0n ? "+" : ""}${fmt(delta)} Stück.` : ""}${negative ? '<br>Unterdeckung: Bestätigung nach Prüfung der Buchung erforderlich.' : ""}${type === "ZUGANG" && b.model?.is_active === false ? '<br>Für dieses inaktive Modell ist kein Zugang möglich.' : ""}`;
                $("hwProjection").classList.toggle("hw-warning",negative);
            } catch (_) { $("hwProjection").textContent="Bitte eine gültige Stückzahl eingeben."; }
        };
        form.oninput = projection;
        projection();
    }
    function clearFormError() {
        $("hwFormError")?.remove();
        for (const input of $("hwFields").querySelectorAll('[aria-invalid]')) input.removeAttribute("aria-invalid");
    }
    function showFormError(failure, operation) {
        clearFormError();
        const conflict = failure.code === "revision_conflict";
        blocked = conflict || failure.uncertain;
        const warnings = failure.code === "confirmation_required" ? failure.warnings : [];
        confirmation = warnings.length ? {fingerprint:H.encode(operation),warnings} : null;
        const explanation = conflict ? "Der Bestand wurde zwischenzeitlich geändert. Aktuellen Stand laden und die Eingaben erneut prüfen." : failure.message;
        const warningText = warnings.map(w => `<p>${esc(labels[w.holder_type] || w.holder_type)}: ${fmt(w.available)} vorhanden, ${fmt(w.requested)} angefordert, danach ${fmt(w.projected_balance)}.</p>`).join("");
        $("hwFields").insertAdjacentHTML("beforeend",`<div id="hwFormError" class="hw-error" role="alert"><p>${esc(explanation)}</p>${warningText}${warnings.length ? '<label class="hw-confirm"><input type="checkbox" name="acknowledge" value="yes" required>Ich bestätige die Unterdeckung für diese Buchung.</label>' : ""}${blocked ? '<button type="button" class="btn btn-secondary" data-reconcile>Aktuellen Stand prüfen</button>' : ""}</div>`);
        for (const name of failure.fields || []) $("hwForm").elements.namedItem(name)?.setAttribute("aria-invalid","true");
        $("hwForm").querySelector('[type="submit"]').disabled = blocked;
        $("hwFormError").scrollIntoView({block:"nearest"});
    }
    async function reconcile() {
        if (busy) return;
        const context = editing;
        $("hwEditor").close();
        if (context.kind === "stock") state.tab="journal";
        await refresh();
        if (state.ready && context.id) await detail(context.kind,context.id);
        error("Aktuellen Stand und Verlauf prüfen, bevor eine weitere Änderung erfasst wird.");
    }
    $("hwForm").addEventListener("input", event => {
        if (event.target.name !== "acknowledge" && !blocked) { confirmation=null; clearFormError(); }
    });
    $("hwForm").addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || blocked) return;
        const form = event.target;
        let operation;
        try {
            const data = new FormData(form);
            if (data.has("reason") && (data.get("reason").trim().length < 3 || /[\x00-\x1f\x7f]/.test(data.get("reason")))) throw new Error("Bitte eine Begründung mit mindestens drei Zeichen ohne Steuerzeichen eingeben.");
            operation = submitAction(data);
            const payload = {...operation.payload};
            if (confirmation?.fingerprint === H.encode(operation) && data.get("acknowledge") === "yes") {
                payload.acknowledged_warnings=confirmation.warnings.map(w=>w.confirmation_key);
            }
            clearFormError();
            busy=true;
            $("hwFields").disabled=true;
            for (const button of form.querySelectorAll("button")) button.disabled=true;
            const result = await request(operation.method,operation.path,payload);
            $("hwEditor").close();
            if (editing.kind === "assets") state.category=result.category_code;
            $("hwMessage").textContent=result.movement === null ? "Bestand unverändert." : "Gespeichert.";
            $("hwMessage").hidden=false;
            window.setTimeout(()=>{ $("hwMessage").hidden=true; },5000);
            // Keine optimistischen Bestände: nach bestätigtem Schreiben alle betroffenen Lesedaten erneuern.
            await refresh();
        } catch(failure) {
            showFormError(failure,operation);
        } finally {
            busy=false;
            $("hwFields").disabled=false;
            for (const button of form.querySelectorAll("button")) button.disabled=false;
            form.querySelector('[type="submit"]').disabled=blocked;
        }
    });
    document.addEventListener("click", e => {
        const button = e.target.closest("button"); if (!button) return;
        const d = button.dataset;
        if(d.sort && state.ready) {
            const sort = currentSort();
            sort.dir = sort.key === d.sort && sort.dir === "asc" ? "desc" : "asc";
            sort.key = d.sort;
            render();
            $("hwHead").querySelector(`[data-sort="${d.sort}"]`).focus({preventScroll:true});
        }
        if(d.close && !busy) $(d.close).close();
        if(button.hasAttribute("data-reconcile")) reconcile();
        if(d.category) { state.category=d.category; state.tab="stock"; $("hwSearch").value=""; $("hwHolder").value=""; $("hwStatus").value=""; loadCategory(); }
        if(d.tab) { state.tab=d.tab; $("hwSearch").value=""; loadCategory(); }
        if(d.asset) detail("assets",d.asset);
        if(d.model) detail("models",d.model);
        if(d.book !== undefined && state.ready) book(d.book);
        if(d.editAsset) editAsset(activeDetail);
        if(d.editModel) editModel(activeDetail);
        if(d.assetAction) assetAction(d.id,d.assetAction);
    });
    $("hwSearch").addEventListener("input",()=>{ if(state.ready) render(); });
    for (const id of ["hwHolder","hwStatus"]) $(id).addEventListener("change",()=>{ if(state.ready) render(); });
    $("hwCreate").addEventListener("click",()=>{ if(state.tab === "models") editModel(); else if(serial()) editAsset(); else book(); });
    $("hwReload").addEventListener("click",refresh);
    // Native Dialoge liefern Escape, Fokusbegrenzung und Rückgabe des Fokus.
    for (const id of ["hwDetail","hwEditor"]) {
        window.SofaDialog.closeOnBackdrop($(id),()=>{ if(!busy) $(id).close(); });
        $(id).addEventListener("cancel",event=>{ if(busy) event.preventDefault(); });
    }
    $("hwDetail").addEventListener("close",()=>{ ++detailId; });
    window.addEventListener("sofa:authz-updated",()=>{
        canEdit=window.hasPerm("SOFA-PAGE-HW") && window.hasPerm("SOFA-FN-HW-EDIT");
        renderChrome();
        if (!canEdit && !busy) $("hwEditor").close();
    });
    refresh();
})();
