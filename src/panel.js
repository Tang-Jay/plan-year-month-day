// Older study logs also track subjects with only a monthly goal.
// A task explicitly scheduled in any month takes precedence over legacy goals.
function monthSubjectNames(plan, month, legacyGoals) {
  const names = new Set((plan.get(month) ?? []).map(t=>t.name));
  if (legacyGoals?.size) {
    const scheduled = new Set();
    for (const [key,tasks] of plan) {
      if (key.length === 7) for (const task of tasks) scheduled.add(task.name);
    }
    for (const id of legacyGoals.keys()) {
      if (!id.startsWith(month + "|")) continue;
      const name = id.slice(month.length + 1);
      if (!scheduled.has(name)) names.add(name);
    }
  }
  return names;
}

function calendarYears(items) {
  const years = new Map();
  for (const [key, tasks] of items) {
    // The calendar renders month and date keys, excluding undated year/week goals.
    if (!/^[1-9]\d{3}-\d{2}(?:-\d{2})?$/.test(key) || !tasks.length) continue;
    const year = Number(key.slice(0, 4));
    const counts = years.get(year) ?? {monthly: 0, dated: 0};
    if (key.length === 7) counts.monthly += tasks.length;
    else counts.dated += tasks.length;
    years.set(year, counts);
  }
  return new Map([...years].sort(([a], [b]) => a - b));
}

function calendarSelection(years, current, previous, selected) {
  if (!previous) {
    const available = [...years.keys()];
    return selected ?? available.find(year => year >= current) ?? available.at(-1) ?? current;
  }
  // Follow one newly scheduled year. Reloads, completions and bulk edits keep the selection.
  let added;
  for (const [year, counts] of years) {
    const before = previous.get(year);
    if (counts.monthly + counts.dated <= (before ? before.monthly + before.dated : 0)) continue;
    if (added !== undefined) return selected;
    added = year;
  }
  return added ?? selected;
}

