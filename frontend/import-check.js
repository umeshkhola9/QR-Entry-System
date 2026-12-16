// Import checker: checks a JSON backup, then walks the user through each problem.
// Used by the dashboard Import button (initDashboardPage in script.js).
// reviewImportFile(file, mode) resolves to the File to import, or null if cancelled.
function reviewImportFile(file, mode) {
    return new Promise((resolve, reject) => {
        let text = "";
        let data = null;
        let changed = false;
        let report = null;
        const kept = new Set();   // warnings the user chose to keep
        const history = [];       // earlier versions, for Undo
        const fixes = [];         // readable log of applied fixes
        let overlay = null;

        const el = (tag, props = {}, ...children) => {
            const node = Object.assign(document.createElement(tag), props);
            node.append(...children.filter(Boolean));
            return node;
        };
        const button = (label, className, onClick) =>
            el("button", { type: "button", className: `btn ${className}`, textContent: label, onclick: onClick });

        const close = (result) => { overlay?.remove(); resolve(result); };
        const fail = (error) => { overlay?.remove(); reject(error); };

        function screen(title, body, actions) {
            if (!overlay) {
                overlay = el("div", { className: "auth-overlay cf-overlay ic-overlay" });
                overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") event.preventDefault(); });
                document.body.appendChild(overlay);
            }
            const card = el("section", { className: "auth-card cf-card ic-card", tabIndex: -1 },
                el("h2", { id: "icTitle", textContent: title }), ...body,
                el("div", { className: "page-actions cf-actions cf-actions--stack" }, ...actions));
            card.setAttribute("role", "dialog");
            card.setAttribute("aria-modal", "true");
            card.setAttribute("aria-labelledby", "icTitle");
            overlay.replaceChildren(card);
            card.focus({ preventScroll: true });
            window.scrollTo(0, 0);
        }

        const paragraph = (value, className = "") => el("p", { textContent: value, className });
        const cancelButton = () => button("Cancel Import", "", () => close(null));
        const currentFile = () => changed
            ? new File([JSON.stringify(data, null, 2)], "Entry_Desk_Backup_fixed.json", { type: "application/json" })
            : file;

        async function check() {
            screen("Checking Your File…", [paragraph("Looking at every setting and guest record.")], [cancelButton()]);
            const checking = overlay;
            const form = new FormData();
            form.append("file", data === null ? new File([text], file.name) : currentFile());
            form.append("mode", mode);
            const result = await parseJsonResponse(await authFetch("/check-import", { method: "POST", body: form }));
            if (!checking.isConnected) return null; // cancelled while waiting
            return result;
        }

        async function run(next) {
            try {
                const result = await check();
                if (!result) return;
                report = result;
                if (report.syntax_error) return syntaxScreen(report.syntax_error);
                if (data === null) data = JSON.parse(text);
                if (report.fatal) return screen("This File Can’t Be Imported", [paragraph(report.fatal)], [cancelButton()]);
                next();
            } catch (error) {
                fail(error);
            }
        }

        const pending = () => report.issues.filter((issue) => !kept.has(issue.id));

        function syntaxScreen(problem) {
            const area = el("textarea", { className: "ic-editor", value: text, spellcheck: false, rows: 14 });
            area.setAttribute("aria-label", "File contents");
            const editable = text.length <= 300000;
            screen("The File Has a Typing Mistake", [
                paragraph(`Line ${problem.line}, column ${problem.column}: ${problem.message}`, "ic-problem"),
                paragraph(editable
                    ? "Fix it below (often a missing or extra comma, quote or bracket), then check again."
                    : "This file is too large to edit here. Fix it in a text editor and import it again."),
                editable ? area : null,
            ], [
                ...(editable ? [button("Check Again", "btn--primary", () => {
                    text = area.value;
                    changed = true;
                    file = new File([text], file.name);
                    run(summaryScreen);
                })] : []),
                cancelButton(),
            ]);
            if (editable) {
                const lines = area.value.split("\n");
                const position = lines.slice(0, problem.line - 1).join("\n").length + (problem.line > 1 ? 1 : 0) + problem.column - 1;
                area.focus();
                area.setSelectionRange(position, position + 1);
                area.scrollTop = Math.max(0, (problem.line - 5) * parseFloat(getComputedStyle(area).lineHeight));
            }
        }

        function summaryScreen() {
            const list = pending();
            if (!list.length) return doneScreen();
            const errors = list.filter((issue) => issue.severity === "error").length;
            const groups = new Map();
            list.forEach((issue) => groups.set(issue.title, (groups.get(issue.title) || 0) + 1));
            const rows = [...groups].slice(0, 12).map(([title, count]) => el("li", { textContent: count > 1 ? `${title} (${count})` : title }));
            if (groups.size > 12) rows.push(el("li", { textContent: `and ${groups.size - 12} more kinds` }));
            const total = report.total - kept.size;
            screen(`${total} Problem${total === 1 ? "" : "s"} Found`, [
                paragraph(`${file.name}: ${report.records} guest record(s). ${errors} must be fixed, ${list.length - errors} to review.`),
                el("ul", { className: "ic-list" }, ...rows),
                paragraph("We will go through them one by one. Your app is not changed until you press Import at the end."),
            ], [button("Fix the Problems", "btn--primary", issueScreen), cancelButton()]);
        }

        function issueScreen() {
            const list = pending();
            if (!list.length) return doneScreen();
            const issue = list[0];
            const left = report.total - kept.size;
            const error = paragraph("", "ic-error");
            error.setAttribute("role", "alert");
            const inputs = [];
            const similar = list.filter((other) => other.code === issue.code);

            const choices = issue.options.map((option, index) => {
                const radio = el("input", { type: "radio", name: "icChoice", value: index, checked: index === 0 });
                const label = el("label", { className: "ic-choice" }, radio,
                    el("span", { textContent: option.label + (index === 0 && issue.options.length > 1 && !option.inputs ? " (suggested)" : "") }));
                const boxes = (option.inputs || []).map((spec) => {
                    let control;
                    if (spec.kind === "select") {
                        control = el("select", {}, ...spec.choices.map((choice) => el("option", { value: choice, textContent: choice })));
                    } else {
                        control = el("input", { type: spec.kind === "list" ? "text" : spec.kind, value: spec.value });
                        if (spec.kind === "number") control.step = "any";
                    }
                    control.addEventListener("focus", () => { radio.checked = true; sync(); });
                    inputs.push({ index, spec, control });
                    return el("label", { className: "field ic-field" }, el("span", { textContent: spec.label }), control);
                });
                const wrap = el("div", { className: "ic-option" }, label, el("div", { className: "ic-inputs" }, ...boxes));
                return { radio, wrap };
            });
            const all = el("input", { type: "checkbox" });
            const allRow = similar.length > 1
                ? el("label", { className: "ic-choice ic-all" }, all, el("span", { textContent: `Do the same for all ${similar.length} problems like this` }))
                : null;
            const chosen = () => choices.findIndex((choice) => choice.radio.checked);
            function sync() {
                choices.forEach((choice, index) => choice.wrap.classList.toggle("is-chosen", index === chosen()));
                if (allRow) allRow.hidden = Boolean(issue.options[chosen()].inputs);
            }
            choices.forEach((choice) => choice.radio.addEventListener("change", sync));
            sync();

            function apply() {
                const index = chosen();
                const option = issue.options[index];
                const ops = [...option.ops];
                for (const item of inputs.filter((entry) => entry.index === index)) {
                    let value = item.control.value.trim();
                    if (value === "") { error.textContent = `Enter a value for “${item.spec.label}”.`; item.control.focus(); return; }
                    if (item.spec.kind === "number") value = Number(value);
                    if (item.spec.kind === "list") value = value.split(",").map((part) => part.trim()).filter(Boolean);
                    ops.push({ op: "set", path: item.spec.path, value });
                }
                const targets = all.checked && !option.inputs ? similar : [issue];
                const before = { data: JSON.stringify(data), changed, kept: new Set(kept), fixes: fixes.length };
                const allOps = [];
                targets.forEach((target) => {
                    const pick = target === issue ? option : target.options[index];
                    if (!pick || pick.inputs) return;
                    if (pick.keep) kept.add(target.id);
                    else allOps.push(...(target === issue ? ops : pick.ops));
                    fixes.push(`${target.where}: ${target.title} → ${pick === option ? option.label : pick.label}`);
                });
                history.push(before);
                if (!allOps.length) return issueScreen();
                applyImportOps(data, allOps);
                changed = true;
                run(issueScreen);
            }

            screen(issue.title, [
                el("div", { className: "ic-meta" },
                    el("span", { className: `ic-tag ic-tag--${issue.severity}`, textContent: issue.severity === "error" ? "Must fix" : "Please review" }),
                    el("span", { textContent: `${left} left` })),
                paragraph(issue.where, "ic-where"),
                paragraph(issue.message, "ic-problem"),
                issue.current === null ? null : paragraph(`In your file: ${issue.current}`, "ic-current"),
                el("fieldset", { className: "ic-options" },
                    el("legend", { textContent: "How should we fix it?" }), ...choices.map((choice) => choice.wrap)),
                allRow, error,
            ], [
                button("Apply and Continue", "btn--primary", apply),
                ...(history.length ? [button("Undo Last Fix", "", undo)] : []),
                cancelButton(),
            ]);
        }

        function undo() {
            const previous = history.pop();
            data = JSON.parse(previous.data);
            changed = previous.changed;
            kept.clear();
            previous.kept.forEach((id) => kept.add(id));
            fixes.length = previous.fixes;
            run(issueScreen);
        }

        function doneScreen() {
            const rows = fixes.slice(-50).map((line) => el("li", { textContent: line }));
            screen("Ready to Import", [
                paragraph(`All problems are handled. ${report.records} guest record(s) will be ${mode === "replace" ? "used to replace your data" : "added"}.`),
                rows.length ? el("ul", { className: "ic-list" }, ...rows) : null,
            ], [
                button(mode === "replace" ? "Replace Data" : "Import", mode === "replace" ? "btn--danger" : "btn--primary", () => close(currentFile())),
                ...(changed ? [button("Download Fixed File", "", () => {
                    const url = URL.createObjectURL(currentFile());
                    el("a", { href: url, download: "Entry_Desk_Backup_fixed.json" }).click();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                })] : []),
                ...(history.length ? [button("Undo Last Fix", "", undo)] : []),
                cancelButton(),
            ]);
        }

        file.text().then((content) => {
            text = content;
            // A clean file goes straight on to the import.
            run(() => (report.issues.length ? summaryScreen() : close(file)));
        }).catch(fail);
    });
}

// Applies "set", "rename" and "remove" operations from /check-import to the parsed file.
function applyImportOps(data, ops) {
    const walk = (path) => path.slice(0, -1).reduce((node, key) => {
        if (node[key] === null || typeof node[key] !== "object") node[key] = {};
        return node[key];
    }, data);
    const removals = [];
    ops.forEach((op) => {
        const key = op.path[op.path.length - 1];
        if (op.op === "remove") { removals.push(op); return; }
        const parent = walk(op.path);
        if (op.op === "rename") {
            parent[op.to] = parent[key];
            delete parent[key];
        } else {
            parent[key] = op.value;
        }
    });
    // Remove from the end of a list first, so earlier positions do not shift.
    removals.sort((a, b) => Number(b.path[b.path.length - 1]) - Number(a.path[a.path.length - 1]));
    removals.forEach((op) => {
        const parent = walk(op.path);
        const key = op.path[op.path.length - 1];
        if (Array.isArray(parent)) parent.splice(key, 1);
        else delete parent[key];
    });
}
