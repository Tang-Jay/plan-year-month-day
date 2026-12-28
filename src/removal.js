const encodeCell = value => value.replaceAll("&","&amp;").replaceAll("|","&#124;");
const cells = line => line.trim().replace(/^\||\|$/g, "").split("|").map(v => v.trim());

// A monthly count belongs to one exact (month, task name) pair.
function taskChanges({vault, planFile, recordFile, updatePlan, parseLog, parseGoals}) {
  async function snapshot() {
    try {
      const file = recordFile();
      return {file, text:await vault.read(file)};
    } catch (error) { return {error}; }
  }

  function clearMonth(text, month, names, tasks=[], edits=[]) {
    const log = parseLog(text);
    if (log.issues.length) throw Error("计数表存在异常，请先修正。"+log.issues[0]);
    const {entries} = parseGoals(log.lines);
    if (tasks.some(t=>t.goalOnly && names.has(t.name) && (!log.legacy || !entries.has(month+"|"+t.name))))
      throw Error("月度目标已变动，请关闭后重新选择。");
    if (tasks.some(t=>t.name.includes("[["))) {
      const keys=linkedCountKeys(tasks,month,log.map,entries);
      names=new Set([...names].map(n=>keys.get(n) ?? n));
      if (edits.some(e=>!e.remove && names.has(e.name.trim())))
        throw Error("删除和保留的任务共用计数，请分开保存。");
    }
    const cols = log.names.flatMap((name,i)=>names.has(name) ? [i] : []);
    for (const [date,rows] of log.map) {
      if (date.slice(0,7)!==month || !cols.length) continue;
      const row = rows[0], parts = row.line.split("|");
      const first = /^\s*\|/.test(row.line) ? 2 : 1;
      for (const col of cols) parts[first+col] = parts[first+col].replace(/\d+/, "");
      log.lines[row.i] = parts.join("|");
    }
    for (const name of names) {
      const goal = entries.get(month+"|"+name);
      if (goal) log.lines[goal.i] = null;
    }
    return log.lines.filter(line=>line!==null).join(text.includes("\r\n") ? "\r\n" : "\n");
  }

  function renameMonth(text, month, tasks, edits) {
    const log = parseLog(text);
    if (log.issues.length) throw Error("计数表存在异常，请先修正。"+log.issues[0]);
    const {lines, names, start, end, map} = log;
    const {entries} = parseGoals(lines);
    const before = linkedCountKeys(tasks,month,map,entries);
    const titles = edits.map(e=>e.remove ? "" : e.name.trim());
    const kept = titles.filter(Boolean).map(name=>({name}));
    const after = linkedCountKeys(kept,month,map,entries);
    const local = new Set(), shared = new Set();
    for (const [date,[row]] of map) {
      const used = date.startsWith(month+"-") ? local : shared;
      for (const [name,field] of row.fields) if (field.raw !== "") used.add(name);
    }
    const hasData = name=>local.has(name) || entries.has(month+"|"+name);
    const moves = new Map();
    tasks.forEach((task,i)=>{
      const title = titles[i];
      if (!title || title === task.name) return;
      const from = before.get(task.name);
      if (task.goalOnly && (!log.legacy || !entries.has(month+"|"+from)))
        throw Error("月度目标已变动，请关闭后重新选择。");
      let to = after.get(title);
      if (from === to) return;
      // Keep a readable column label when a unique new title ends with a wiki link.
      const base = linkPrefixes(title).at(-1);
      if (base && to === title && !hasData(title) && !hasData(base) &&
          !kept.some(t=>t.name!==title && (t.name===base || linkPrefixes(t.name).includes(base)))) to = base;
      moves.set(from,to);
    });
    if (!moves.size) return text;
    const sources = new Map();
    for (const [from,to] of moves) {
      if (sources.has(to) || (hasData(to) && !moves.has(to)))
        throw Error("「"+to+"」本月已有同名任务、计数或目标，请换一个名称。");
      sources.set(to,from);
      const goal = entries.get(month+"|"+from);
      if (goal) lines[goal.i] = "| "+[month,encodeCell(to),goal.amount,"次"].join(" | ")+" |";
    }

    // Reuse a column if only this month used it. Split shared columns by date,
    // looking up every value in the original row so swaps preserve zeros and blanks.
    const columns = names.map(name=>moves.has(name) && !shared.has(name) && !names.includes(moves.get(name))
      ? moves.get(name) : name);
    for (const [from,to] of moves) if (local.has(from) && !columns.includes(to)) columns.push(to);
    const added = columns.length - names.length;
    if (added || columns.some((name,i)=>name !== names[i]))
      lines[start-2] = "| 日期 | "+columns.map(name=>encodeCell(name)+"（次）").join(" | ")+" |";
    if (added) lines[start-1] = "| "+[...cells(lines[start-1]),...Array(added).fill("---:")].join(" | ")+" |";
    for (let i=start; i<end; i++) {
      const row = cells(lines[i]), date = row[0];
      const here = date.startsWith(month+"-");
      if (!added && !here) continue;
      const fields = map.get(date)?.[0].fields;
      const values = columns.map(name=>{
        const source = here ? sources.get(name) ?? (moves.has(name) ? null : name) : name;
        return fields?.get(source)?.raw ?? "";
      });
      if (added || values.some((v,j)=>v!==row[j+1])) lines[i] = "| "+[date,...values].join(" | ")+" |";
    }
    return lines.join(text.includes("\r\n") ? "\r\n" : "\n");
  }

  const stale = "计数或目标已变动，请关闭后重新选择。";
  // Validate both changes before writing, then use the same guarded rollback
  // for mixed count forms and monthly renames/removals.
  async function saveCounts(key, tasks, edits, updateCounts) {
    if (!edits) {
      if (updateCounts) await vault.process(recordFile(),updateCounts);
      return;
    }
    if (!updateCounts) return save(key,tasks,edits);
    const plan = planFile(), file = recordFile();
    if (file === plan) throw Error("任务与计数记录须使用不同文件。");
    const text = await vault.read(file);
    const after = updateCounts(text);
    return writeBoth(plan,source=>updatePlan(source,key,tasks,edits),{file,text},after);
  }

  async function save(key, tasks, edits, baseline) {
    const plan = planFile();
    const names = new Set();
    const monthly = /^\d{4}-\d{2}$/.test(key);
    const renaming = monthly && edits.some((e,i)=>tasks[i] && !e.remove && e.name.trim()!==tasks[i].name);
    if (monthly) {
      edits.forEach((e,i)=>{ if (e.remove && tasks[i]) names.add(tasks[i].name); });
    }
    if (!names.size && !renaming) return vault.process(plan, text=>updatePlan(text,key,tasks,edits));
    if (edits.some(e=>!e.remove && names.has(e.name.trim()))) {
      throw Error("删除和保留的任务重名，请分开保存。");
    }
    const state = await (baseline ?? snapshot());
    if (state.error) throw state.error;
    if (state.file !== recordFile() || state.file === plan) throw Error("记录文件已变动，请重新打开。");
    let after = names.size ? clearMonth(state.text,key,names,tasks,edits) : state.text;
    if (renaming) after = renameMonth(after,key,tasks,edits);
    if (await vault.read(state.file) !== state.text) throw Error(stale);
    const onlyGoals = edits.every((edit,i)=>{
      const task = tasks[i];
      if (!task) return edit.remove || !edit.name.trim();
      return edit.remove ? task.goalOnly : edit.name.trim() === task.name && edit.done === task.done;
    });
    return writeBoth(plan,text=>updatePlan(text,key,tasks,edits),state,after,onlyGoals);
  }

  async function writeBoth(plan, changePlan, state, after, onlyGoals=false) {
    let original, changed;
    if (onlyGoals) {
      // Validate the schedule without rewriting the plan for a log-only deletion.
      original = await vault.read(plan);
      changed = changePlan(original);
      if (changed !== original) throw Error("月任务已变动，请关闭后重新选择。");
    } else {
      await vault.process(plan, text=>{
        original = text;
        changed = changePlan(text);
        return changed;
      });
    }
    if (after === state.text) return;
    try {
      await vault.process(state.file, text=>{
        if (text !== state.text) throw Error(stale);
        return after;
      });
    } catch (error) {
      // Never overwrite a concurrent edit when compensating for a failed second write.
      if (changed !== original) {
        try {
          await vault.process(plan, text=>{
            if (text !== changed) throw Error("计划已变动");
            return original;
          });
        } catch {
          throw Error("计数记录保存失败，计划文件也有变动，未能自动还原。请核对两份笔记。");
        }
      }
      throw error;
    }
  }
  return {snapshot, clearMonth, save, saveCounts};
}
