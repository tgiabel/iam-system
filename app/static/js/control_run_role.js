// Kontrollfenster der Rollenkontrolle (UX U29–U36): alle Zuweisungen der Rolle in einer Tabelle, Zugänge (+) und
// Entzüge (−) im Zeitraum markiert, die Prozesse dazu als Karten rechts neben der Tabelle mit Verbinder zur Zeile,
// der Rolleninhalt als Leiste links. Unauffällige Zuweisungen werden bestätigt, einzeln oder als Auswahl (O5).
// Gerüst, Kopf, Editor und Nachrichten in control_run.js; Logik in control_role_model.js.
(function () {
    "use strict";

    window.ControlRunViews = window.ControlRunViews || {};
    window.ControlRunViews.ROLE = function (kit) {
        const { ctx, state, M, C, $, root, esc, chip, day, icons, sortTh, rowShell, facts } = kit;
        const { CHECK, CHECK_CIRCLE, LOCK, WARN, HISTORY, DOC } = icons;

        const SPAN = 7;
        const COLS = `<colgroup><col class="ctr-col-mark"><col class="ctr-col-break"><col><col class="crl-col-primary">`
            + `<col class="crl-col-status"><col class="crl-col-check"><col class="ctr-col-actions"></colgroup>`;
        const SIGNS = { ADDED: "+", REMOVED: "−" };
        const view = { railOpen: false, lastSelected: null, hover: null };
        let resizeTimer = null;

        const evidence = () => state.run?.evidence || {};
        const content = () => M.contentRow(state.rows);
        const isPrimaryRole = () => evidence().role?.type === "PRIMARY";
        const shortName = name => C.shortName(name);
        const german = value => day(value);

        // ---------- Tabelle ----------

        function selectAllButton(rows) {
            const selectable = rows.filter(row => M.selectable(row) && kit.canEdit(row));
            if (!selectable.length) return "";
            const chosen = selectable.filter(row => state.selected.has(row.id)).length;
            const checked = chosen === 0 ? "false" : chosen === selectable.length ? "true" : "mixed";
            return `<button type="button" class="crl-check is-all" role="checkbox" aria-checked="${checked}" data-select-all `
                + `title="Alle gezeigten unauffälligen wählen (${selectable.length})" aria-label="Alle gezeigten wählen">`
                + `${checked === "true" ? CHECK : checked === "mixed" ? '<span class="crl-dash"></span>' : ""}</button>`;
        }

        function head(rows) {
            const ev = evidence();
            const scope = [`${ev.assignments ?? "–"} aktuell`, ev.added ? `+${ev.added}` : "", ev.removed ? `−${ev.removed}` : ""].filter(Boolean).join(" · ");
            const table = `<table class="ctr-table crl-table">${COLS}<thead>
                <tr class="ctr-groups"><th class="ctr-mark" rowspan="2">${selectAllButton(rows)}</th>`
                    + `<th colspan="6" class="ctr-group ctr-edge-l ctr-edge-r"><strong>Zuweisungen</strong><span class="ctr-group-count">${esc(scope)}</span></th></tr>
                <tr class="ctr-cols"><th class="ctr-edge-l"></th>${sortTh("person", "Person")}${sortTh("primary", "Hauptrolle · Team")}`
                    + `${sortTh("status", "Zuweisung")}${sortTh("finding", "Prüfung")}<th class="ctr-edge-r"><span class="ui-visually-hidden">Aktionen</span></th></tr>
            </thead></table>`;
            const lane = `<div class="crl-lane-head"><strong>Prozesse im Zeitraum</strong><span>${ev.processes ?? 0}</span></div>`;
            return `<div class="crl-layout">${table}${lane}</div>`;
        }

        function personCell(row) {
            const person = row.person || {};
            // E2: eigene Zuweisung oder ein Prozess, den der Prüfer selbst ausgelöst hat.
            const self = M.primary(row).self_affected ? chip(person.id === ctx.me?.id ? "Eigene" : "Selbst ausgelöst", "accent") : "";
            const meta = [person.pnr, person.is_active === false ? `ausgetreten ${german(person.exit_date)}` : ""].filter(Boolean).join(" · ");
            return `<td><span class="ctr-person"><span>${esc(person.name)}</span>${self}</span><small class="ctr-sub">${esc(meta)}</small></td>`;
        }

        function checkCell(row) {
            const item = M.primary(row);
            const state_ = M.rowState(row);
            if (item.decision) {
                const label = M.decisionLabel(item.decision, row);
                if (!item.finding_code && !item.flag) return `<span class="crl-confirmed">${esc(label)}</span>`;
                return `<span class="ctr-finding">${esc(M.classOf(row).label)}</span><small class="ctr-sub">${esc(label)}</small>`;
            }
            const skipped = M.driftOf(row).some(entry => entry.state === "SKIPPED");
            const hint = skipped ? `<small class="ctr-sub crl-drift-hint">Paket: übersprungen</small>` : "";
            if (state_ === "open") return `<span class="ctr-finding">${esc(M.classOf(row).label)}</span>${hint}`;
            if (state_ === "blocked") {
                const who = M.deciders(row, kit.verdictRun()).map(person => shortName(person.name)).join(", ") || "niemand";
                return `<span class="crl-blocked">Eigene Position</span><small class="ctr-sub">${esc(who)}</small>`;
            }
            if (state_ === "info") return `<span class="ctr-sub">Entzug läuft</span>`;
            if (state_ === "removed") return `<span class="ctr-sub">entzogen</span>`;
            return `<span class="ctr-sub">Unauffällig</span>${hint}`;
        }

        function assignmentRow(row) {
            const person = row.person || {};
            const change = M.changeOf(row);
            const sign = change ? `<span class="ctr-sign crl-sign is-${change.toLowerCase()}" title="${change === "ADDED" ? "Im Zeitraum zugewiesen" : "Im Zeitraum entzogen"}">${SIGNS[change]}</span>` : "";
            const procs = row.processes.length ? `<span class="crl-proc-count" title="Prozesse im Zeitraum">${HISTORY}${row.processes.length}</span>` : "";
            const cells = `<td class="ctr-gutter">${sign}</td>${personCell(row)}`
                + `<td>${esc(person.primary_role || "–")}<small class="ctr-sub">${esc(person.team || "")}</small></td>`
                + `<td><span class="ctr-access is-${esc(String(row.payload.status).toLowerCase())}">${esc(M.ROLE_STATUS[row.payload.status] || row.payload.status)}</span>${procs}`
                + `<small class="ctr-sub">${esc(M.statusText(row))}</small></td>`
                + `<td>${checkCell(row)}</td>`;
            return rowShell(row, cells, SPAN);
        }

        function table(rows) {
            const body = rows.length ? rows.map(assignmentRow).join("")
                : `<tr><td class="ctr-mark"></td><td colspan="${SPAN - 1}" class="ui-list-empty">Keine Zuweisungen</td></tr>`;
            return `<table class="ctr-table crl-table" aria-label="Zuweisungen">${COLS}<tbody>${body}</tbody></table>`;
        }

        // Status links: Kästchen zum Bestätigen (unauffällig und offen), Schloss bei eigenen Positionen (E2).
        function mark(row) {
            if (row.kind !== "ASSIGNMENT") return null;
            const rowState = M.rowState(row);
            if (rowState === "pending" && kit.canEdit(row)) {
                const chosen = state.selected.has(row.id);
                return `<button type="button" class="crl-check" role="checkbox" aria-checked="${chosen}" data-select="${row.id}" `
                    + `title="Zum Bestätigen wählen" aria-label="${esc(row.person?.name || "")} zum Bestätigen wählen">${chosen ? CHECK : ""}</button>`;
            }
            if (rowState === "blocked") {
                const asked = (M.primary(row).assist || []).map(entry => entry.to.name);
                const tip = [M.verdictOf(row, kit.verdictRun()).text, asked.length ? `Angefragt: ${asked.join(", ")}` : ""].filter(Boolean).join(" · ");
                return kit.statusIcon("blocked", LOCK, tip);
            }
            return null;
        }

        function rowClass(row) {
            const change = M.changeOf(row);
            return [change === "ADDED" ? "is-added" : "", change === "REMOVED" ? "is-removed" : "", state.selected.has(row.id) ? "is-selected" : ""]
                .filter(Boolean).join(" ");
        }

        // ---------- Prozesskarten neben der Tabelle ----------

        const EFFECT_SIGNS = { add: "+", request: "+", remove: "−", revoke: "−", rollback: "↺", cancel: "×", plan: "◷" };

        function cardHtml(card) {
            const process = card.process;
            const initiator = process.initiator ? `ausgelöst von ${shortName(process.initiator.name)}` : "";
            const self = card.self ? chip("selbst", "accent") : "";
            return `<article class="crl-card is-${card.effect.kind}" data-card="${card.id}" data-anchor="${card.anchor ?? ""}" tabindex="0" `
                + `aria-label="${esc(`${process.label} #${process.id}, ${card.person?.name || ""}: ${card.effect.text}`)}">`
                + `<header><span class="crl-eff">${EFFECT_SIGNS[card.effect.kind] || "·"}</span><strong>${esc(process.label)}</strong>`
                + `<span class="ui-table-mono">#${process.id}</span><time>${esc(german(card.effect.at))}</time></header>`
                + `<p><span class="crl-card-person">${esc(card.person?.name || "–")}</span> · ${esc(card.effect.text)}</p>`
                + `<p class="ctr-sub">${esc(initiator)}${self}</p></article>`;
        }

        function lane() {
            const cards = M.processCards(state.items, state.rows);
            const loose = cards.filter(card => card.anchor === null);
            return `<div class="crl-lane" id="crl-lane"><svg class="crl-links" id="crl-links" aria-hidden="true"></svg>`
                + cards.filter(card => card.anchor !== null).map(cardHtml).join("")
                + (loose.length ? `<div class="crl-loose" id="crl-loose"><span class="ctr-ed-label">Ohne Zuweisung</span>${loose.map(cardHtml).join("")}</div>` : "")
                + `</div>`;
        }

        // Karten an die Höhe ihrer Zeile setzen; überlappende rücken nach unten. Verbinder als Kurve von der Zeile zur Karte.
        function layoutLane() {
            const laneEl = $("crl-lane");
            const svg = $("crl-links");
            if (!laneEl || !svg || !laneEl.offsetParent) return;
            const base = laneEl.getBoundingClientRect().top;
            const gap = 6;
            const reach = parseFloat(getComputedStyle(laneEl).paddingLeft) || 24;
            const placed = [...laneEl.querySelectorAll(".crl-card[data-anchor]:not([data-anchor=''])")].map(card => {
                const rowEl = root.querySelector(`tr.ctr-row[data-row="${card.dataset.anchor}"]`);
                return { card, rowEl, top: rowEl ? rowEl.getBoundingClientRect().top - base : null };
            });
            placed.forEach(entry => { entry.card.hidden = entry.top === null; });
            const visible = placed.filter(entry => entry.top !== null).sort((a, b) => a.top - b.top);
            let cursor = 0;
            const paths = [];
            visible.forEach(entry => {
                const top = Math.max(entry.top, cursor);
                entry.card.style.top = `${top}px`;
                cursor = top + entry.card.offsetHeight + gap;
                const rowMid = entry.top + entry.rowEl.offsetHeight / 2;
                const cardMid = top + 16;
                const linked = view.hover && (view.hover === entry.card.dataset.card || view.hover === `r${entry.card.dataset.anchor}`);
                paths.push(`<path class="${linked ? "is-linked" : ""}" data-link="${entry.card.dataset.card}" `
                    + `d="M0 ${rowMid} C ${reach * 0.6} ${rowMid}, ${reach * 0.4} ${cardMid}, ${reach} ${cardMid}"/>`);
            });
            const loose = $("crl-loose");
            if (loose) {
                loose.style.top = `${cursor + 12}px`;
                cursor += 12 + loose.offsetHeight;
            }
            const tableEl = root.querySelector("#ctr-body .crl-table");
            const height = Math.max(cursor, tableEl ? tableEl.offsetHeight : 0);
            laneEl.style.height = `${height}px`;
            svg.setAttribute("height", String(height));
            svg.setAttribute("width", String(reach));
            svg.innerHTML = paths.join("");
        }

        // Karte ↔ Zeile gemeinsam hervorheben.
        function setHover(key) {
            if (view.hover === key) return;
            view.hover = key;
            root.querySelectorAll(".is-linked").forEach(el => el.classList.remove("is-linked"));
            if (!key) return;
            const anchor = key.startsWith("r") ? key.slice(1) : root.querySelector(`.crl-card[data-card="${key}"]`)?.dataset.anchor;
            if (!anchor) return;
            root.querySelector(`tr.ctr-row[data-row="${anchor}"]`)?.classList.add("is-linked");
            root.querySelectorAll(`.crl-card[data-anchor="${anchor}"]`).forEach(card => {
                card.classList.add("is-linked");
                root.querySelector(`[data-link="${card.dataset.card}"]`)?.classList.add("is-linked");
            });
        }

        root.addEventListener("mouseover", event => {
            const card = event.target.closest(".crl-card");
            const row = event.target.closest("tr.ctr-row");
            setHover(card ? card.dataset.card : row ? `r${row.dataset.row}` : null);
        });
        window.addEventListener("resize", () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                dockRail();
                layoutLane();
            }, 120);
        });

        // ---------- Rolleninhalt (Leiste links) ----------

        function changesHtml(payload) {
            const changes = payload.changes || [];
            if (!changes.length) return `<p class="ctr-origin-empty">Keine Änderungen im Zeitraum</p>`;
            // Aktionen ADDED, REMOVED und REQUIREMENT_CHANGED (Bereitstellung, mit old_requirement; SD-API 9.0).
            return `<ol class="crl-changes">${changes.map(change => {
                const kind = { ADDED: "added", REMOVED: "removed" }[change.action] || "changed";
                const sign = { added: "+", removed: "−", changed: "~" }[kind];
                const where = change.role.id === payload.role.id ? "" : ` · an ${esc(change.role.name)}, geerbt`;
                const requirement = kind === "changed"
                    ? `<small class="ctr-sub">${esc(M.REQUIREMENTS[change.old_requirement] || change.old_requirement || "–")} → ${esc(M.REQUIREMENTS[change.resource.requirement] || change.resource.requirement || "–")}</small>` : "";
                return `<li class="is-${kind}"><span class="crl-sign ctr-sign is-${kind}">${sign}</span>`
                    + `<div><strong>${esc(change.resource.name)}</strong> <span class="ctr-sub-inline">${esc(change.resource.system)} · ${esc(M.RESOURCE_TYPES[change.resource.type] || change.resource.type)}</span>${requirement}`
                    + `<small class="ctr-sub">${esc(C.formatDateTime(change.at))} · ${esc(change.by?.name || "")}${where}</small>`
                    + `</div></li>`;
            }).join("")}</ol>`;
        }

        // Paket bei den Inhabern (Drift beim Einfrieren, 3.1): je Ressource, bei wie vielen sie fehlt bzw. noch da ist
        // und wie viele übersprungen wurden, weil die Ressource in einem offenen Prozess hängt.
        function driftHtml(payload) {
            const lines = payload.drift_summary || [];
            if (!lines.length) return `<p class="ctr-origin-empty">Bei allen Inhabern vollständig</p>`;
            return `<ol class="crl-changes">${lines.map(line => {
                const grant = line.action === "GRANT";
                const parts = [[line.missing, grant ? "fehlt" : "noch vorhanden", "is-missing"], [line.skipped, "übersprungen", "is-skipped"]]
                    .filter(([count]) => count).map(([count, label, cls]) => `<span class="${cls}">${count} ${label}</span>`).join(" · ");
                return `<li class="${grant ? "is-added" : "is-removed"}"><span class="crl-sign ctr-sign is-${grant ? "added" : "removed"}">${grant ? "+" : "−"}</span>`
                    + `<div><strong>${esc(line.resource.name)}</strong> <span class="ctr-sub-inline">${esc(line.resource.system)}</span>`
                    + `<p class="crl-drift">${parts}</p></div></li>`;
            }).join("")}</ol><button type="button" class="ui-link-btn crl-drift-show" data-drift>Betroffene zeigen</button>`;
        }

        function packageHtml(payload) {
            return M.packageGroups(payload).map(group => `<section class="crl-pkg"><h5>${esc(group.system)}</h5><ul>`
                + group.resources.map(resource => {
                    const cls = resource.added ? "is-added" : resource.removed ? "is-removed" : "";
                    const sign = resource.added ? "+" : resource.removed ? "−" : "";
                    const inherited = resource.inherited_from ? `<span class="ctr-tag">von ${esc(resource.inherited_from.name)}</span>` : "";
                    return `<li class="${cls}"><span class="crl-pkg-sign">${sign}</span><span class="crl-pkg-name">${esc(resource.name)}`
                        + `<small class="ctr-sub ui-table-mono">${esc(resource.technical_identifier || "")}</small></span>`
                        + `<span class="crl-pkg-meta">${esc([M.RESOURCE_TYPES[resource.type], M.PROVISIONING[resource.provisioning],
                            resource.requirement === "DEFERRED" ? M.REQUIREMENTS.DEFERRED : ""].filter(Boolean).join(" · "))}${inherited}</span></li>`;
                }).join("") + `</ul></section>`).join("");
        }

        function contentFoot(row) {
            const item = M.primary(row);
            const mine = state.openId === row.id;
            if (mine && state.mode === "flag" && kit.canEdit(row)) return kit.flagPanel();
            if (mine && state.mode === "edit" && kit.canEdit(row)) return kit.editPanel(row);
            if (item.flag && !item.decision && kit.canEdit(row)) {
                return kit.assessmentHtml(row) + `<div class="crl-content-actions"><button type="button" class="btn btn-primary" data-act-content="edit">`
                    + `${icons.PENCIL}Maßnahme erfassen</button></div>`;
            }
            if (item.decision || item.flag || !kit.canEdit(row)) return kit.assessmentHtml(row);
            return `<div class="crl-content-actions"><button type="button" class="btn btn-primary" data-content-confirm>${CHECK}Inhalt bestätigen</button>`
                + `<button type="button" class="btn btn-secondary" data-act-content="flag">${WARN}Auffälligkeit erfassen</button></div>`;
        }

        function railState(row) {
            const state_ = M.rowState(row);
            if (state_ === "decided") {
                const outcome = M.outcomeOf(M.primary(row).decision, row);
                return { cls: outcome.id, svg: outcome.id === "initiated" ? icons.CLOCK : CHECK_CIRCLE, tip: outcome.label };
            }
            return { cls: "open", svg: "", tip: state_ === "open" ? "Auffälligkeit offen" : "Noch nicht bestätigt" };
        }

        function rail() {
            const row = content();
            if (!row) return "";
            const payload = row.payload;
            const role = payload.role || {};
            const changes = (payload.changes || []).length;
            const mark = railState(row);
            const parents = (role.parents || []).map(parent => parent.name).join(" → ");
            const tab = `<button type="button" class="crl-rail-tab" data-rail aria-expanded="${view.railOpen}" aria-controls="crl-rail-body" `
                + `title="Rolleninhalt ${view.railOpen ? "einklappen" : "aufklappen"}">`
                + `<span class="crl-rail-state is-${mark.cls}" title="${esc(mark.tip)}">${mark.svg}</span>`
                + `<span class="crl-rail-label">Rolleninhalt</span><span class="crl-rail-count" title="Ressourcen">${(payload.package || []).length}</span>`
                + (changes ? `<span class="crl-rail-chg" title="${changes} Änderungen im Zeitraum">±${changes}</span>` : "") + `</button>`;
            const body = `<section class="crl-rail-body" id="crl-rail-body" data-panel-host aria-label="Rolleninhalt"${view.railOpen ? "" : " hidden"}>`
                + `<header class="crl-rail-head"><div><span class="crl-eyebrow">Rolleninhalt · ${esc(role.type_label || "")}</span><h2>${esc(role.name)}</h2>`
                + (parents ? `<p class="ctr-sub">erbt von ${esc(parents)}</p>` : "")
                + `</div><button type="button" class="ui-icon-button" data-rail aria-label="Rolleninhalt schließen">&times;</button></header>`
                + `<div class="crl-rail-scroll"><h4 class="ctr-origin-head is-sofa">${HISTORY}Änderungen im Zeitraum</h4>${changesHtml(payload)}`
                + `<h4 class="ctr-origin-head is-sofa">${WARN}Paket bei den Inhabern</h4>${driftHtml(payload)}`
                + `<h4 class="ctr-origin-head is-sofa">${DOC}Paket · ${(payload.package || []).length} Ressourcen</h4>${packageHtml(payload)}</div>`
                + `<footer class="crl-rail-foot">${contentFoot(row)}</footer></section>`;
            return tab + body;
        }

        function renderRail() {
            const grid = $("ctr-grid");
            let el = $("crl-rail");
            if (!el) {
                el = document.createElement("aside");
                el.id = "crl-rail";
                el.className = "crl-rail";
                grid.prepend(el);
                grid.classList.add("has-rail");
            }
            el.classList.toggle("is-open", view.railOpen);
            el.innerHTML = rail();
            dockRail();
        }

        // Reiter an den Fensterrand: die Leiste beginnt links außerhalb des Tabellenbereichs; reicht der Seitenrand
        // nicht für den Reiter, rückt die Tabelle nach rechts.
        function dockRail() {
            const grid = $("ctr-grid");
            const el = $("crl-rail");
            if (!grid || !el) return;
            const offset = grid.getBoundingClientRect().left + window.scrollX;
            const tab = el.querySelector(".crl-rail-tab")?.offsetWidth || 42;
            el.style.left = `${-offset}px`;
            grid.style.paddingLeft = `${Math.max(0, tab + 8 - offset)}px`;
        }

        function printContent() {
            const row = content();
            if (!row) return "";
            const decision = M.primary(row).decision;
            const result = decision ? `${M.decisionLabel(decision, row)}${decision.comment ? ` – ${decision.comment}` : ""} (${decision.by?.name}, ${C.formatDateTime(decision.at)})` : "offen";
            return `<section class="crl-print-content"><h3>Rolleninhalt: ${esc(result)}</h3>${changesHtml(row.payload)}${packageHtml(row.payload)}</section>`;
        }

        // ---------- Details unter der Zeile ----------

        function processEvents(row) {
            const events = row.processes.map(entry => {
                const process = entry.payload.process;
                const effect = M.effectOf(entry);
                const tasks = entry.payload.tasks || {};
                const meta = [process.initiator ? `ausgelöst von ${process.initiator.name}` : "",
                    { COMPLETED: "abgeschlossen", RUNNING: "läuft", CANCELLED: "abgebrochen" }[process.status] || "",
                    tasks.total ? `${tasks.done}/${tasks.total} Aufgaben` : ""].filter(Boolean).join(" · ");
                const reason = process.cancellation?.reason ? `<span class="ctr-chk-quote">„${esc(process.cancellation.reason)}“</span>` : "";
                return `<li class="ctr-ev crl-ev is-${effect.kind}" data-proc="${entry.item_id}"><time>${esc(german(effect.at))}</time>`
                    + `<div><strong>${esc(process.label)} <span class="ui-table-mono">#${process.id}</span></strong> <span class="ctr-ev-detail">${esc(effect.text)}</span>`
                    + `<small class="ctr-sub">${esc(meta)}</small>${reason}</div></li>`;
            });
            const since = row.payload.change === "ADDED" ? "" : `<li class="ctr-ev crl-ev is-base"><time>${esc(german(row.payload.assigned_at))}</time>`
                + `<div><strong>Zugewiesen</strong> <span class="ctr-ev-detail">vor dem Zeitraum</span></div></li>`;
            return `${since}${events.join("")}`;
        }

        function originHtml(row) {
            const payload = row.payload;
            const person = row.person || {};
            const task = payload.task;
            const taskText = task ? `#${task.id} ${task.label} · ${task.backlog?.name || ""} · ${task.current?.status === "COMPLETED"
                ? `heute erledigt ${german(task.current.completed_at)}` : task.assignee ? `in Bearbeitung bei ${task.assignee.name}` : "offen"}` : "";
            const left = `<h4 class="ctr-origin-head is-sofa">${DOC}Zuweisung</h4>` + facts([
                ["Status", `${esc(M.ROLE_STATUS[payload.status] || payload.status)}`],
                ["Zugewiesen", esc(C.formatDateTime(payload.assigned_at))],
                ["Ablauf", payload.valid_until ? esc(german(payload.valid_until)) : ""],
                ["Entzogen", payload.revoked_at ? esc(C.formatDateTime(payload.revoked_at)) : ""],
                ["Entzug fällig", payload.revocation_due ? esc(german(payload.revocation_due)) : ""],
                ["Aufgabe", esc(taskText)],
                ["Person", esc([person.pnr, person.primary_role, person.team].filter(Boolean).join(" · "))],
                ["Austritt", person.exit_date ? esc(german(person.exit_date)) : ""],
                ["Korrektur", isPrimaryRole() ? esc(M.PRIMARY_HINT) : ""],
                ["Paket", M.driftOf(row).map(entry => {
                    const task = entry.task ? ` <span class="ui-table-mono">#${entry.task.id}</span>` : "";
                    return `<span class="crl-drift-line is-${entry.state === "MISSING" ? "missing" : "skipped"}">${esc(M.driftText(entry))}${task}</span>`;
                }).join("")],
            ]);
            const right = `<h4 class="ctr-origin-head is-sofa">${HISTORY}Verlauf im Zeitraum</h4><ol class="ctr-timeline">${processEvents(row)}</ol>`;
            return { left, right };
        }

        function details(row, tr) {
            const { left, right } = originHtml(row);
            const rowState = M.rowState(row);
            const bare = rowState === "info" || rowState === "removed";
            return tr(`<td colspan="3">${left}</td><td colspan="3">${right}</td>`, true, bare)
                + (bare ? "" : tr(`<td colspan="${SPAN - 1}" class="ctr-assess-cell">${kit.assessmentHtml(row)}</td>`, false, true));
        }

        // Gleiche Bewertung auch für (U27): übrige offene Positionen mit demselben Befund, Vorschlag passend zuerst.
        function bulkPart(row) {
            const fits = other => (M.suggestion(other) === state.form.option ? 0 : 1);
            const others = M.bulkCandidates(row, state.rows).sort((a, b) => fits(a) - fits(b));
            if (!others.length) return "";
            const chosen = new Set(state.form.bulk || []);
            const chips = others.map(other => {
                const id = M.primary(other).item_id;
                const detail = M.findingText(other).split(" (")[0];
                return `<button type="button" class="ctr-bulk-chip" data-bulk="${id}" aria-pressed="${chosen.has(id)}">`
                    + `${esc(other.person?.name || "")}<span>${esc(detail)}</span></button>`;
            }).join("");
            const all = chosen.size === others.length;
            return `<div class="ctr-bulk"><span class="ctr-ed-label">Gleiche Bewertung auch für</span>${chips}`
                + `<button type="button" class="ui-link-btn" data-bulk-all>${all ? "keine" : `alle ${others.length}`}</button></div>`;
        }

        function chooseContext(row) {
            const hint = isPrimaryRole() && row.kind === "ASSIGNMENT" ? `<span class="ctr-step-ctx">${esc(M.PRIMARY_HINT)}</span>` : "";
            const task = row.payload?.task;
            const now = task ? `<span class="ctr-step-ctx">Aufgabe #${task.id} · ${task.current?.status === "COMPLETED" ? `heute erledigt ${esc(german(task.current.completed_at))}` : "heute weiter offen"}</span>` : "";
            return hint + now;
        }

        // ---------- Auswahl und Bestätigen ----------

        function visibleRows() {
            return M.sortRows(M.filterRows(state.rows, state.view), state.view.sort);
        }

        function toggleSelect(id, shift) {
            const rows = visibleRows().filter(row => M.selectable(row) && kit.canEdit(row));
            const on = !state.selected.has(id);
            if (shift && view.lastSelected !== null) {
                const ids = rows.map(row => row.id);
                const [from, to] = [ids.indexOf(view.lastSelected), ids.indexOf(id)].sort((a, b) => a - b);
                if (from >= 0 && to >= 0) ids.slice(from, to + 1).forEach(entry => (on ? state.selected.add(entry) : state.selected.delete(entry)));
            } else if (on) state.selected.add(id);
            else state.selected.delete(id);
            view.lastSelected = id;
            kit.renderBody();
        }

        function selectAll() {
            const rows = visibleRows().filter(row => M.selectable(row) && kit.canEdit(row));
            const all = rows.every(row => state.selected.has(row.id));
            rows.forEach(row => (all ? state.selected.delete(row.id) : state.selected.add(row.id)));
            kit.renderBody();
        }

        function renderSelbar() {
            const bar = $("ctr-selbar");
            if (!bar) return;
            const count = state.selected.size;
            bar.hidden = !count;
            bar.innerHTML = count ? `<span><strong>${count}</strong> ausgewählt</span>`
                + `<button type="button" class="btn btn-primary" data-bulk-confirm>${CHECK}${count === 1 ? "Bestätigen" : `${count} bestätigen`}</button>`
                + `<button type="button" class="ui-link-btn" data-select-none>Auswahl aufheben</button>` : "";
        }

        async function confirmItems(ids, label) {
            // Bestätigen ist gemeinsames Bewerten mit CONFIRMED (SD-API K6); alle gewählten sind ohne Befund.
            const { ok, data } = await kit.send(kit.runUrl("/decisions/bulk"), {
                method: "POST", headers: kit.JSON_HEADERS, body: JSON.stringify({ item_ids: ids, decision: "CONFIRMED" }),
            });
            if (!ok) {
                kit.showFlash(kit.apiErrorMessage(data, "Bestätigen nicht möglich."), "failure");
                return;
            }
            kit.applyChanged(data);
            ids.forEach(id => state.selected.delete(id));
            const failed = (data.results || []).filter(entry => !entry.ok).length;
            kit.render();
            kit.showFlash(label || `${ids.length - failed} bestätigt${failed ? ` · ${failed} nicht möglich` : ""}`, failed ? "failure" : undefined);
        }

        function openCard(card) {
            const anchor = Number(card.dataset.anchor);
            if (!anchor) return;
            if (!(state.openId === anchor && state.mode === "details")) {
                state.openId = state.openId === anchor ? null : state.openId;
                kit.openRow(anchor, "details");
            }
            const entry = root.querySelector(`[data-panel="${anchor}"] [data-proc="${card.dataset.card}"]`);
            root.querySelector(`tr[data-row="${anchor}"]`)?.scrollIntoView({ block: "nearest" });
            entry?.classList.add("is-flash");
            setTimeout(() => entry?.classList.remove("is-flash"), 1600);
        }

        function onClick(event) {
            const select = event.target.closest("[data-select]");
            if (select) {
                toggleSelect(Number(select.dataset.select), event.shiftKey);
                return true;
            }
            if (event.target.closest("[data-select-all]")) {
                selectAll();
                return true;
            }
            if (event.target.closest("[data-select-none]")) {
                state.selected.clear();
                kit.renderBody();
                return true;
            }
            const single = event.target.closest("[data-confirm-row]");
            if (single) {
                const id = Number(single.dataset.confirmRow);
                kit.closePanel();
                confirmItems([id], `${kit.rowById(id)?.person?.name || "Zuweisung"} bestätigt`);
                return true;
            }
            if (event.target.closest("[data-bulk-confirm]")) {
                confirmItems([...state.selected]);
                return true;
            }
            if (event.target.closest("[data-rail]")) {
                view.railOpen = !view.railOpen;
                renderRail();
                return true;
            }
            if (event.target.closest("[data-drift]")) {
                view.railOpen = false;
                state.view.quick = "package";
                kit.renderMeta();
                kit.renderBody();
                return true;
            }
            const card = event.target.closest(".crl-card");
            if (card) {
                openCard(card);
                return true;
            }
            const row = content();
            if (row && event.target.closest(".crl-rail-foot")) {
                if (event.target.closest("[data-content-confirm]")) {
                    confirmItems([row.id], "Rolleninhalt bestätigt");
                    return true;
                }
                const act = event.target.closest("[data-act-content]");
                if (act) {
                    kit.openRow(row.id, act.dataset.actContent);
                    return true;
                }
                // Ändern, Zurücksetzen und der Editor arbeiten auf der offenen Position: das ist hier der Rolleninhalt.
                if (state.openId !== row.id) {
                    state.openId = row.id;
                    state.mode = "details";
                    state.form = null;
                }
            }
            return false;
        }

        function afterRender() {
            renderRail();
            renderSelbar();
            layoutLane();
        }

        return {
            span: SPAN,
            searchPlaceholder: "Person, PNR, Team, Prozess",
            title: run => run.subject?.name || "Rolle",
            facts(run) {
                const ev = run.evidence || {};
                const role = ev.role || {};
                const deputy = run.deputy_role;
                return [
                    ["Zeitraum", esc(kit.periodText(run))],
                    ["Rolle", esc([role.type_label, (role.parents || []).length ? `erbt von ${role.parents.map(parent => parent.name).join(" → ")}` : ""].filter(Boolean).join(" · "))],
                    ["Zuweisungen", esc([`${ev.assignments ?? "–"} aktuell`, ev.added ? `${ev.added} neu` : "", ev.removed ? `${ev.removed} entzogen` : ""].filter(Boolean).join(" · "))],
                    ["Paket", esc(`${ev.package ?? "–"} Ressourcen · ${ev.changes ?? 0} Änderungen`)],
                    ["Prozesse", esc(String(ev.processes ?? 0))],
                    ["Vertretung", deputy ? esc(`${deputy.name}: ${(deputy.holders || []).map(person => person.name).join(", ") || "keine Inhaber"}`) : "–"],
                    ["Stand", esc(C.formatDateTime(ev.frozen_at))],
                ];
            },
            body(rows) {
                // Auswahl auf Positionen beschränken, die noch zu bestätigen sind.
                [...state.selected].forEach(id => {
                    const row = kit.rowById(id);
                    if (!row || !M.selectable(row)) state.selected.delete(id);
                });
                return { head: head(rows), body: `<div class="crl-layout">${table(rows)}${lane()}</div>`, print: printContent() };
            },
            afterRender,
            mark,
            rowClass,
            details,
            chooseContext,
            editExtras: bulkPart,
            // Einzeln bestätigen aus den Details (sonst über die Auswahl).
            assessActions: row => (M.selectable(row) ? `<button type="button" class="btn btn-primary ctr-btn-sm" data-confirm-row="${row.id}">${CHECK}Bestätigen</button>` : ""),
            onClick,
            // Editor des Rolleninhalts steht in der Leiste, nicht unter einer Zeile.
            rerenderPanel(row) {
                if (!M.isContent(row)) return false;
                renderRail();
                state.stepDir = "";
                return true;
            },
            quickTarget: (c, person) => `${M.QUICK_LABELS[c.quick]} für ${person?.name || "–"} · ${state.run?.subject?.name || ""}`,
            quickRole: () => state.run?.subject?.id || null,
            completeRows: sum => {
                const contentRow = sum.content;
                const decision = contentRow ? M.primary(contentRow).decision : null;
                return `<dt>Bestätigt</dt><dd>${sum.confirmed} Zuweisungen ohne Befund</dd>`
                    + `<dt>Rolleninhalt</dt><dd>${esc(decision ? M.decisionLabel(decision, contentRow) : "offen")}</dd>`;
            },
        };
    };
}());
