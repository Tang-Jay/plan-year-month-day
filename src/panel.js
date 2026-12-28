// Older study logs also track subjects with only a monthly goal.
// A task explicitly scheduled in any month takes precedence over legacy goals.
function withMonthlyGoals(plan, legacyGoals, records) {
  if (!legacyGoals?.size) return plan;
  const result = new Map(plan), scheduled = new Set();
  for (const [key,tasks] of plan) {
    if (key.length !== 7) continue;
    for (const [title,name] of linkedCountKeys(tasks,key,records,legacyGoals)) {
      scheduled.add(title);
      scheduled.add(name);
    }
  }
  for (const id of legacyGoals.keys()) {
    const key = id.slice(0,7), name = id.slice(8);
    if (scheduled.has(name)) continue;
    if (result.get(key) === plan.get(key)) result.set(key,[...(plan.get(key) ?? [])]);
    result.get(key).push({key,name,done:false,goalOnly:true});
  }
  return result;
}

// The calendar and the monthly grid use identical daily readings and running totals.
function monthlyTotal(dates, read, drawDay) {
  let total = 0;
  for (const date of dates) {
    const result = read(date);
    if (result.value != null) total += result.value;
    drawDay?.(date,result,total);
  }
  return total;
}

function taskCompleted(task, reached) {
  return task.done || (task.key.length === 7 && reached(task.key).has(task.name));
}

// Keep a custom count on the scheduled line. A rename, reorder or duplicate title
// must never move it to a different task or create a monthly count column.
function parseDatedTitle(name) {
  const tag = name.match(/\s+<!-- pymd-day:(\d+)\/(\d+) -->$/);
  if (!tag) return {name};
  const dayCount = Number(tag[1]), dayGoal = Number(tag[2]);
  if (!Number.isSafeInteger(dayCount) || !Number.isSafeInteger(dayGoal) || dayGoal < 1)
    throw Error("请检查日任务的完成次数和目标总数。");
  return {name:name.slice(0,tag.index),dayCount,dayGoal};
}

function datedAmounts(task) {
  const amount = task.dayGoal ?? 1, count = task.dayCount ?? 0;
  // The checkbox can also be edited directly in the Markdown file.
  const value = task.done ? Math.max(amount,count) : count < amount ? count : 0;
  return {value,goal:{amount}};
}

function datedMarker(task) {
  const {value,goal} = datedAmounts(task);
  if (goal.amount===1 && value<=1) return "";
  return " <!-- pymd-day:"+value+"/"+goal.amount+" -->";
}

function updateDatedAmounts(task, {amount,value}) {
  const current = datedAmounts(task);
  const dayGoal = amount ?? current.goal.amount, dayCount = value ?? current.value;
  if (!Number.isSafeInteger(dayGoal) || dayGoal<1) throw Error("目标总数须为正整数。");
  if (!Number.isSafeInteger(dayCount) || dayCount<0) throw Error("完成次数须为 0 或正整数。");
  return {...task,dayGoal,dayCount,done:dayCount>=dayGoal};
}

function datedProgress(items, key) {
  if (key.length !== 10) return [];
  return (items.get(key) ?? []).map((task,index)=>({task,index,...datedAmounts(task)}));
}

function parseCount(raw) {
  if (!raw) return { kind: "missing" };
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value)) return { kind: "invalid" };
  return { kind: value === 0 ? "zero" : "value", value };
}