let nextControlId = 0;
// A single controller owns one panel, including its listeners and dialogs.
function mountPanel(app, root, settings, view) {
  const {records: recordPath, tasks: planPath} = settings;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let messageTimer;
  let recordError = "";
  function recordFile() {
    const file = app.vault.getAbstractFileByPath(recordPath);
    if (!(file instanceof TFile) || file.path !== recordPath) throw Error("找不到 " + recordPath + "，请检查文件位置。");
    return file;
  }
  let planItems = new Map(), planError = "";
  const DAY = 86400000;
  root.classList.add("pymd-panel");
  root.dataset.pymdView = view;
  // 仅对日期做 UTC 运算；“今天”取设备的本地日期，避免时区改变记录归属。
  const keyOf = d => d.toISOString().slice(0, 10);
  function parseDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const d = new Date(value + "T00:00:00Z");
    return Number.isFinite(d.getTime()) && keyOf(d) === value ? d : null;
  }
  const addDays = (d, n) => new Date(d.getTime() + n * DAY);
  const monthOf = d => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const shiftMonth = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const monthDays = d => Math.round((shiftMonth(d, 1) - monthOf(d)) / DAY);
  const monthLabel = d => `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月`;
  function localToday() {
    const d = new Date();
    return parseDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  let today = localToday();
  const state = {day: today, month: monthOf(today)};
  let pageMap = new Map();
  let goals = new Map();
  let warnings = [];
  let recordNames = [];
  let legacyLog = false;
  const palette = ["#0D9488","#6564D3","#C43973","#287EC0","#A86514","#54841B"];
  function subjectsFor(date) {
    const names = monthSubjectNames(planItems, keyOf(date).slice(0,7), legacyLog ? goals : null);
    return Array.from(names, (name,i) => {
      const suffix = normalizeLabel(name);
      const rule = settings.rules.find(item=>suffix.endsWith(item.key));
      return {name, unit:"次", color:palette[(rule?.color ?? i)%palette.length], defaultTotal:rule?.amount};
    });
  }

  // 每行一个日期。按表头读取各列，留空和填写零值分别处理。
  const encodeCell = value => value.replaceAll("&","&amp;").replaceAll("|","&#124;");
  const decodeCell = value => value.replaceAll("&#124;","|").replaceAll("&amp;","&");
  function parseCount(raw) {
    if (!raw) return { kind: "missing" };
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value)) return { kind: "invalid" };
    return { kind: value === 0 ? "zero" : "value", value };
  }
  const cells = line => line.trim().replace(/^\||\|$/g, "").split("|").map(v => v.trim());
  function parseLog(text) {
    const lines = text.split(/\r?\n/);
    const headers = lines.flatMap((line,j)=>/^## (?:每日|学习)记录$/.test(line.trim()) ? [j] : []);
    if (headers.length !== 1) throw Error("计数文件应有且仅有一张每日记录表。");
    const heading = headers[0];
    let i = heading + 1;
    while (i < lines.length && !lines[i].trim()) i++;
    const header = cells(lines[i] ?? "");
    const divider = cells(lines[i+1] ?? "");
    const names = header.slice(1).map(label=>decodeCell(label.match(/^(.+)（次）$/)?.[1] ?? ""));
    if (heading < 0 || header[0] !== "日期" || names.some(name=>!name) ||
        new Set(names).size !== names.length || divider.length !== header.length || !divider.every(v => /^:?-+:?$/.test(v)))
      throw Error("请检查「计数记录」中表格的列名和分隔行。");
    const start = i + 2;
    const map = new Map(), issues = [];
    for (i = start; i < lines.length && lines[i].includes("|"); i++) {
      const [key, ...raw] = cells(lines[i]);
      if (!key && raw.every(v=>!v)) continue;
      if (!parseDay(key) || raw.length !== names.length) { issues.push("第 " + (i+1) + " 行日期或列数有误"); continue; }
      const values = raw.map(parseCount);
      for (const [j,r] of values.entries()) if (r.kind === "invalid") issues.push(key + " " + names[j] + " 计数无效");
      const rows = map.get(key) ?? [];
      const fields = new Map(names.map((name,j)=>[name,{...values[j],raw:raw[j]}]));
      rows.push({i, line: lines[i], fields});
      map.set(key, rows);
      if (rows.length === 2) issues.push(key + " 日期重复，当天暂不统计");
    }
    return {lines, start, end:i, names, map, issues, legacy:lines[heading].trim()==="## 学习记录"};
  }
  // 首次保存时才在计数记录表上方建立月度目标表。目标不计入实际完成次数。
  const goalHeader = "| 月份 | 科目 | 目标总数 | 单位 |";
  const goalKey = (start, h) => keyOf(start).slice(0, 7) + "|" + h.name;
  function goalFor(start, h) {
    // 手动设置优先。默认值仅用于当前任务的计算和显示，不批量写入目标表。
    return goals.get(goalKey(start,h)) ?? (h.defaultTotal ? {amount:h.defaultTotal} : null);
  }
  function goalAmount(raw) {
    const count = parseCount(raw);
    if (count.kind !== "value") throw Error("目标总数须为正整数。");
    return count.value;
  }
  function parseGoals(lines) {
    const entries = new Map();
    const headings = lines.flatMap((line, i) => line.trim() === "## 月度目标" ? [i] : []);
    if (!headings.length) return {entries, first: -1};
    let i = headings[0] + 1;
    while (i < lines.length && !lines[i].trim()) i++;
    const divider = cells(lines[i+1] ?? "");
    if (headings.length !== 1 || cells(lines[i] ?? "").join("|") !== cells(goalHeader).join("|") ||
        divider.length !== 4 || !divider.every(v => /^:?-+:?$/.test(v)))
      throw Error("请检查「计数记录」中的月度目标表。");
    const first = i + 2;
    for (i = first; i < lines.length && lines[i].includes("|"); i++) {
      const row = cells(lines[i]);
      if (row.every(v => !v)) continue;
      const [month, label, raw, unit] = row;
      const name = decodeCell(label ?? "");
      const start = parseDay(month + "-01"), key = month + "|" + name;
      if (!start || row.length !== 4 || !name || unit !== "次")
        throw Error("请检查「计数记录」第 " + (i+1) + " 行的月度目标。");
      if (entries.has(key)) throw Error(month + " " + name + " 有重复目标，请先合并。");
      entries.set(key, {amount:goalAmount(raw), line:lines[i], i});
    }
    return {entries, first};
  }
  function updateGoal(text, start, h, expected, target) {
    const {lines} = parseLog(text);
    const {entries, first} = parseGoals(lines);
    const old = entries.get(goalKey(start,h));
    if (old?.line !== expected) throw Error("该目标已变动，请刷新后再设置。");
    if (target !== null) {
      const amount = goalAmount(target);
      const row = "| " + [keyOf(start).slice(0,7), encodeCell(h.name), amount, h.unit].join(" | ") + " |";
      if (old) lines[old.i] = row;
      else if (first >= 0) lines.splice(first, 0, row);
      else {
        const at = lines.findLastIndex(line => /^## (?:每日|学习)记录$/.test(line.trim()));
        lines.splice(at, 0, "## 月度目标", "", goalHeader, "| --- | --- | ---: | --- |", row, "");
      }
    } else if (old) lines.splice(old.i, 1);
    return lines.join(text.includes("\r\n") ? "\r\n" : "\n");
  }

  async function loadRecords(ticket) {
    const text = await app.vault.read(recordFile());
    if (!active || ticket !== revision) return;
    const log = parseLog(text);
    recordError = "";
    legacyLog = log.legacy;
    pageMap = log.map;
    recordNames = log.names;
    warnings = log.issues;
    try { goals = parseGoals(log.lines).entries; }
    catch (err) { goals = new Map(); warnings.push(err.message); }
  }
  function reading(date, habit, records = pageMap) {
    if (date > today) return { kind: "future" };
    const rows = records.get(keyOf(date));
    if (!rows) return { kind: "missing" };
    if (rows.length !== 1) return { kind: "invalid" };
    return rows[0].fields.get(habit.name) ?? {kind:"missing"};
  }
  function sourceLabel(r) {
    return ({missing:"— · 未填",future:"未来日期",invalid:"待检查",zero:"已记录",value:"已记录"})[r.kind];
  }
  function describe(r, h) {
    return r.value != null ? r.value + " " + h.unit : sourceLabel(r);
  }
  function periodLabel(label,start,h,goal) {
    label.style.color = h.color;
    const caption = goal ? "总数：" + goal.amount : "总数：XX";
    const edit = button(label, caption, () => showGoal(start,h,goal),
      monthLabel(start) + " · " + h.name + " · " + caption + (goal ? " · 修改目标" : " · 设置目标"));
    edit.classList.add("wm-goal");
    edit.setAttribute("aria-haspopup", "dialog");
  }
  function el(tag, cls, text, parent) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function button(parent, text, action, label) {
    const b = el("button", "wm-button", text, parent);
    b.type = "button";
    if (label) { b.title = label; b.setAttribute("aria-label", label); }
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await action(); }
      catch (error) { showMessage(`操作未完成：${error.message || error}`); }
      finally { b.disabled = false; }
    });
    return b;
  }
  function showMessage(text) {
    let box = root.querySelector(".wm-message");
    if (!box) { box = el("p", "wm-message"); box.setAttribute("role", "status"); root.prepend(box); }
    box.textContent = text;
  }

  // 累计输入只换算为所选日的次数，不改动其他日期。
  function totalsBefore(date, subjects, records = pageMap) {
    return subjects.map(h => {
      let total = 0;
      for (let d = monthOf(date); d < date; d = addDays(d, 1)) {
        const r = reading(d, h, records);
        if (r.kind === "invalid") return null;
        total += r.value ?? 0;
        if (!Number.isSafeInteger(total)) return null;
      }
      return total;
    });
  }
  function dailyCount(raw, prior, subject) {
    if (prior == null) throw Error(subject.name + " 此前的记录有误，请先核对。");
    const count = parseCount(raw);
    if (count.value == null) throw Error("累计次数请填 0 或正整数。");
    if (count.value < prior) throw Error(subject.name + " 此前已累计 " + prior + " 次。若要减少，请先修改此前的记录。");
    return count.value - prior;
  }
  function updateLog(text, key, raw, expected, subjects, prior = null) {
    const log = parseLog(text), rows = log.map.get(key) ?? [];
    if (rows.length > 1 || rows[0]?.line !== expected || log.names.join("\n") !== recordNames.join("\n"))
      throw Error("当天记录或列名已变动，请刷新后再填。");
    if (!parseDay(key) || key > keyOf(localToday())) throw Error("只能填写今天和以前的日期。");
    if (prior) {
      if (raw.every(v => !v)) throw Error("请至少填写一项累计次数。");
      const current = totalsBefore(parseDay(key), subjects, log.map);
      raw = raw.map((value, i) => {
        if (!value) return rows[0]?.fields.get(subjects[i].name)?.raw ?? "";
        if (current[i] !== prior[i]) throw Error("此前累计已变动，请刷新后再填。");
        return String(dailyCount(value, current[i], subjects[i]));
      });
    }
    const values = raw.map(parseCount);
    if (raw.length !== subjects.length || values.every(v => v.kind === "missing")) throw Error("请至少填写一项，未完成可填 0。");
    if (values.some(v => v.kind === "invalid")) throw Error("请填写 0 或正整数。");
    // 只在首次实际记录新任务时追加列。保留未显示任务原有的值和原表列序。
    const extra = subjects.filter((h,i)=>values[i].value != null && !log.names.includes(h.name));
    if (extra.length) {
      for (let i=log.start-2; i<log.end; i++) {
        const existing = cells(log.lines[i]);
        if (existing.length !== log.names.length+1) throw Error("请先检查计数记录第 "+(i+1)+" 行的列数。");
        const added = extra.map(h=>i===log.start-2 ? encodeCell(h.name)+"（次）" : i===log.start-1 ? "---:" : "");
        log.lines[i] = "| " + [...existing, ...added].join(" | ") + " |";
      }
      log.names.push(...extra.map(h=>h.name));
    }
    const changes = new Map(subjects.map((h,i)=>[h.name,values[i].value ?? ""]));
    const counts = log.names.map(name=>changes.has(name) ? changes.get(name) : rows[0]?.fields.get(name)?.raw ?? "");
    const line = "| " + [key, ...counts].join(" | ") + " |";
    if (rows.length) log.lines[rows[0].i] = line;
    else log.lines.splice(log.start, 0, line);
    return log.lines.join(text.includes("\r\n") ? "\r\n" : "\n");
  }
  function detailDialog(title) {
    root.querySelector("dialog.wm-detail[open]")?.close();
    const dialog = el("dialog", "wm-detail", null, root);
    const head = el("div","wm-detail-header",null,dialog);
    el("h3","",title,head).id = "pymd-" + (++nextControlId);
    dialog.setAttribute("aria-labelledby",head.firstChild.id);
    button(head,"关闭",()=>dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (pending && active) void reload();
    }, {once:true});
    const body = el("div","wm-detail-list",null,dialog);
    return {dialog, body};
  }
  function showGoal(start, h, goal) {
    const {dialog, body} = detailDialog(monthLabel(start) + " · " + h.name);
    const row = el("div", "wm-detail-row wm-goal-row", null, body);
    const label = el("label", "", "目标总数", row);
    const input = el("input", "", null, row);
    input.id = "pymd-goal-" + (++nextControlId);
    label.htmlFor = input.id;
    input.value = goal?.amount ?? "";
    input.placeholder = "XX";
    input.inputMode = "numeric";
    el("span", "", h.unit, row);
    const hint = el("p", "wm-subtitle", h.defaultTotal
      ? "默认总数为 " + h.defaultTotal + " 次。修改只对本月的「" + h.name + "」生效。"
      : "填写本月计划完成的总次数。进度按本月累计次数计算。", body);
    hint.setAttribute("role", "status");
    const actions = el("div", "wm-controls", null, body);
    let busy = false;
    async function save(target) {
      if (busy) return;
      busy = true;
      try {
        if (target !== null) goalAmount(target);
        await app.vault.process(recordFile(), text => updateGoal(text,start,h,goal?.line,target));
        dialog.close();
        await reload();
      } catch (err) {
        hint.textContent = err.message;
        hint.style.color = "var(--text-error)";
        input.focus();
      } finally { busy = false; }
    }
    const submit = button(actions, "保存", () => save(input.value.trim()));
    submit.classList.add("mod-cta");
    if (goal?.line && h.defaultTotal) {
      button(actions, "恢复默认", () => save(null));
    } else if (goal?.line && !h.defaultTotal) {
      button(actions, "清除目标", () => save(null), "只清除本月该科的目标，保留已填计数");
    }
    input.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submit.click(); }
    });
    dialog.showModal();
    input.focus();
    input.select();
  }
  function dailyLabel(date) {
    return keyOf(date) === keyOf(today) ? "今日新增计数" : "当日新增计数";
  }
  function countActions(parent, date, open) {
    const group = el("div", "wm-count-actions", null, parent);
    const verb = pageMap.has(keyOf(date)) ? "修改" : "填写";
    const daily = button(group, dailyLabel(date), () => open("daily"));
    const cumulative = button(group, verb+"累计计数", () => open("cumulative"));
    daily.classList.add("wm-edit-daily");
    cumulative.classList.add("wm-edit-cumulative");
    return group;
  }
  function showDayDetails(date, initialMode = "view") {
    const key = keyOf(date), rows = pageMap.get(key) ?? [];
    const subjects = subjectsFor(date);
    if (!subjects.length) return;
    const {dialog, body} = detailDialog(key+" · 计数");
    const before = totalsBefore(date, subjects);
    function draw(mode) {
      const editing = mode !== "view", cumulative = mode === "cumulative";
      const verb = rows.length ? "修改" : "填写";
      dialog.querySelector("h3").textContent = key + " · " +
        (editing ? (cumulative ? verb + "累计计数" : dailyLabel(date)) : "计数");
      body.replaceChildren();
      if(rows.length>1) {el("p","wm-subtitle","日期重复，请先在「计数记录」中合并同一天的记录。",body);return;}
      const inputs = subjects.map((h,i)=>{
        const row = el(editing ? "label":"div","wm-detail-row",null,body);
        el("span","",h.name,row).style.color=h.color;
        if (!editing) return el("strong","",describe(reading(date,h),h),row);
        const input=el("input","",null,row);
        input.type="text"; input.inputMode="numeric";
        input.placeholder=cumulative ? "本月累计次数" : "当天次数";
        if (!cumulative) input.value=rows[0]?.fields.get(h.name)?.raw ?? "";
        else {
          const base = before[i], original = rows[0]?.fields.get(h.name)?.value;
          if (base != null && original != null) input.value = String(base + original);
          const preview = el("small","wm-count-preview",null,row);
          preview.setAttribute("aria-live","polite");
          input.disabled = base == null;
          const refresh = () => {
            const value = input.value.trim();
            try {
              if (base == null) throw Error("此前的记录有误，请先核对。");
              const daily = value ? dailyCount(value,base,h) : original;
              preview.textContent = "此前累计 " + base + " 次 · 当天" + (daily == null ? "未填" : " " + daily + " 次");
              input.removeAttribute("aria-invalid");
            } catch (err) {
              preview.textContent = err.message;
              input.setAttribute("aria-invalid","true");
            }
          };
          input.addEventListener("input",refresh);
          refresh();
        }
        return input;
      });
      if(date>today) return;
      if (!editing && rows.length) {
        const link=el("a","internal-link","打开计数记录",body);
        link.href=recordPath;
        link.setAttribute("data-href",recordPath);
        link.addEventListener("click",event=>{
          event.preventDefault();
          event.stopPropagation();
          dialog.close();
          app.workspace.openLinkText(recordPath, recordPath, true);
        });
      }
      if (!editing) {countActions(body,date,draw);return;}
      const hint=el("p","wm-subtitle",cumulative
        ? "填写从月初到所选日期的累计次数。保存只调整当天，留空的科目保持原样。"
        : "填写这一天新增的总次数。再次保存会更新当天的数值。留空表示未填，填 0 表示未完成。",body);
      hint.setAttribute("role","status");
      button(body,"保存",async()=>{
        try {
          const raw=inputs.map(i=>i.value.trim());
          await app.vault.process(recordFile(), text=>updateLog(text,key,raw,rows[0]?.line,subjects,cumulative ? before : null));
          dialog.close();
          await reload();
        } catch(err) {hint.textContent=err.message; hint.style.color="var(--text-error)";}
      }).classList.add("mod-cta");
      if(dialog.open) inputs.find(input=>!input.disabled)?.select();
    }
    draw(initialMode);
    dialog.showModal();
    if(initialMode !== "view") dialog.querySelector("input:not(:disabled)")?.select();
  }
  function countRatio(total, goal) {
    return total + "/" + (goal?.amount ?? "XX");
  }
  function dayButton(parent, date, habit, r, total, goal) {
    const ratio = countRatio(total, goal);
    const text = r.value != null ? ratio : r.kind === "invalid" ? "待查" : "";
    const detail = r.value != null ? `当天 ${describe(r, habit)} · 本月累计 ${ratio} · 点击查看或修改`
      : r.kind === "missing" ? "当天未填 · 点击补记" : sourceLabel(r);
    const b = button(parent, text, () => showDayDetails(date), `${keyOf(date)} · ${habit.name} · ${detail}`);
    b.classList.add("wm-day", "wm-" + r.kind);
    b.disabled = r.kind === "future";
    if (!b.disabled) b.setAttribute("aria-haspopup","dialog");
    if (keyOf(date) === keyOf(today)) { parent.classList.add("wm-current-column"); b.setAttribute("aria-current", "date"); }
  }
  function planTitle(parent, title, subtitle) {
    const heading = el("div", "wm-plan-title", null, parent);
    el("h2", "", title, heading);
    el("span", "", subtitle, heading);
  }
  function nav(parent, title, previous, current, next, resetLabel) {
    const row = el("div", "wm-nav wm-plan-header", null, parent);
    planTitle(row, title, resetLabel.endsWith("周") ? "WEEKLY PLAN" : "MONTHLY PLAN");
    const controls = el("div", "wm-controls wm-plan-tools", null, row);
    const period = resetLabel.slice(3);
    button(controls, `‹ 上一${period}`, previous, `查看上一${period}`);
    button(controls, resetLabel, current).classList.add("wm-back-today");
    button(controls, `下一${period} ›`, next, `查看下一${period}`);
  }
  function progressPercent(total, goal) {
    if (total == null || !goal) return null;
    // 与月计划共用取整规则，未达标时不提前显示 100%。
    return (total >= goal.amount ? 100 : Math.min(99.9, Math.round(total * 1000 / goal.amount) / 10)) + "%";
  }
  function progressTrack(parent, percent) {
    const track = el("span", "wm-progress-track", null, parent);
    track.setAttribute("aria-hidden", "true");
    if (percent != null) el("span", "", null, track).style.width = percent;
  }
  function jumpTaskMonth(offset) {
    today = localToday();
    const d = state.day;
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
    // 过去的月份定位到月末以展示整月累计，未来月份只查看计划。
    if (start < monthOf(today)) {
      state.day = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    } else {
      state.day = start > today ? start : today;
    }
    render();
  }
  // 弹窗打开时重读任务，保存前由 updatePlan 检查并发修改。
  const taskWriter = taskChanges({vault:app.vault,planFile,recordFile,readPlan,updatePlan,parseLog,parseGoals});
  async function quickTask(date, removing) {
    const file = planFile();
    const {items} = readPlan(await app.vault.read(file));
    const baseline = removing ? await taskWriter.snapshot() : null;
    if (!active || !root.isConnected || root.querySelector("dialog[open]")) return;
    const selected = keyOf(date);
    const {dialog,body} = detailDialog(removing ? "删除任务" : "新增任务");
    dialog.classList.add("wm-task-dialog");
    const fields = el("div","wm-task-fields",null,body);
    const hint = el("div","wm-task-hint","",body);
    hint.setAttribute("role","status");
    const actions = el("div","wm-task-actions",null,body);
    const cancel = button(actions,"取消",()=>dialog.close());
    let focus, busy = false;
    async function commit(key, edits, text, standalone) {
      if (busy) return;
      busy = true;
      try {
        await taskWriter.save(key,items.get(key) ?? [],edits,baseline,standalone);
        dialog.close();
        if (!active) return;
        await reload();
        const card = root.querySelector(".wm-today-card");
        if (active && card) {
          card.querySelector(".wm-task-result")?.remove();
          const status = el("div","wm-task-result",text,card);
          status.setAttribute("role","status");
          win.clearTimeout(messageTimer);
          messageTimer = win.setTimeout(()=>status.remove(),3500);
        }
      } catch (err) {
        hint.textContent = err.message;
        hint.style.color = "var(--text-error)";
      } finally { busy = false; }
    }
    if (!removing) {
      const name = el("input","wm-task-name",null,el("label","","任务内容",fields));
      name.type = "text";
      name.placeholder = "输入一条任务";
      const scope = el("div","wm-task-scope",null,fields);
      scope.setAttribute("role","radiogroup");
      scope.setAttribute("aria-label","计划类型");
      function option(value, text) {
        const label = el("label","",null,scope);
        const radio = el("input","",null,label);
        radio.type = "radio";
        radio.name = dialog.getAttribute("aria-labelledby") + "-scope";
        radio.value = value;
        el("span","",text,label);
        return radio;
      }
      const monthly = option("month","月计划");
      const fixed = option("day","固定日期");
      monthly.checked = true;
      fixed.checked = !monthly.checked;
      const timing = el("label","wm-task-timing",null,fields);
      const caption = el("span","","计划日期",timing);
      const when = el("input","wm-task-date",null,timing);
      when.type = monthly.checked ? "month" : "date";
      when.value = monthly.checked ? selected.slice(0,7) : selected;
      let lastDay = selected;
      function showTiming() {
        caption.textContent = monthly.checked ? "计划月份" : "计划日期";
        hint.style.removeProperty("color");
        hint.textContent = monthly.checked
          ? "从所选月份的 1 日开始，该月的进度卡会同步显示。"
          : "固定日期任务保存在计划任务中，可选择未来日期。";
      }
      showTiming();
      scope.addEventListener("change",()=>{
        const previous = when.value;
        if (monthly.checked) {
          if (parseDay(previous)) lastDay = previous;
          when.type = "month";
          when.value = lastDay.slice(0,7);
        } else {
          when.type = "date";
          when.value = !previous || previous === lastDay.slice(0,7) ? lastDay : previous + "-01";
        }
        showTiming();
      });
      when.addEventListener("input",showTiming);
      const save = button(actions,"保存",async()=>{
        const title = name.value.trim(), key = when.value;
        const valid = monthly.checked ? parseDay(key + "-01") : parseDay(key);
        if (!title || !valid) {
          hint.textContent = !title ? "请填写任务内容。" : monthly.checked ? "请选择有效月份。" : "请选择有效日期。";
          (!title ? name : when).focus();
          return;
        }
        const tasks = items.get(key) ?? [];
        if (tasks.some(t=>t.name===title)) {
          hint.textContent = monthly.checked ? "该月已有同名月计划。" : "该日期已有同名任务。";
          name.focus();
          return;
        }
        await commit(key,[...tasks,{name:title,done:false}],"已新增 · " + key + " · " + title);
      });
      save.classList.add("mod-cta");
      name.addEventListener("keydown",e=>{
        if (e.key==="Enter" && !e.isComposing) { e.preventDefault(); save.click(); }
      });
      focus = name;
    } else {
      const tasks = [...items.values()].flat().filter(t=>t.key.length===7 || parseDay(t.key));
      tasks.push(...taskWriter.goalOnly(items,baseline));
      const rank = t => t.key===selected ? 0 : t.key.startsWith(selected.slice(0,7)) ? 1 : t.key>selected ? 2 : 3;
      tasks.sort((a,b)=>rank(a)-rank(b) || (rank(a)===3 ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key)));
      if (!tasks.length) {
        hint.textContent = "计划任务中暂无可删除的任务。";
        cancel.textContent = "返回";
        focus = cancel;
      } else {
        const search = el("input","wm-task-search",null,fields);
        search.type = "search";
        search.placeholder = "搜索任务、日期或月份";
        search.setAttribute("aria-label",search.placeholder);
        const list = el("div","wm-task-list",null,fields);
        let choice = null;
        const remove = button(actions,"确认删除",async()=>{
          if (!choice) return;
          const {key,name} = choice;
          const edits = choice.goalOnly ? [] : items.get(key).map(t=>t===choice ? {remove:true} : t);
          await commit(key, edits, (key.length===7 ? "已删除并清除计数 · " : "已删除日任务 · ") + key + " · " + name, choice.goalOnly ? choice : null);
        });
        remove.classList.add("mod-warning");
        function filter() {
          choice = null;
          remove.textContent = "确认删除";
          remove.disabled = true;
          list.replaceChildren();
          let selectedRow = null;
          const term = search.value.trim().toLowerCase();
          const matches = tasks.filter(t=>(t.key+" "+t.name).toLowerCase().includes(term));
          hint.textContent = matches.length ? "选择一项。删除月任务会清除该月计数和目标，其他月份不受影响。" : "没有匹配的任务。";
          for (const t of matches) {
            const row = el("label","wm-task-choice",null,list);
            const radio = el("input","",null,row);
            radio.type="radio";
            radio.name = dialog.getAttribute("aria-labelledby");
            const caption = el("span","",null,row);
            el("small","",t.key + (t.key===selected ? " · 所选日期" : t.goalOnly ? " · 月度目标" : t.key.length===7 ? " · 月任务" : " · 日任务") + (t.done ? " · 已完成" : ""),caption);
            el("span","",t.name,caption);
            radio.addEventListener("change",()=>{
              selectedRow?.classList.remove("is-selected");
              selectedRow = row;
              row.classList.add("is-selected");
              choice = t;
              remove.disabled = false;
              const monthly = t.key.length === 7;
              remove.textContent = monthly ? "删除并清除计数" : "确认删除";
              hint.textContent = monthly
                ? "将删除「" + t.name + "」，并清除 " + t.key + " 的计数和目标。其他月份不受影响。"
                : "仅删除 " + t.key + " 的日任务「" + t.name + "」。同名月任务不受影响。";
            });
          }
        }
        search.addEventListener("input",filter);
        filter();
        focus = search;
      }
    }
    dialog.showModal();
    focus.focus();
  }

  function addTaskShortcuts(card, group, date) {
    const make = (title, key, removing) => {
      const b = button(group,title,()=>quickTask(date,removing));
      b.classList.add(removing ? "wm-delete-task" : "wm-add-task");
      b.title = title + " · ⌥⇧" + key + "（Alt + Shift + " + key + "）";
      b.setAttribute("aria-keyshortcuts","Alt+Shift+" + key);
      b.setAttribute("aria-haspopup","dialog");
      return b;
    };
    const add = make("新增任务","N",false);
    const remove = make("删除任务","D",true);
    group.prepend(add,remove);
    card.tabIndex = 0;
    card.setAttribute("aria-label","每日记录，按 Alt + Shift + N 新增任务，按 Alt + Shift + D 选择要删除的任务");
    card.addEventListener("keydown",event=>{
      if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.repeat ||
          event.isComposing || event.defaultPrevented || event.target.closest("input,textarea,select,dialog")) return;
      const action = event.code === "KeyN" ? add : event.code === "KeyD" ? remove : null;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action.click();
    },true);
  }

  function renderToday() {
    const date = state.day;
    const start = monthOf(date);
    const upcoming = start > today;
    const isToday = keyOf(date) === keyOf(today);
    const dayLabel = isToday ? "今天 · " : keyOf(date) === keyOf(addDays(today, -1)) ? "昨天 · " : "";
    const card = el("section", "wm-today-card", null, root);
    card.style.setProperty("--plan-color", planColors[date.getUTCMonth()]);
    const header = el("div", "wm-nav wm-plan-header", null, card);
    planTitle(header, "每日记录", "DAILY LOG");
    const navigation = el("div", "wm-day-navigation wm-controls wm-plan-tools", null, header);
    navigation.setAttribute("role", "group");
    navigation.setAttribute("aria-label", planPath ? "每日记录和月任务导航" : "每日记录导航");
    button(navigation, "‹ 上月任务", () => jumpTaskMonth(-1), "查看上个月的任务").classList.add("wm-prev-month");
    const previous = button(navigation, "‹ 前一天", () => { state.day = addDays(date, -1); render(); }, "查看前一天记录");
    previous.disabled = upcoming;
    button(navigation, "回到今天", async () => { today = localToday(); state.day = today; await reload(); }).classList.add("wm-back-today");
    const next = button(navigation, "后一天 ›", () => { state.day = addDays(date, 1); render(); }, "查看后一天记录");
    next.disabled = date >= today;
    button(navigation, "下月任务 ›", () => jumpTaskMonth(1), "查看下个月的任务").classList.add("wm-next-month");

    const panel = el("div", "wm-month-card", null, card);
    const band = el("div", "wm-month-band", null, panel);
    const subjects = subjectsFor(date);
    band.setAttribute("aria-live","polite");
    el("strong", "wm-eyebrow", upcoming ? monthLabel(start) + " · 月任务" : dayLabel + monthLabel(date) + " " + date.getUTCDate() + " 日", band);
    el("span", "", upcoming ? "共 " + subjects.length + " 项" : "星期" + weekNames[(date.getUTCDay() + 6) % 7], band);
    const cards = el("section", "wm-subjects", null, panel);
    cards.setAttribute("aria-label","当月任务");
    cards.dataset.month = keyOf(start).slice(0,7);
    if (!subjects.length && !planError) el("p","wm-no-tasks","本月还没有月任务。点击「新增任务」，选择「月计划」开始。",cards);
    if (subjects.length === 1) cards.classList.add("wm-single");
    let total = 0, count = 0;
    const before = totalsBefore(date, subjects);
    for (const [i, h] of subjects.entries()) {
      const r = reading(date, h);
      if (r.value != null) { total += r.value; count++; }
      const goal = goalFor(start, h);
      const sum = upcoming || before[i] == null || r.kind === "invalid" ? null : before[i] + (r.value ?? 0);
      const percent = progressPercent(sum, goal);
      const box = el("div", "wm-subject", null, cards);
      box.style.setProperty("--subject", h.color);
      const heading = el("div", "wm-subject-heading", null, box);
      const tasks = planItems.get(cards.dataset.month) ?? [];
      const task = tasks.find(t=>t.name===h.name);
      if (task) {
        const label = el("label","wm-task-title",null,heading);
        const check = el("input","",null,label);
        check.type = "checkbox";
        check.checked = task.done;
        check.title = task.done ? "撤销完成" : "标记月任务完成";
        el("strong","",h.name,label);
        check.addEventListener("change",async()=>{
          const edits = tasks.map(t=>t===task ? {...t,done:check.checked} : t);
          check.disabled = true;
          let error;
          try { await app.vault.process(planFile(),s=>updatePlan(s,task.key,tasks,edits)); }
          catch (err) { error = err; }
          await reload();
          if (active && error) showMessage("月任务未保存：" + error.message);
        });
      }
      if (!heading.firstChild) el("strong", "", h.name, heading);
      if (!goal) {
        const edit = button(heading, "设置总数", () => showGoal(start, h, goal), monthLabel(start) + " · " + h.name + " · 设置目标总数");
        edit.classList.add("wm-set-goal");
        edit.setAttribute("aria-haspopup", "dialog");
      } else {
        const value = el("strong", "wm-day-percent", percent ?? "—", heading);
        value.title = upcoming ? "该月尚未开始" : "截至 " + keyOf(date) + " 的月进度 · " + (percent ?? "待核对");
      }
      progressTrack(box, percent);
      const values = el("div", "wm-count-values", null, box);
      el("span", "", upcoming ? "未开始" : "当天 " + (r.kind === "missing" ? "未填" : describe(r, h)), values);
      const ratio = upcoming ? countRatio("—",goal) : sum == null ? "待核对" : countRatio(sum, goal);
      const editGoal = button(values, "本月累计 " + ratio, () => showGoal(start,h,goal),
        monthLabel(start) + " · " + h.name + " · 本月累计 " + ratio + " · 修改总数");
      editGoal.classList.add("wm-card-goal");
      editGoal.setAttribute("aria-haspopup","dialog");
    }
    const footer=el("div","wm-day-body",null,panel);
    if (upcoming) {
      el("span","","该月开始后可填写计数",footer);
      addTaskShortcuts(card,el("div","wm-count-actions wm-plan-only",null,footer),date);
      return;
    }
    el("span","",count ? (count===subjects.length?"当天合计 ":"当天已记录 ")+total+" 次" : "当天未填",footer);
    const group = countActions(footer,date,mode=>showDayDetails(date,mode));
    if (!subjects.length) {
      group.querySelectorAll("button").forEach(b=>b.disabled=true);
      footer.firstChild.textContent = "";
    }
    addTaskShortcuts(card,group,date);
  }
  function renderMonthProgress(cell, habit, future, total, goal) {
    const percent = future ? null : progressPercent(total, goal);
    const ratio = countRatio(future ? "—" : total, goal);
    el("strong", percent == null ? "wm-progress-unset" : "", percent ?? "—", cell);
    el("span", "wm-progress-ratio", ratio, cell);
    if (percent == null) {
      cell.title = future ? "该月尚未开始" : `本月累计 ${total} 次，点击「总数：XX」设置目标后显示百分比`;
      cell.setAttribute("aria-label", habit.name + " · " + cell.title);
      return;
    }
    const target = goal.amount;
    cell.style.color = habit.color;
    cell.title = `${habit.name} · 已完成 ${total} 次，目标 ${target} 次`;
    cell.setAttribute("aria-label", cell.title + "，进度 " + percent);
    progressTrack(cell, percent);
  }
  function renderMonthGrid(parent, start) {
    const subjects = subjectsFor(start);
    if (!subjects.length) {
      if (!planError) el("p", "wm-empty", "本月还没有月任务。点击「新增任务」，选择「月计划」开始。", parent);
      return;
    }
    const wrap = el("div", "wm-scroll", null, parent);
    wrap.dataset.month = keyOf(start);
    const frame = el("div", "wm-table-frame", null, wrap);
    const table = el("table", "wm-matrix", null, frame);
    const days = monthDays(start), subjectWidth = 86, progressWidth = 74;
    table.style.setProperty("--wm-subject-width", subjectWidth + "px");
    table.style.setProperty("--wm-progress-width", progressWidth + "px");
    const cols = el("colgroup", "", null, table);
    el("col", "wm-subject-col", null, cols);
    el("col", "wm-progress-col", null, cols);
    el("col", "wm-date-col", null, cols).span = days;
    const header = el("tr", "", null, el("thead", "", null, table));
    el("th", "", "科目 / 日期", header).scope = "col";
    el("th", "wm-progress", "进度", header).scope = "col";
    const dates = Array.from({length:days}, (_,i) => addDays(start,i));
    const dateClass = date => [0,6].includes(date.getUTCDay()) ? "wm-weekend" : "";
    for (const date of dates) {
      const cell = el("th", dateClass(date), String(date.getUTCDate()), header);
      cell.scope = "col";
      if (keyOf(date) === keyOf(today)) cell.classList.add("wm-current-column");
    }
    const body = el("tbody", "", null, table);
    let maxLength = 0;
    for (const habit of subjects) {
      const row = el("tr", "", null, body);
      row.style.setProperty("--subject", habit.color);
      const label = el("th", "wm-habit", habit.name, row);
      label.scope = "row";
      const goal = goalFor(start,habit);
      periodLabel(label,start,habit,goal);
      const progress = el("td", "wm-progress", null, row);
      let total = 0;
      for (const date of dates) {
        const r = reading(date, habit);
        if (r.value != null) total += r.value;
        dayButton(el("td", dateClass(date), null, row), date, habit, r, total, goal);
      }
      maxLength = Math.max(maxLength, countRatio(total, goal).length);
      renderMonthProgress(progress, habit, start > today, total, goal);
    }
    const dayWidth = Math.max(44, maxLength * 8 + 10);
    const matrixWidth = `${subjectWidth + progressWidth + days * (dayWidth + 1) + 3}px`;
    table.style.setProperty("--wm-day-width", dayWidth + "px");
    frame.style.setProperty("--wm-matrix-width", matrixWidth);
  }
  function renderMonth() {
    const section = el("section", "wm-section wm-month", null, root);
    const start = state.month;
    const select = d => {
      if (d.getUTCFullYear()<1000 || d.getUTCFullYear()>9999) return;
      state.month = monthOf(d);
      render();
    };
    section.style.setProperty("--plan-color", planColors[start.getUTCMonth()]);
    nav(section, "月计划", () => select(shiftMonth(start,-1)),
      () => { today=localToday(); select(today); }, () => select(shiftMonth(start,1)), "回到本月");
    el("p","wm-plan-help","点虚线圈补记次数，点数字查看或修改。数字为截至当天的累计次数/目标总数，XX 表示未设目标。",section);
    const card = el("div","wm-month-card",null,section);
    const band = el("div","wm-month-band",null,card);
    el("strong", "", monthLabel(start), band);
    if (!recordError) renderMonthGrid(card,start);
  }

  const monthNames = "一 二 三 四 五 六 七 八 九 十 十一 十二".split(" ").map(n => n + "月");
  const weekNames = "一二三四五六日";
  const planColors = ["#ff79a9","#ff9b56","#ffe252","#b6e84e","#38dbb1","#54c9fc",
                      "#4bd4e7","#869eff","#b997fc","#fa85cf","#ff8672","#ffc040"];
  let planYear, yearCounts;
  function planFile() {
    const file = app.vault.getAbstractFileByPath(planPath);
    if (!(file instanceof TFile) || file.path !== planPath) throw Error("找不到任务文件 " + planPath);
    return file;
  }
  function taskSection(key) {
    if (/^\d{4}$/.test(key) && parseDay(key + "-01-01")) return key + " 年计划";
    if (key.startsWith("W:")) {
      const monday = parseDay(key.slice(2));
      if (monday?.getUTCDay() === 1) return key.slice(2) + " 周计划";
    }
    if (key.length === 7 && parseDay(key + "-01")) return key;
    if (parseDay(key)) return key.slice(0,7);
    throw Error("请选择有效的年份、月份、周一或日期。");
  }
  function readPlan(text) {
    const lines = text.split(/\r?\n/), items = new Map(), sections = new Map();
    let scope = "";
    lines.forEach((line, i) => {
      if (/^#{1,6}\s/.test(line)) {
        scope = "";
        const title = line.trimEnd().match(/^## (\d{4} 年计划|\d{4}-\d{2}|\d{4}-\d{2}-\d{2} 周计划)$/)?.[1];
        if (!title) return;
        scope = title.endsWith("年计划") ? title.slice(0,4) : title.endsWith("周计划") ? "W:" + title.slice(0,10) : title;
        if (taskSection(scope) !== title || sections.has(title)) throw Error("请检查任务文件的重复标题或日期 " + title);
        sections.set(title,i);
        return;
      }
      if (!scope) return;
      const task = line.match(/^- \[([ xX])\] #task\s+(.+?)\s*$/);
      if (!task) return;
      const meta = task[2].match(/(?:\s+(?:⏳|✅|➕|📅|🛫)\s*\d{4}-\d{2}-\d{2})+$/u)?.[0] ?? "";
      const date = meta.match(/⏳\s*(\d{4}-\d{2}-\d{2})/)?.[1];
      if (date && !parseDay(date)) throw Error("请检查「计划任务」第 " + (i+1) + " 行的日期。");
      const key = date || scope;
      const name = task[2].slice(0,task[2].length - meta.length).trim();
      if (key.length === 7 && items.get(key)?.some(t=>t.name===name)) {
        throw Error(key+" 月任务重名，请先在任务文件里区分同名任务。");
      }
      if (!items.has(key)) items.set(key, []);
      items.get(key).push({i,line,key,name,meta,done:task[1] !== " "});
    });
    return {lines, items, sections};
  }
  async function loadPlan(ticket) {
    try {
      const text = await app.vault.read(planFile());
      if (!active || ticket !== revision) return;
      const items = readPlan(text).items;
      if (view === "year") {
        const counts = calendarYears(items);
        planYear = calendarSelection(counts, today.getUTCFullYear(), yearCounts, planYear);
        yearCounts = counts;
      }
      planItems = items;
      planError = "";
    } catch (err) {
      if (active && ticket === revision) { planItems = new Map(); planError = err.message; }
    }
  }
  function updatePlan(text, key, expected, edits) {
    const section = taskSection(key);
    const {lines, items, sections} = readPlan(text);
    const current = items.get(key) ?? [];
    if (current.length !== expected.length || current.some((t,i) => t.line !== expected[i].line))
      throw Error("任务已在其他地方修改，请关闭后重新打开。");
    if (key.length === 7) {
      const names = edits.filter(e=>!e.remove && e.name.trim()).map(e=>e.name.trim());
      if (new Set(names).size !== names.length) throw Error("同月任务请使用不同名称，以便分别计数。");
    }
    const stamp = keyOf(localToday()), additions = [];
    for (const [index, entry] of edits.entries()) {
      const old = current[index];
      if (entry.remove) { if (old) lines[old.i] = null; continue; }
      const name = entry.name.trim();
      if (!old && !name) continue;
      if (!name || /[\x00-\x1f]/.test(name)) throw Error("每条任务填一行，删除请点「移除」。");
      if (/(?:⏳|➕|✅|📅|🛫)\s*\d{4}-\d{2}-\d{2}/u.test(name))
        throw Error("日期由看板填写，只需输入任务内容。");
      let meta = old?.meta ?? (parseDay(key) ? " ⏳ " + key : "");
      if (key.length === 7 && !/[🛫📅]/u.test(meta)) meta = " 🛫 " + key + "-01" + meta;
      if (old && name === old.name && entry.done === old.done && meta === old.meta) continue;
      if (entry.done && !old?.done) meta += " ✅ " + stamp;
      if (!entry.done && old?.done) meta = meta.replace(/\s+✅\s*\d{4}-\d{2}-\d{2}/gu,"");
      const line = "- [" + (entry.done ? "x" : " ") + "] #task " + name + meta;
      if (old) lines[old.i] = line;
      else additions.push(line);
    }
    if (additions.length) {
      if (sections.has(section)) {
        let at = sections.get(section) + 1;
        while (at < lines.length && !/^#{1,6}\s/.test(lines[at])) at++;
        while (at > sections.get(section)+1 && !lines[at-1]?.trim()) at--;
        if (at === sections.get(section)+1) additions.unshift("");
        if (at === lines.length) additions.push("");
        lines.splice(at,0,...additions);
      } else {
        const following = [...sections].find(([m]) => m > section);
        const at = following ? following[1] : lines.length;
        const block = ["## " + section, "", ...additions, ""];
        if (lines[at-1]?.trim()) block.unshift("");
        lines.splice(at,0,...block);
      }
    }
    return lines.filter(line => line !== null).join(text.includes("\r\n") ? "\r\n" : "\n");
  }

  function editPlan(key, focusIndex = -1) {
    const tasks = planItems.get(key) ?? [];
    const baseline = key.length===7 && tasks.length ? taskWriter.snapshot() : null;
    const date = parseDay(key);
    const title = date ? monthLabel(date) + " " + date.getUTCDate() + " 日 · 周" + weekNames[(date.getUTCDay()+6)%7]
      : key.startsWith("W:") ? key.slice(2) + " 起 · 周任务"
      : key.length === 4 ? key + " 年 · 年度目标" : monthLabel(parseDay(key+"-01")) + " · 月任务";
    const {dialog,body} = detailDialog(title);
    dialog.classList.add("wm-plan-editor");
    const list = el("div","wm-plan-lines",null,body), fields = [];
    function addRow(task) {
      const row = el("div","wm-plan-line",null,list);
      const check = el("input","",null,row);
      check.type = "checkbox";
      check.checked = !!task?.done;
      check.setAttribute("aria-label","标记第 " + (fields.length+1) + " 条任务完成");
      const input = el("input","",null,row);
      input.type = "text";
      input.placeholder = date ? "添加当天任务" : "添加任务";
      input.setAttribute("aria-label","任务 " + (fields.length+1));
      input.value = task?.name ?? "";
      const field = {check, input, remove:false};
      fields.push(field);
      const sync = () => row.classList.toggle("is-complete",check.checked);
      sync();
      check.addEventListener("change",sync);
      const toggle = button(row, "移除", () => {
        field.remove = !field.remove;
        row.classList.toggle("is-removing",field.remove);
        input.disabled = check.disabled = field.remove;
        toggle.textContent = field.remove ? "撤销" : "移除";
        const deleting = key.length===7 && tasks.some((_,i)=>fields[i].remove);
        status.textContent = deleting ? "保存将同时清除所移除任务在 " + key + " 的计数和目标。其他月份不受影响。" : defaultHint;
        save.textContent = deleting ? "保存并清除计数" : "保存";
        save.classList.toggle("mod-warning",deleting);
        save.classList.toggle("mod-cta",!deleting);
      });
      toggle.classList.add("wm-plan-remove");
      input.addEventListener("keydown", e => {
        if (e.isComposing || e.key !== "Enter") return;
        e.preventDefault();
        if (e.shiftKey) addRow().focus();
        else save.click();
      });
      return input;
    }
    tasks.forEach(addRow);
    const next = addRow();
    const status = el("div","wm-plan-hint", key.length===7 ? "保存后生效。计数按名称关联，改名不会迁移历史计数。" : "勾选表示完成，保存后生效。",body);
    const defaultHint = status.textContent;
    status.setAttribute("role","status");
    const actions = el("div","wm-plan-actions",null,body);
    button(actions,"＋ 再加一条",()=>addRow().focus());
    const save = button(actions,"保存",async()=>{
      const edits = fields.map(f=>({name:f.input.value.trim(),done:f.check.checked,remove:f.remove}));
      if (!tasks.length && !edits.some(t=>t.name && !t.remove)) {
        status.textContent="请先填写任务。";
        next.focus();
        return;
      }
      try {
        await taskWriter.save(key,tasks,edits,baseline);
        dialog.close();
        await reload();
      } catch (err) {
        status.textContent=err.message;
        status.style.color="var(--text-error)";
      }
    });
    save.classList.add("mod-cta");
    dialog.showModal();
    (fields[focusIndex]?.input ?? next).focus();
  }


  function renderPlanMonth(parent, monthIndex) {
    const start = new Date(Date.UTC(planYear,monthIndex,1));
    const month = keyOf(start).slice(0,7);
    const offset = (start.getUTCDay()+6)%7, days = monthDays(start);
    const card = el("div","wm-plan-card",null,parent);
    card.style.setProperty("--plan-color",planColors[monthIndex]);
    const monthButton = button(card,monthNames[monthIndex],()=>editPlan(month), monthLabel(start)+" · 添加或修改月任务");
    monthButton.classList.add("wm-plan-name");
    monthButton.setAttribute("aria-haspopup","dialog");
    const week = el("div","wm-plan-week",null,card);
    for (const name of weekNames) el("span","",name,week);
    const dates = el("div","wm-plan-dates",null,card);
    const summaries = [...(planItems.get(month) ?? [])];
    for (let slot=0; slot<42; slot++) {
      const day = slot - offset + 1;
      if (day < 1 || day > days) { el("span","",null,dates); continue; }
      const key = keyOf(addDays(start,day-1)), tasks = planItems.get(key) ?? [];
      summaries.push(...tasks);
      const desc = tasks.length ? tasks.map(t => (t.done ? "✓ " : "") + t.name).join("、") : "添加任务";
      const cell = button(dates,String(day),()=>editPlan(key),key+" · 周"+weekNames[slot%7]+" · "+desc);
      cell.classList.add("wm-plan-date");
      cell.dataset.date = key;
      cell.setAttribute("aria-haspopup","dialog");
      if (tasks.length) cell.classList.add(tasks.every(t=>t.done) ? "is-finished" : "has-tasks");
      if (key === keyOf(today)) cell.setAttribute("aria-current","date");
    }
    const notes = el("div","wm-plan-notes",null,card);
    if (summaries.length) {
      for (const task of summaries) {
        const prefix = task.key === month ? "月" : Number(task.key.slice(-2)) + "日";
        const entry = button(notes,"",()=>editPlan(task.key,planItems.get(task.key).indexOf(task)),
          task.key+" · "+(task.done?"已完成 · ":"")+task.name);
        entry.classList.add("wm-plan-note");
        if (task.done) entry.classList.add("is-finished");
        el("span","wm-plan-mark",task.done ? "✓ " + prefix : prefix,entry);
        el("span","wm-plan-text",task.name,entry);
      }
    } else {
      const add = button(notes,"＋ 月任务",()=>editPlan(month), monthLabel(start)+" · 添加月任务");
      add.classList.add("wm-plan-add");
    }
  }
  function drawCalendar(host) {
    host.replaceChildren();
    const expanded = host.parentElement?.classList.contains("wm-plan-full");
    const header = el("div","wm-plan-header",null,host);
    planTitle(header,"年计划","ANNUAL PLAN");
    const tools = el("div","wm-plan-tools",null,header);
    const years = el("div","wm-plan-years",null,tools);
    function switchYear(year) {
      if (year<1000 || year>9999) return;
      planYear=year;
      refreshCalendars();
    }
    const shownYear = planYear ?? today.getUTCFullYear();
    button(years,"‹",()=>switchYear(shownYear-1),"上一年");
    const year = el("strong","",shownYear+" 年",years);
    year.setAttribute("aria-live","polite");
    button(years,"›",()=>switchYear(shownYear+1),"下一年");
    button(tools,"今年",()=>switchYear(localToday().getUTCFullYear()),"回到今年");
    button(tools,expanded ? "收起" : "展开",()=>expanded ? host.parentElement.close() : expandCalendar(),
      expanded ? "收起年历" : "展开年历");
    if (planError) { el("p","wm-message",planError,host); return; }
    const summary = el("div","wm-plan-summary",null,host);
    const selected = yearCounts.get(planYear);
    const label = (year, counts) => year + " 年 · 月任务 " + counts.monthly + " · 日任务 " + counts.dated;
    el("span","wm-plan-total",selected ? label(planYear,selected) : planYear + " 年暂无任务",summary);
    for (const [year, counts] of yearCounts) {
      if (year === planYear) continue;
      const link = button(summary,year+" 年 · "+(counts.monthly+counts.dated)+" 项 ›",
        ()=>switchYear(year),"查看 "+label(year,counts));
      link.classList.add("wm-plan-jump");
    }
    el("p","wm-plan-help","点月份添加月任务，点日期添加日任务。点下方任务可编辑或勾选完成。",host);
    const grid=el("div","wm-plan-grid",null,host);
    for (let m=0; m<12; m++) renderPlanMonth(grid,m);
  }
  function refreshCalendars() {
    root.querySelectorAll(".wm-plan").forEach(drawCalendar);
  }
  function expandCalendar() {
    const dialog = el("dialog","wm-plan-full",null,root);
    dialog.setAttribute("aria-label","年计划");
    dialog.addEventListener("close",()=>{dialog.remove(); if (root.isConnected) render();},{once:true});
    drawCalendar(el("section","wm-plan",null,dialog));
    dialog.showModal();
  }


  function renderWarnings() {
    if (!warnings.length) return;
    const details = el("details","wm-warnings",null,root);
    el("summary","",`数据检查 · ${warnings.length} 项待核对`,details);
    const ul = el("ul","",null,details);
    for(const msg of warnings) el("li","",msg,ul);
  }
  function renderTodayFrames() {
    for (const table of root.querySelectorAll(".wm-matrix")) {
      const cells = table.querySelectorAll(".wm-current-column");
      if (!cells.length) continue;
      const holder = table.parentElement;
      const frame = el("div", "wm-today-frame", null, holder);
      frame.setAttribute("aria-hidden", "true");
      const update = () => {
        if (!holder.isConnected) return;
        const origin = holder.getBoundingClientRect();
        const first = cells[0].getBoundingClientRect();
        const last = cells[cells.length - 1].getBoundingClientRect();
        Object.assign(frame.style, { left: `${first.left - origin.left}px`, top: `${first.top - origin.top}px`, width: `${first.width}px`, height: `${last.bottom - first.top}px` });
      };
      update();
      observer.observe(table);
      todayFrameUpdates.push(update);
    }
  }
  let todayFrameUpdates = [];
  let active = true;
  let revision = 0;
  let pending = false;
  const watched = new Set(view === "year" ? [planPath] : [recordPath, planPath]);
  const observer = new win.ResizeObserver(() => {
    if (!active || !root.isConnected) return;
    todayFrameUpdates.forEach(update => update());
  });
  function render() {
    if (!active) return;
    if (root.querySelector(".wm-plan-full[open]")) return refreshCalendars();
    const previous = root.querySelector(".wm-scroll");
    const left = previous?.dataset.month === keyOf(state.month) ? previous.scrollLeft : 0;
    todayFrameUpdates = [];
    observer.disconnect();
    root.replaceChildren();
    if (view === "year") {
      drawCalendar(el("section","wm-plan",null,root));
    } else {
      if (planError) el("p","wm-message",planError,root);
      if (recordError) el("p","wm-message",recordError,root);
      if (!recordError && !planError) {
        if (view === "day") renderToday();
        if (view === "month") {
          renderMonth();
          const scroll = root.querySelector(".wm-scroll");
          if (scroll && left) scroll.scrollLeft = left;
          renderTodayFrames();
        }
        renderWarnings();
      }
    }
    if (todayFrameUpdates.length) observer.observe(root);
  }
  async function reload() {
    if (!active) return;
    if (root.querySelector(".wm-detail[open]")) { pending = true; return; }
    pending = false;
    const ticket = ++revision;
    try {
      const loads = [];
      if (view !== "year") loads.push(loadRecords(ticket).catch(err => { if (ticket === revision) recordError = err.message; }));
      loads.push(loadPlan(ticket));
      await Promise.all(loads);
      if (!active || ticket !== revision) return;
      if (root.querySelector(".wm-detail[open]")) pending = true;
      else render();
    } catch (err) {
      if (active && ticket === revision) showMessage(err.message);
    }
  }
  const refreshFile = (file,oldPath) => {
    if (watched.has(file.path) || watched.has(oldPath)) return reload();
  };
  const events = ["modify","create","delete","rename"].map(event => app.vault.on(event,refreshFile));
  function refreshDate() {
    const now = localToday();
    if (!active || keyOf(now) === keyOf(today)) return;
    if (keyOf(state.day) === keyOf(today)) state.day = now;
    if (keyOf(state.month) === keyOf(monthOf(today))) state.month = monthOf(now);
    if (planYear === today.getUTCFullYear()) planYear = now.getUTCFullYear();
    today = now;
    void reload();
  }
  const clock = win.setInterval(refreshDate,60000);
  win.addEventListener("focus", refreshDate);
  void reload();
  return () => {
    active = false;
    win.clearInterval(clock);
    win.clearTimeout(messageTimer);
    win.removeEventListener("focus", refreshDate);
    observer.disconnect();
    events.forEach(ref=>app.vault.offref(ref));
    root.querySelectorAll("dialog[open]").forEach(d => d.close());
    root.replaceChildren();
  };
}
