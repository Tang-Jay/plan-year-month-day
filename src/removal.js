// A monthly count belongs to one exact (month, task name) pair.
function taskChanges({vault, planFile, recordFile, readPlan, updatePlan, parseLog, parseGoals}) {
  async function snapshot() {
    try {
      const file = recordFile();
      return {file, text:await vault.read(file)};
    } catch (error) { return {error}; }
  }

  function goalOnly(items, state) {
    if (state.error || !/^## 学习记录\s*$/m.test(state.text)) return [];
    const scheduled = new Set();
    for (const [key,tasks] of items) {
      if (key.length === 7) for (const t of tasks) scheduled.add(t.name);
    }
    const extra = [];
    const {entries} = parseGoals(parseLog(state.text).lines);
    for (const id of entries.keys()) {
      const name = id.slice(8);
      if (!scheduled.has(name)) extra.push({key:id.slice(0,7),name,goalOnly:true});
    }
    return extra;
  }

  function clearMonth(text, month, names) {
    const log = parseLog(text);
    if (log.issues.length) throw Error("计数表存在异常，请先修正。"+log.issues[0]);
    const {entries} = parseGoals(log.lines);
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

  async function save(key, tasks, edits, baseline, standalone) {
    const plan = planFile();
    const names = new Set();
    if (/^\d{4}-\d{2}$/.test(key)) {
      if (standalone) names.add(standalone.name);
      edits.forEach((e,i)=>{ if (e.remove && tasks[i]) names.add(tasks[i].name); });
    }
    if (!names.size) return vault.process(plan, text=>updatePlan(text,key,tasks,edits));
    if (edits.some(e=>!e.remove && names.has(e.name.trim()))) {
      throw Error("删除和保留的任务重名，请分开保存。");
    }
    const state = await baseline;
    if (state.error) throw state.error;
    if (state.file !== recordFile() || state.file === plan) throw Error("记录文件已变动，请重新打开。");
    const after = clearMonth(state.text, key, names);
    const stale = "计数或目标已变动，请关闭后重新选择。";
    if (await vault.read(state.file) !== state.text) throw Error(stale);
    let original, changed;
    if (standalone) {
      const {items} = readPlan(await vault.read(plan));
      if (!goalOnly(items,state).some(t=>t.key===key && t.name===standalone.name))
        throw Error("月任务已变动，请关闭后重新选择。");
    } else {
      await vault.process(plan, text=>{
        original = text;
        changed = updatePlan(text,key,tasks,edits);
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
      if (!standalone && changed !== original) {
        try {
          await vault.process(plan, text=>{
            if (text !== changed) throw Error("计划已变动");
            return original;
          });
        } catch {
          throw Error("计数清除失败，计划文件也有变动，未能自动还原。请核对两份笔记。");
        }
      }
      throw error;
    }
  }
  return {snapshot, goalOnly, clearMonth, save};
}