// A dated task has exactly one day of progress in either entry mode.
// Match by position within that date, including duplicate titles.
function countChanges(tasks, daily, monthly, initial, cumulative) {
  if (!daily.some(Boolean) && !monthly.some(Boolean)) throw Error("请至少填写一项，未完成可填 0。");
  const edits = tasks.map((task,i)=>{
    if (!daily[i]) return task;
    const {value} = parseCount(daily[i]);
    if (value == null) throw Error("日任务「"+wikiLabel(task.name)+"」的次数请填 0 或正整数。");
    return value === datedAmounts(task).value ? task : updateDatedAmounts(task,{value});
  });
  const monthlyChanged = monthly.some(Boolean) &&
    monthly.some((raw,i)=>raw!==initial[i] && (!cumulative || raw!==""));
  return {edits:edits.some((edit,i)=>edit!==tasks[i]) ? edits : null, monthlyChanged};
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
function mountPanel(app, root, settings, view, order) {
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
  const monthDates = start => Array.from({length:monthDays(start)}, (_,i) => addDays(start,i));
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
  const reachedByMonth = new Map();
  function visiblePlan(items) {
    return order.apply(settings,withMonthlyGoals(items,legacyLog && !recordError ? goals : null,pageMap));
  }
  function completed(task) {
    return taskCompleted(task, month=>{
      if (!reachedByMonth.has(month)) reachedByMonth.set(month,reachedMonthlyGoals(parseDay(month+"-01")));
      return reachedByMonth.get(month);
    });
  }
  function taskCheckbox(parent, task) {
    const check = el("input","",null,parent);
    check.type = "checkbox";
    check.checked = task ? completed(task) : false;
    // Automatic completion follows the counts. Only manual changes belong in the plan.
    check.disabled = check.checked && !task?.done;
    check.title = check.disabled ? "已达月目标，调整计数或目标后自动更新" : check.checked ? "撤销完成" : "标记完成";
    if (task?.dayGoal>1 || task?.dayCount>1)
      check.title = check.checked ? "撤销完成，次数清零" : "标记完成，次数补至目标";
    return check;
  }
  const palette = ["#0D9488","#6564D3","#C43973","#287EC0","#A86514","#54841B"];
  const datedColor = index => palette[(index+1)%palette.length];
  function subjectsFor(date) {
    const month = keyOf(date).slice(0,7);
    const tasks = planItems.get(month) ?? [];
    const keys = linkedCountKeys(tasks, month, pageMap, goals);
    return tasks.map((task,i) => {
      const title = task.name, name = keys.get(title);
      const suffix = normalizeLabel(wikiLabel(linkPrefixes(title).at(-1) ?? title));
      const rule = settings.rules.find(item=>suffix.endsWith(item.key));
      return {task, name, title, label:wikiLabel(title), unit:"次", color:palette[(rule?.color ?? task.colorIndex ?? i)%palette.length], defaultTotal:rule?.amount};
    });
  }

  // 每行一个日期。按表头读取各列，留空和填写零值分别处理。
  const decodeCell = value => value.replaceAll("&#124;","|").replaceAll("&amp;","&");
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
  function gridGoal(label,goal,taskLabel,action,open) {
    const caption = "总数：" + (goal?.amount ?? "XX");
    const edit = button(label,caption,open,taskLabel + " · " + caption + " · " + action);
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

  function taskText(parent, title) {
    for (const part of wikiParts(title)) {
      if (!part.target) { parent.append(part.text); continue; }
      const a = el("a","internal-link wm-task-link",part.text,parent);
      a.dataset.href = part.target;
      a.title = part.target;
      a.setAttribute("href","#");
      a.addEventListener("click",async event=>{
        event.preventDefault();
        event.stopPropagation();
        try {
          a.closest("dialog.wm-plan-full")?.close();
          await app.workspace.openLinkText(part.target,planPath,true);
        } catch (error) { showMessage("无法打开链接：" + error.message); }
      });
    }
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
    if (prior == null) throw Error(subject.label + " 此前的记录有误，请先核对。");
    const count = parseCount(raw);
    if (count.value == null) throw Error("累计次数请填 0 或正整数。");
    if (count.value < prior) throw Error(subject.label + " 此前已累计 " + prior + " 次。若要减少，请先修改此前的记录。");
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
  function amountDialog({title,field="目标总数",amount,unit="次",message,reset,commit}) {
    const {dialog, body} = detailDialog(title);
    const row = el("div", "wm-detail-row wm-goal-row", null, body);
    const label = el("label", "", field, row);
    const input = el("input", "", null, row);
    input.id = "pymd-goal-" + (++nextControlId);
    label.htmlFor = input.id;
    input.value = amount ?? "";
    input.placeholder = "XX";
    input.inputMode = "numeric";
    el("span", "", unit, row);
    const hint = el("p", "wm-subtitle", message, body);
    hint.setAttribute("role", "status");
    const actions = el("div", "wm-controls", null, body);
    let busy = false;
    async function save(target) {
      if (busy) return;
      busy = true;
      try {
        await commit(target);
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
    if (reset) button(actions,reset,()=>save(null),reset==="清除目标" ? "只清除本月该科的目标，保留已填计数" : reset);
    input.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submit.click(); }
    });
    dialog.showModal();
    input.focus();
    input.select();
  }
  function showGoal(start, h, goal) {
    amountDialog({
      title:monthLabel(start) + " · " + h.label,amount:goal?.amount,unit:h.unit,
      message:h.defaultTotal
        ? "默认总数为 " + h.defaultTotal + " 次。修改只对本月的「" + h.label + "」生效。"
        : "填写本月计划完成的总次数。进度按本月累计次数计算。",
      reset:goal?.line && (h.defaultTotal ? "恢复默认" : "清除目标"),
      commit:target=>{
        if (target!==null) goalAmount(target);
        return app.vault.process(recordFile(), text=>updateGoal(text,start,h,goal?.line,target));
      }
    });
  }
  function showDatedAmount(task, editCount=false) {
    const date = parseDay(task.key), name = wikiLabel(task.name);
    const tasks = planItems.get(task.key);
    const {value,goal} = datedAmounts(task);
    amountDialog({
      title:monthLabel(date)+" "+date.getUTCDate()+" 日 · "+name,
      field:editCount ? "完成次数" : "目标总数",
      amount:editCount ? value : goal.amount,
      message:editCount
        ? "填写当天已完成的总次数。达到 "+goal.amount+" 次后自动勾选，填 0 可清零。"
        : "默认总数为 1 次。修改只对当天的「"+name+"」生效，保留已完成的 "+value+" 次。",
      reset:editCount ? null : "恢复默认",
      commit:raw=>{
        if (editCount && task.key>keyOf(localToday())) throw Error("只能填写今天和以前的日期。");
        const change = editCount ? {value:parseCount(raw).value} : {amount:raw===null ? 1 : goalAmount(raw)};
        if (editCount && change.value==null) throw Error("完成次数须为 0 或正整数。");
        const edited = updateDatedAmounts(task,change);
        return taskWriter.save(task.key,tasks,tasks.map(t=>t===task ? edited : t));
      }
    });
  }
  function dailyLabel(date) {
    return keyOf(date) === keyOf(today) ? "今日新增计数" : "当日新增计数";
  }
  function countVerb(key) {
    return pageMap.has(key) || datedProgress(planItems,key).some(d=>d.value>0) ? "修改" : "填写";
  }
  function countActions(parent, date, open) {
    const group = el("div", "wm-count-actions", null, parent);
    const verb = countVerb(keyOf(date));
    const daily = button(group, dailyLabel(date), () => open("daily"));
    const cumulative = button(group, verb+"累计计数", () => open("cumulative"));
    daily.classList.add("wm-edit-daily");
    cumulative.classList.add("wm-edit-cumulative");
    return group;
  }
  function countInput(row, {label,placeholder,value,disabled=false,preview}) {
    const input = el("input","",null,row);
    // Obsidian themes target input[type=text] explicitly.
    input.type = "text";
    input.inputMode = "numeric";
    input.placeholder = placeholder;
    input.setAttribute("aria-label",label+" · "+placeholder);
    input.value = value ?? "";
    input.disabled = disabled;
    input.addEventListener("focus",()=>input.select(),{once:true});
    if (!preview) return input;
    const note = el("small","wm-count-preview",null,row);
    note.id = "pymd-count-" + (++nextControlId);
    note.setAttribute("aria-live","polite");
    input.setAttribute("aria-describedby",note.id);
    const refresh = ()=>{
      try {
        note.textContent = preview(input.value.trim());
        input.removeAttribute("aria-invalid");
      } catch (err) {
        note.textContent = err.message;
        input.setAttribute("aria-invalid","true");
      }
    };
    input.addEventListener("input",refresh);
    refresh();
    return input;
  }
  function datedCountRow(body, {task,index,value,goal}, editing, cumulative) {
    const row = el(editing ? "label":"div","wm-detail-row wm-dated-row",null,body);
    const name = wikiLabel(task.name);
    el("span","",name,row).style.color=datedColor(index);
    if (!editing) return el("strong","",countRatio(value,goal)+" 次",row);
    const label = "日任务 · "+name;
    const initial = value || "";
    if (!cumulative) return countInput(row,{label,placeholder:"当天次数",value:initial});
    return countInput(row,{
      label,placeholder:"当天累计次数",value:initial,
      preview:raw=>{
        const count = parseCount(raw);
        if (count.kind==="invalid") throw Error("请填写 0 或正整数。");
        const total = count.value ?? value;
        return "当天进度 "+countRatio(total,goal)+" · "+progressPercent(total,goal);
      }
    });
  }
  function showDayDetails(date, initialMode = "view") {
    const key = keyOf(date), rows = pageMap.get(key) ?? [];
    const subjects = subjectsFor(date);
    const tasks = planItems.get(key) ?? [], dated = datedProgress(planItems,key);
    if (!subjects.length && !dated.length) return;
    const {dialog, body} = detailDialog(key+" · 计数");
    const before = totalsBefore(date, subjects);
    function draw(mode) {
      const editing = mode !== "view", cumulative = mode === "cumulative";
      const verb = countVerb(key);
      dialog.querySelector("h3").textContent = key + " · " +
        (editing ? (cumulative ? verb + "累计计数" : dailyLabel(date)) : "计数");
      body.replaceChildren();
      if(rows.length>1 && subjects.length) {el("p","wm-subtitle","日期重复，请先在「计数记录」中合并同一天的记录。",body);return;}
      if (dated.length && subjects.length) el("div","wm-count-group","月任务",body);
      const inputs = subjects.map((h,i)=>{
        const row = el(editing ? "label":"div","wm-detail-row",null,body);
        el("span","",h.label,row).style.color=h.color;
        if (!editing) return el("strong","",describe(reading(date,h),h),row);
        const label = "月任务 · "+h.label, field = rows[0]?.fields.get(h.name);
        if (!cumulative) return countInput(row,{label,placeholder:"当天次数",value:field?.raw});
        const base = before[i], original = field?.value;
        return countInput(row,{
          label,placeholder:"本月累计次数",disabled:base==null,
          value:base!=null && original!=null ? base+original : "",
          preview:raw=>{
            if (base==null) throw Error("此前的记录有误，请先核对。");
            const daily = raw ? dailyCount(raw,base,h) : original;
            return "此前累计 " + base + " 次 · 当天" + (daily == null ? "未填" : " " + daily + " 次");
          }
        });
      });
      if(date>today) return;
      if (dated.length) el("div","wm-count-group","日任务",body);
      const dailyInputs = dated.map(item=>datedCountRow(body,item,editing,cumulative));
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
      const initial = inputs.map(input=>input.value.trim());
      const help = !dated.length ? (cumulative
        ? "填写从月初到所选日期的累计次数。保存只调整当天，留空的科目保持原样。"
        : "填写这一天新增的总次数。再次保存会更新当天的数值。留空表示未填，填 0 表示未完成。")
        : !subjects.length ? "填写当天已完成的总次数。留空保留原值，填 0 清零。"
        : cumulative ? "月任务填月初至当天的累计次数，日任务填当天已完成的总次数。留空保留原值。"
        : "填写当天已完成的总次数，重复保存不会累加。日任务留空保留原值，填 0 清零。";
      const hint=el("p","wm-subtitle",help,body);
      hint.setAttribute("role","status");
      button(body,"保存",async()=>{
        try {
          if (key>keyOf(localToday())) throw Error("只能填写今天和以前的日期。");
          const raw=inputs.map(i=>i.value.trim());
          const daily=dailyInputs.map(i=>i.value.trim());
          const {edits,monthlyChanged}=countChanges(tasks,daily,raw,initial,cumulative);
          const updateCounts = monthlyChanged
            ? text=>updateLog(text,key,raw,rows[0]?.line,subjects,cumulative ? before : null)
            : null;
          await taskWriter.saveCounts(key,tasks,edits,updateCounts);
          dialog.close();
          await reload();
        } catch(err) {hint.textContent=err.message; hint.style.color="var(--text-error)";}
      }).classList.add("mod-cta");
      if(dialog.open) dialog.querySelector("input:not(:disabled)")?.select();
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
    const b = button(parent, text, () => showDayDetails(date), `${keyOf(date)} · ${habit.label} · ${detail}`);
    b.classList.add("wm-day", "wm-" + r.kind);
    b.disabled = r.kind === "future";
    if (!b.disabled) b.setAttribute("aria-haspopup","dialog");
    if (parent.classList.contains("wm-current-column")) b.setAttribute("aria-current", "date");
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
  const taskWriter = taskChanges({vault:app.vault,planFile,recordFile,updatePlan,parseLog,parseGoals});
  async function saveTasks(key,tasks,edits,baseline) {
    await taskWriter.save(key,tasks,edits,baseline);
    if (key.length!==7) return;
    const names = edits.filter(e=>!e.remove && e.name.trim()).map(e=>e.name.trim());
    if (names.length===tasks.length && names.every((n,i)=>n===tasks[i].name)) return;
    try { await order.set(settings,key,names,true); }
    catch (error) { new Notice("任务已保存，排序未更新。" + error.message); }
  }
  async function quickTask(date, removing) {
    const file = planFile();
    const items = visiblePlan(readPlan(await app.vault.read(file)).items);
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
    async function commit(key, edits, text) {
      if (busy) return;
      busy = true;
      try {
        await saveTasks(key,items.get(key) ?? [],edits,baseline);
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
      name.placeholder = "输入任务，键入 [[ 链接笔记";
      enableTaskLinks(app,planPath,name,"pymd-links-"+(++nextControlId));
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
          : "日任务默认目标为 1 次，点月计划中的「总数」可修改。可提前安排未来日期。";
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
        if (e.key==="Enter" && !e.isComposing && !e.defaultPrevented && e.keyCode!==229) { e.preventDefault(); save.click(); }
      });
      focus = name;
    } else {
      const tasks = [...items.values()].flat().filter(t=>t.key.length===7 || parseDay(t.key));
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
          const edits = items.get(key).map(t=>t===choice ? {remove:true} : t);
          await commit(key, edits, (key.length===7 ? "已删除并清除计数 · " : "已删除日任务 · ") + key + " · " + name);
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
            el("small","",t.key + (t.key===selected ? " · 所选日期" : t.key.length===7 ? " · 月任务" : " · 日任务") + (completed(t) ? " · 已完成" : ""),caption);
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

  function taskCard(cards, task, color) {
    const box = el("div", "wm-subject", null, cards);
    box.style.setProperty("--subject", color);
    const heading = el("div", "wm-subject-heading", null, box);
    const tasks = planItems.get(task.key);
    const label = el("label","wm-task-title",null,heading);
    const check = taskCheckbox(label,task);
    taskText(el("strong","",null,label),task.name);
    check.addEventListener("change",async()=>{
      const edits = tasks.map(t=>t===task ? {...t,done:check.checked} : t);
      check.disabled = true;
      let error;
      try { await taskWriter.save(task.key,tasks,edits); }
      catch (err) { error = err; }
      await reload();
      if (active && error) showMessage("任务未保存：" + error.message);
    });
    return {box,heading};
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
    const dated = upcoming ? [] : datedProgress(planItems,keyOf(date));
    band.setAttribute("aria-live","polite");
    el("strong", "wm-eyebrow", upcoming ? monthLabel(start) + " · 月任务" : dayLabel + monthLabel(date) + " " + date.getUTCDate() + " 日", band);
    el("span", "", upcoming ? "共 " + subjects.length + " 项" : "星期" + weekNames[(date.getUTCDay() + 6) % 7], band);
    const cards = el("section", "wm-subjects", null, panel);
    cards.setAttribute("aria-label",upcoming ? "当月任务" : "当天的月任务和日任务");
    cards.dataset.month = keyOf(start).slice(0,7);
    if (!subjects.length && !dated.length && !planError) el("p","wm-no-tasks",upcoming
      ? "本月还没有月任务。点击「新增任务」，选择「月计划」开始。"
      : "当天还没有任务。点击「新增任务」安排月任务或日任务。",cards);
    if (subjects.length + dated.length === 1) cards.classList.add("wm-single");
    let total = 0, count = 0;
    const before = totalsBefore(date, subjects);
    for (const [i, h] of subjects.entries()) {
      const r = reading(date, h);
      if (r.value != null) { total += r.value; count++; }
      const goal = goalFor(start, h);
      const sum = upcoming || before[i] == null || r.kind === "invalid" ? null : before[i] + (r.value ?? 0);
      const percent = progressPercent(sum, goal);
      const {box,heading} = taskCard(cards,h.task,h.color);
      if (!goal) {
        const edit = button(heading, "设置总数", () => showGoal(start, h, goal), monthLabel(start) + " · " + h.label + " · 设置目标总数");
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
        monthLabel(start) + " · " + h.label + " · 本月累计 " + ratio + " · 修改总数");
      editGoal.classList.add("wm-card-goal");
      editGoal.setAttribute("aria-haspopup","dialog");
    }
    let dayCount = 0, finished = 0;
    for (const {task,index,value,goal} of dated) {
      dayCount += value;
      if (task.done) finished++;
      const {box,heading} = taskCard(cards,task,datedColor(index));
      box.classList.add("wm-dated-task");
      const percent = progressPercent(value,goal);
      el("strong","wm-day-percent",percent,heading);
      progressTrack(box,percent);
      const values = el("div","wm-count-values",null,box);
      const caption = task.key + " · " + wikiLabel(task.name);
      const count = button(values,"当天 " + value + " 次",()=>showDatedAmount(task,true),
        caption+" · 当天 "+value+" 次 · 修改完成次数");
      count.classList.add("wm-dated-count");
      count.setAttribute("aria-haspopup","dialog");
      const ratio = "日任务 " + countRatio(value,goal);
      const edit = button(values,ratio,()=>showDatedAmount(task),
        caption + " · " + ratio + " · 修改总数");
      edit.classList.add("wm-card-goal");
      edit.setAttribute("aria-haspopup","dialog");
    }
    const footer=el("div","wm-day-body",null,panel);
    let summary = "";
    if (upcoming) summary = "该月开始后可填写计数";
    else {
      if (count || dayCount) summary = (count===subjects.length ? "当天合计 " : "当天已记录 ") + (total+dayCount) + " 次";
      else if (subjects.length) summary = dated.length ? "月任务未填" : "当天未填";
      if (dated.length) summary += (summary ? " · " : "") + "日任务 " + finished + "/" + dated.length;
    }
    el("span","",summary,footer);
    const group = upcoming || (!subjects.length && !dated.length)
      ? el("div","wm-count-actions wm-plan-only",null,footer)
      : countActions(footer,date,mode=>showDayDetails(date,mode));
    addTaskShortcuts(card,group,date);
  }
  function renderMonthProgress(cell, habit, future, total, goal) {
    const percent = future ? null : progressPercent(total, goal);
    const ratio = countRatio(future ? "—" : total, goal);
    el("strong", percent == null ? "wm-progress-unset" : "", percent ?? "—", cell);
    el("span", "wm-progress-ratio", ratio, cell);
    if (percent == null) {
      cell.title = future ? "该月尚未开始" : `本月累计 ${total} 次，点击「总数：XX」设置目标后显示百分比`;
      cell.setAttribute("aria-label", habit.label + " · " + cell.title);
      return;
    }
    const target = goal.amount;
    cell.style.color = habit.color;
    cell.title = `${habit.label} · 已完成 ${total} 次，目标 ${target} 次`;
    cell.setAttribute("aria-label", cell.title + "，进度 " + percent);
    progressTrack(cell, percent);
  }
  function gridRow(body, task, color) {
    const row = el("tr", "", null, body);
    row.style.setProperty("--subject", color);
    const label = el("th", "wm-habit", null, row);
    label.scope = "row";
    label.style.color = color;
    const name = el("span","wm-habit-name",null,label);
    name.classList.toggle("is-finished",completed(task));
    taskText(name,task.name);
    const progress = el("td", "wm-progress", null, row);
    return {row,label,progress};
  }
  function renderMonthGrid(parent, start) {
    const subjects = subjectsFor(start);
    const wrap = el("div", "wm-scroll", null, parent);
    wrap.dataset.month = keyOf(start);
    const frame = el("div", "wm-table-frame", null, wrap);
    const table = el("table", "wm-matrix", null, frame);
    const sortable = subjects.length>1;
    const dates = monthDates(start), days = dates.length, subjectWidth = sortable ? 108 : 86, progressWidth = 74;
    table.style.setProperty("--wm-subject-width", subjectWidth + "px");
    table.style.setProperty("--wm-progress-width", progressWidth + "px");
    const cols = el("colgroup", "", null, table);
    el("col", "wm-subject-col", null, cols);
    el("col", "wm-progress-col", null, cols);
    el("col", "wm-date-col", null, cols).span = days;
    const header = el("tr", "", null, el("thead", "", null, table));
    el("th", "", "科目 / 日期", header).scope = "col";
    el("th", "wm-progress", "进度", header).scope = "col";
    const columns = dates.map(date=>{
      const key = keyOf(date);
      const classes = [0,6].includes(date.getUTCDay()) ? ["wm-weekend"] : [];
      if (key === keyOf(today)) classes.push("wm-current-column");
      const cls = classes.join(" ");
      const cell = el("th", cls, null, header);
      cell.scope = "col";
      const add = button(cell,String(date.getUTCDate()),()=>editPlan(key),key+" · 添加或编辑日任务");
      add.classList.add("wm-date-heading");
      add.setAttribute("aria-haspopup","dialog");
      if (key === keyOf(today)) add.setAttribute("aria-current","date");
      return {key,cls};
    });
    const body = subjects.length ? el("tbody", "", null, table) : null;
    let maxLength = 0;
    for (const habit of subjects) {
      const {row,label,progress} = gridRow(body,habit.task,habit.color);
      const goal = goalFor(start,habit);
      gridGoal(label,goal,monthLabel(start)+" · "+habit.label,goal ? "修改目标" : "设置目标",
        ()=>showGoal(start,habit,goal));
      const total = monthlyTotal(dates, date=>reading(date,habit), (date,r,running)=>{
        dayButton(el("td", columns[date.getUTCDate()-1].cls, null, row), date, habit, r, running, goal);
      });
      maxLength = Math.max(maxLength, countRatio(total, goal).length);
      renderMonthProgress(progress, habit, start > today, total, goal);
    }
    // Keep one-off tasks in calendar order, outside the body used for monthly sorting.
    const dated = columns.flatMap(({key})=>datedProgress(planItems,key));
    if (dated.length) {
      const dayBody = el("tbody","wm-dated-rows",null,table);
      for (const {task,index,value,goal} of dated) {
        const color = datedColor(index);
        const {row,label,progress} = gridRow(dayBody,task,color);
        const caption = task.key + " · " + wikiLabel(task.name);
        const edit = ()=>editPlan(task.key,index);
        gridGoal(label,goal,caption,"修改日任务总数",()=>showDatedAmount(task));
        renderMonthProgress(progress,{label:caption,color},false,value,goal);
        const ratio = countRatio(value,goal);
        maxLength = Math.max(maxLength,ratio.length);
        for (const {key,cls} of columns) {
          const cell = el("td",cls,null,row);
          if (key !== task.key) continue;
          const entry = button(cell,ratio,edit,caption+" · 日任务 "+ratio+" · 查看或修改");
          entry.classList.add("wm-day",value ? "wm-value" : "wm-zero");
          entry.setAttribute("aria-haspopup","dialog");
          if (key === keyOf(today)) entry.setAttribute("aria-current","date");
        }
      }
    } else if (!subjects.length && !planError) {
      el("p","wm-empty","本月还没有任务。点上方日期添加日任务，或在「每日记录」里新增月任务。",parent);
    }
    const dayWidth = Math.max(44, maxLength * 8 + 10);
    if (sortable) {
      const month = keyOf(start).slice(0,7), tasks = planItems.get(month);
      bindSubjectOrder(body,subjects,async(from,to)=>{
        if (!active || tasks!==planItems.get(month)) throw Error("任务已更新，请重试。");
        const names = moveSubject(tasks,from,to);
        if (!names) return;
        await order.set(settings,month,names);
        if (!active || state.month!==start) return;
        const handle = root.querySelectorAll(".wm-order-handle")[to];
        handle?.focus({preventScroll:true});
      });
    }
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
    const tip = (planItems.get(keyOf(start).slice(0,7))?.length ?? 0)>1 ? "拖动或点击左侧手柄调整月任务顺序。" : "";
    el("p","wm-plan-help",tip+"点表头日期添加日任务，点「总数」修改目标。点虚线圈补记月任务，点日期格里的数字查看或修改。XX 表示未设目标。",section);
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
      const title = task[2].slice(0,task[2].length - meta.length).trim();
      const fields = date ? parseDatedTitle(title) : {name:title};
      const {name} = fields;
      if (key.length === 7 && items.get(key)?.some(t=>t.name===name)) {
        throw Error(key+" 月任务重名，请先在任务文件里区分同名任务。");
      }
      if (!items.has(key)) items.set(key, []);
      items.get(key).push({i,line,key,...fields,meta,done:task[1] !== " "});
    });
    return {lines, items, sections};
  }
  async function loadPlan(ticket) {
    try {
      const text = await app.vault.read(planFile());
      if (!active || ticket !== revision) return;
      planItems = readPlan(text).items;
      planError = "";
    } catch (err) {
      if (active && ticket === revision) { planItems = new Map(); planError = err.message; }
    }
  }
  function updatePlan(text, key, expected, edits) {
    const section = taskSection(key);
    const {lines, items, sections} = readPlan(text);
    const current = visiblePlan(items).get(key) ?? [];
    if (current.length !== expected.length || current.some((t,i) => t.line !== expected[i].line || t.name !== expected[i].name))
      throw Error("任务已在其他地方修改，请关闭后重新打开。");
    if (key.length === 7) {
      const names = edits.filter(e=>!e.remove && e.name.trim()).map(e=>e.name.trim());
      if (new Set(names).size !== names.length) throw Error("同月任务请使用不同名称，以便分别计数。");
    }
    const stamp = keyOf(localToday()), additions = [];
    for (const [index, entry] of edits.entries()) {
      const prior = current[index];
      // An unchanged goal stays in the log. A rename or manual check creates a plan line.
      const old = prior?.goalOnly ? null : prior;
      if (entry.remove) { if (old) lines[old.i] = null; continue; }
      const name = entry.name.trim();
      if (!prior && !name) continue;
      if (!name || /[\x00-\x1f]/.test(name)) throw Error("每条任务填一行，删除请点「移除」。");
      if (prior?.goalOnly && !entry.done && name === prior.name) continue;
      if (/(?:⏳|➕|✅|📅|🛫)\s*\d{4}-\d{2}-\d{2}/u.test(name))
        throw Error("日期由看板填写，只需输入任务内容。");
      const dated = key.length===10;
      if (dated && /<!--\s*pymd-day:/i.test(name)) throw Error("请通过「总数」和「当天」修改日任务数据。");
      const marker = dated ? datedMarker({...old,...entry}) : "";
      if (old && name === old.name && entry.done === old.done && (!dated || marker===datedMarker(old))) continue;
      let meta = old?.meta ?? (parseDay(key) ? " ⏳ " + key : "");
      if (key.length === 7 && !/[🛫📅]/u.test(meta)) meta = " 🛫 " + key + "-01" + meta;
      if (entry.done && !old?.done) meta += " ✅ " + stamp;
      if (!entry.done && old?.done) meta = meta.replace(/\s+✅\s*\d{4}-\d{2}-\d{2}/gu,"");
      const line = "- [" + (entry.done ? "x" : " ") + "] #task " + name + marker + meta;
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
      const check = taskCheckbox(row,task);
      const automatic = check.disabled;
      check.setAttribute("aria-label","标记第 " + (fields.length+1) + " 条任务完成");
      const input = el("input","",null,row);
      input.type = "text";
      input.placeholder = (date ? "添加当天任务" : "添加任务") + "，键入 [[ 链接笔记";
      input.setAttribute("aria-label","任务 " + (fields.length+1));
      input.value = task?.name ?? "";
      enableTaskLinks(app,planPath,input,"pymd-links-"+(++nextControlId));
      const field = {check, input, automatic, remove:false};
      fields.push(field);
      const sync = () => row.classList.toggle("is-complete",check.checked);
      sync();
      check.addEventListener("change",sync);
      const toggle = button(row, "移除", () => {
        field.remove = !field.remove;
        row.classList.toggle("is-removing",field.remove);
        input.disabled = field.remove;
        check.disabled = field.remove || automatic;
        toggle.textContent = field.remove ? "撤销" : "移除";
        const deleting = key.length===7 && tasks.some((_,i)=>fields[i].remove);
        status.textContent = deleting ? "保存将同时清除所移除任务在 " + key + " 的计数和目标。其他月份不受影响。" : defaultHint;
        save.textContent = deleting ? "保存并清除计数" : "保存";
        save.classList.toggle("mod-warning",deleting);
        save.classList.toggle("mod-cta",!deleting);
      });
      toggle.classList.add("wm-plan-remove");
      input.addEventListener("keydown", e => {
        if (e.isComposing || e.keyCode===229 || e.defaultPrevented || e.key !== "Enter") return;
        e.preventDefault();
        if (e.shiftKey) addRow().focus();
        else save.click();
      });
      return input;
    }
    tasks.forEach(addRow);
    const next = addRow();
    const status = el("div","wm-plan-hint", key.length===7 ? "达标后自动勾选。改名会保留本月的每日计数和自定目标，其他月份不受影响。"
      : date ? "点月表「总数」修改目标，点日卡「当天」填写次数。勾选补足目标，取消勾选清零。" : "勾选表示完成，保存后生效。",body);
    const defaultHint = status.textContent;
    status.setAttribute("role","status");
    const actions = el("div","wm-plan-actions",null,body);
    button(actions,"＋ 再加一条",()=>addRow().focus());
    const save = button(actions,"保存",async()=>{
      const edits = fields.map(f=>({name:f.input.value.trim(),done:!f.automatic && f.check.checked,remove:f.remove}));
      if (!tasks.length && !edits.some(t=>t.name && !t.remove)) {
        status.textContent="请先填写任务。";
        next.focus();
        return;
      }
      try {
        await saveTasks(key,tasks,edits,baseline);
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


  function reachedMonthlyGoals(start) {
    const reached = new Set();
    if (recordError || start > today) return reached;
    const dates = monthDates(start);
    for (const habit of subjectsFor(start)) {
      const goal = goalFor(start,habit);
      if (goal && monthlyTotal(dates,date=>reading(date,habit)) >= goal.amount)
        reached.add(habit.title);
    }
    return reached;
  }

  function planMark(parent, icon, label) {
    el("span","wm-plan-icon",icon ? icon+" " : "",parent).setAttribute("aria-hidden","true");
    el("span","wm-plan-prefix",label,parent);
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
    for (const task of summaries) {
      const prefix = task.key === month ? "月" : Number(task.key.slice(-2)) + "日";
      const edit = ()=>editPlan(task.key,planItems.get(task.key).indexOf(task));
      const finished = completed(task);
      const caption = task.key+" · "+(finished?"已完成 · ":"")+wikiLabel(task.name);
      const linked = wikiParts(task.name).some(p=>p.target);
      const entry = linked ? el("div","wm-linked-note",null,notes) : button(notes,"",edit,caption);
      entry.classList.add("wm-plan-note");
      if (finished) entry.classList.add("is-finished");
      const mark = linked ? button(entry,"",edit,"编辑 "+caption) : el("span","",null,entry);
      mark.classList.add("wm-plan-mark");
      planMark(mark,finished ? "✓" : "",prefix);
      if (linked) entry.addEventListener("click",e=>{if (!e.target.closest("button,a")) edit();});
      taskText(el("span","wm-plan-text",null,entry),task.name);
    }
    const add = button(notes,"",()=>editPlan(month), monthLabel(start)+" · 添加月任务");
    add.classList.add("wm-plan-add");
    add.setAttribute("aria-haspopup","dialog");
    planMark(add,"＋","月任务");
  }

  function alignCalendarRows(grid) {
    if (!win.CSS?.supports("grid-template-rows","subgrid")) return;
    const lists = [...grid.querySelectorAll(".wm-plan-notes")];
    const count = Math.max(2,...lists.map(list=>list.childElementCount));
    // Each month spans the header, weekdays, dates and shared task rows.
    // Unused tracks collapse independently in each visible group of months.
    grid.style.setProperty("--wm-month-rows",String(3+count));
    grid.classList.add("wm-ruled");
    for (const list of lists) {
      for (let index=list.childElementCount; index<count; index++) {
        const guide = el("span","wm-plan-guide");
        guide.setAttribute("aria-hidden","true");
        guide.style.gridRow = String(index+1);
        if (index===1) guide.classList.add("wm-plan-spare");
        list.prepend(guide);
      }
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
    el("p","wm-plan-help","点月份添加月任务，点日期添加日任务。月任务达标或手动勾选后显示删除线。",host);
    if (recordError) el("p","wm-message","月进度暂不可用，仅显示手动完成状态。"+recordError,host);
    const grid=el("div","wm-plan-grid",null,host);
    for (let m=0; m<12; m++) renderPlanMonth(grid,m);
    alignCalendarRows(grid);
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
  const watched = new Set([recordPath,planPath]);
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
      await Promise.all([
        loadRecords(ticket).catch(err=>{ if (ticket === revision) recordError = err.message; }),
        loadPlan(ticket)
      ]);
      if (!active || ticket !== revision) return;
      reachedByMonth.clear();
      if (!planError) {
        planItems = visiblePlan(planItems);
        if (view === "year") {
          const counts = calendarYears(planItems);
          planYear = calendarSelection(counts, today.getUTCFullYear(), yearCounts, planYear);
          yearCounts = counts;
        }
      }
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
  const unsubscribe = order.subscribe(reload);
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
    unsubscribe();
    win.clearInterval(clock);
    win.clearTimeout(messageTimer);
    win.removeEventListener("focus", refreshDate);
    observer.disconnect();
    events.forEach(ref=>app.vault.offref(ref));
    root.querySelectorAll("dialog[open]").forEach(d => d.close());
    root.replaceChildren();
  };
}
