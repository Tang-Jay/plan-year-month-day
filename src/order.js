// Only display preferences belong here. Sorting never rewrites either Markdown table.
function createMonthOrder(saved, write) {
  let data = saved ?? {}, pending = Promise.resolve();
  const listeners = new Set();
  const id = (config,month)=>JSON.stringify([config.tasks,config.records,month]);
  function enqueue(action) {
    const job = pending.then(action);
    pending = job.catch(()=>{});
    return job;
  }
  function saveSettings({tasks,records,presets}) {
    return enqueue(async()=>{
      const next = {...data,tasks,records,presets};
      await write(next);
      data = next;
    });
  }
  function apply(config,items) {
    if (!data.monthOrder) return items;
    const result = new Map(items);
    for (const [month,tasks] of items) {
      if (month.length !== 7) continue;
      const names = data.monthOrder[id(config,month)];
      if (!Array.isArray(names)) continue;
      const rank = new Map(names.map((name,i)=>[name,i]));
      const position = task=>rank.get(task.name) ?? names.length;
      // New tasks follow the saved ones, retaining their order in the source.
      result.set(month,tasks.map((task,i)=>({...task,colorIndex:i}))
        .sort((a,b)=>position(a)-position(b)));
    }
    return result;
  }
  function set(config,month,names,existingOnly=false) {
    return enqueue(async()=>{
      const key = id(config,month), previous = data.monthOrder?.[key];
      if (existingOnly && !previous) return;
      if (previous?.length===names.length && names.every((n,i)=>n===previous[i])) return;
      const monthOrder = {...data.monthOrder};
      if (names.length) monthOrder[key] = names;
      else delete monthOrder[key];
      const next = {...data,monthOrder};
      await write(next);
      data = next;
      await Promise.all([...listeners].map(refresh=>refresh()));
    });
  }
  function subscribe(refresh) {
    listeners.add(refresh);
    return ()=>listeners.delete(refresh);
  }
  return {apply,set,saveSettings,subscribe};
}

function moveSubject(tasks,from,to) {
  if (from === to || !tasks[from] || !tasks[to]) return null;
  const names = tasks.map(t=>t.name);
  names.splice(to,0,...names.splice(from,1));
  return names;
}

function bindSubjectOrder(body, subjects, move) {
  const rows = [...body.rows], doc = body.ownerDocument;
  let drag, busy = false;
  async function commit(from,to) {
    if (busy || !body.isConnected || !rows[to] || from===to) return;
    busy = true;
    try { await move(from,to); }
    catch (error) { new Notice("排序未保存。" + error.message); }
    finally { busy = false; }
  }
  function finish() {
    if (!drag) return;
    const {from,to,handle,id} = drag;
    drag = null;
    rows[from].classList.remove("wm-moving");
    rows[to].classList.remove("wm-drop-before","wm-drop-after");
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
  }
  rows.forEach((row,from)=>{
    const label = row.cells[0], handle = doc.createElement("button");
    label.classList.add("wm-sortable");
    handle.className = "wm-order-handle";
    handle.type = "button";
    handle.title = "上下拖动排序，或点击选择上移、下移";
    handle.setAttribute("aria-label","调整「"+subjects[from].label+"」的顺序，按上下方向键移动");
    handle.setAttribute("aria-haspopup","menu");
    handle.setAttribute("aria-keyshortcuts","ArrowUp ArrowDown");
    label.prepend(handle);
    let dragged = false;
    label.addEventListener("pointerdown",e=>{
      if (busy || drag || !e.isPrimary || e.button!==0) return;
      if (e.target!==handle && (e.pointerType!=="mouse" || e.target.closest("button,a"))) return;
      dragged = false;
      handle.focus({preventScroll:true});
      handle.setPointerCapture(e.pointerId);
      drag = {handle,from,to:from,id:e.pointerId,y:e.clientY};
    });
    handle.addEventListener("pointermove",e=>{
      if (!drag || drag.id!==e.pointerId || (!dragged && Math.abs(e.clientY-drag.y)<4)) return;
      dragged = true;
      row.classList.add("wm-moving");
      const hit = rows.findIndex(r=>e.clientY<r.getBoundingClientRect().bottom);
      const to = hit<0 ? rows.length-1 : hit;
      if (to===drag.to) return;
      rows[drag.to].classList.remove("wm-drop-before","wm-drop-after");
      drag.to = to;
      if (to!==from) rows[to].classList.add(to<from ? "wm-drop-before" : "wm-drop-after");
    });
    handle.addEventListener("pointerup",e=>{
      if (!drag || drag.id!==e.pointerId) return;
      const {to} = drag;
      finish();
      if (dragged) void commit(from,to);
    });
    for (const type of ["lostpointercapture","pointercancel"]) handle.addEventListener(type,e=>{
      if (drag?.id===e.pointerId) finish();
    });
    handle.addEventListener("keydown",e=>{
      if (e.key==="Escape" && drag) { dragged=true; finish(); return; }
      if (drag || !["ArrowUp","ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      void commit(from,from+(e.key==="ArrowUp" ? -1 : 1));
    });
    handle.addEventListener("click",e=>{
      if (busy || (dragged && e.detail)) return;
      const menu = new Menu();
      for (const step of [-1,1]) {
        menu.addItem(item=>item.setTitle(step<0 ? "上移" : "下移")
          .setIcon(step<0 ? "arrow-up" : "arrow-down").setDisabled(!rows[from+step])
          .onClick(()=>commit(from,from+step)));
      }
      const rect = handle.getBoundingClientRect();
      menu.showAtPosition({x:rect.left,y:rect.bottom},doc);
    });
  });
}
