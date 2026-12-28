// Work with plain text and explicit links only. A task is never interpreted as HTML.
function wikiParts(text) {
  const parts = [];
  let start = 0;
  for (const m of text.matchAll(/\[\[([^\[\]|\r\n]+)(?:\|([^\[\]\r\n]*))?\]\]/g)) {
    const target = m[1].trim();
    if (!target) continue;
    if (m.index > start) parts.push({text:text.slice(start,m.index)});
    parts.push({target, text:m[2]?.trim() || target.split("/").pop() || target});
    start = m.index + m[0].length;
  }
  if (start < text.length) parts.push({text:text.slice(start)});
  return parts;
}

function wikiLabel(text) {
  return wikiParts(text).map(p=>p.text).join("");
}

function linkPrefixes(name) {
  const prefixes=[];
  while (name.endsWith("]]")) {
    const start=name.lastIndexOf("[[");
    if (start<=0 || !/^\[\[[^\[\]\r\n]+\]\]$/.test(name.slice(start))) break;
    name=name.slice(0,start).trimEnd();
    if (name) prefixes.push(name);
  }
  return prefixes;
}

// Replace just the link at the caret, keeping an existing heading, alias and following text.
function wikiAt(value, caret) {
  const start = value.lastIndexOf("[[", caret-2);
  if (start < 0 || caret < start+2) return null;
  const query = value.slice(start+2,caret);
  if (/[\[\]|\r\n]/.test(query)) return null;
  const end = value.indexOf("]]",caret);
  const rest = end < 0 ? "" : value.slice(caret,end);
  const closed = end >= 0 && !/[\[\]\r\n]/.test(rest);
  const suffix = closed ? rest.match(query.includes("#") ? /\|.*$/ : /[#|].*$/)?.[0] ?? "" : "";
  return {start,query,suffix,end:closed ? end+2 : caret + (value[caret]==="]" ? 1 : 0)};
}

const wikiFold = text=>text.normalize("NFKC").toLowerCase();
const linkable = text=>typeof text==="string" && text.trim() && !/[\[\]|\r\n]/.test(text);
// A link picker belongs to a single task input. Resolve only relevant paths and
// inspect one folder's direct children when the user supplies a folder prefix.
function linkCandidates(app,source,folder) {
  const rows = new Map();
  function add(file,recent=Infinity) {
    if (!file?.extension || rows.has(file.path) || !linkable(file.path) || file.path.includes("#")) return;
    const note = file.extension==="md";
    const title = note ? file.basename : file.name;
    const fm = note ? app.metadataCache.getFileCache(file)?.frontmatter : null;
    const aliases = fm?.aliases ?? fm?.alias ?? [];
    const names = [title,...[aliases].flat().filter(linkable)];
    rows.set(file.path,{file,title,note,names,keys:names.map(wikiFold),path:wikiFold(folder ? file.name : file.path),recent});
  }
  if (folder) {
    if (folder.split("/").every(part=>part && part!=="." && part!=="..")) {
      const dir = app.vault.getFolderByPath(folder);
      if (dir && !dir.isRoot()) for (const file of dir.children) add(file);
    }
  } else {
    app.workspace.getLastOpenFiles().forEach((path,i)=>add(app.vault.getFileByPath(path),i));
    const links = app.metadataCache.getCache(source)?.links ?? [];
    for (const target of new Set(links.map(ref=>ref.link.split("#")[0]).filter(Boolean)))
      add(app.metadataCache.getFirstLinkpathDest(target,source));
  }
  return {folder,rows,add};
}

function linkSuggestions(app,source,query,state={}) {
  const hash = query.indexOf("#");
  if (hash>=0) {
    const path = query.slice(0,hash).trim();
    const file = app.metadataCache.getFirstLinkpathDest(path || source,source);
    if (!file) return [];
    const needle = wikiFold(query.slice(hash+1).trim());
    const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
    return headings.filter(h=>linkable(h.heading) && wikiFold(h.heading).includes(needle)).slice(0,10)
      .map(h=>({title:h.heading,detail:file.path,link:path+"#"+h.heading}));
  }
  const path = query.trim(), slash = path.lastIndexOf("/");
  const folder = slash>0 ? path.slice(0,slash) : "";
  if (state.candidates?.folder!==folder) state.candidates=linkCandidates(app,source,folder);
  const cache=state.candidates;
  // A complete name or path can resolve anywhere without listing unrelated files.
  const exact = path && !path.endsWith("/") ? app.metadataCache.getFirstLinkpathDest(path,source) : null;
  const needle = wikiFold(folder ? path.slice(slash+1) : path);
  const matches = [];
  if (exact) cache.add(exact);
  for (const row of cache.rows.values()) {
    let rank = !needle ? 0 : row.path.includes(needle) ? 6 : 7, alias;
    if (needle) row.keys.forEach((key,i)=>{
      const score = (key===needle ? 0 : key.startsWith(needle) ? 2 : key.includes(needle) ? 4 : 8) + (i ? 1 : 0);
      if (score < rank) { rank=score; alias=i ? row.names[i] : undefined; }
    });
    if (row.file===exact && rank>0) rank=0;
    if (rank<7) matches.push({row,rank,alias});
  }
  matches.sort((a,b)=>a.rank-b.rank || a.row.recent-b.row.recent ||
    Number(b.row.note)-Number(a.row.note) || b.row.file.stat.mtime-a.row.file.stat.mtime);
  return matches.slice(0,10).map(({row,alias})=>{
    const {file,title,note} = row;
    let link = app.metadataCache.fileToLinktext(file,source,note);
    if (!link || app.metadataCache.getFirstLinkpathDest(link,source)?.path!==file.path)
      link = note ? file.path.slice(0,-3) : file.path;
    return {title:alias || title,detail:file.path,link,alias};
  });
}

function enableTaskLinks(app,source,input,id) {
  const doc=input.ownerDocument;
  const owner=input.closest(".wm-plan-line, label");
  const list=doc.createElement("div");
  list.className="wm-wiki-list";
  list.id=id;
  list.setAttribute("role","listbox");
  list.setAttribute("aria-label","选择链接目标");
  list.hidden=true;
  owner.after(list);
  input.setAttribute("role","combobox");
  input.setAttribute("aria-autocomplete","list");
  input.setAttribute("aria-controls",id);
  input.setAttribute("aria-expanded","false");
  input.autocomplete="off";
  const state={};
  let token, choices=[], index=-1;
  function close() {
    list.hidden=true;
    list.replaceChildren();
    input.setAttribute("aria-expanded","false");
    input.removeAttribute("aria-activedescendant");
    index=-1;
    choices=[];
    token=null;
  }
  function select(i) {
    if (!choices.length) return;
    list.children[index]?.setAttribute("aria-selected","false");
    index=(i+choices.length)%choices.length;
    const item=list.children[index];
    item.setAttribute("aria-selected","true");
    input.setAttribute("aria-activedescendant",item.id);
    if (item.offsetTop < list.scrollTop) list.scrollTop=item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop+list.clientHeight)
      list.scrollTop=item.offsetTop+item.offsetHeight-list.clientHeight;
  }
  function insert(i) {
    const choice=choices[i];
    if (!choice || !token) return;
    const suffix=token.suffix || (choice.alias ? "|"+choice.alias : "");
    input.setRangeText("[["+choice.link+suffix+"]]",token.start,token.end,"end");
    close();
    input.focus({preventScroll:true});
    input.dispatchEvent(new doc.defaultView.Event("input",{bubbles:true}));
  }
  function update(event) {
    if (event.isComposing) return;
    const next=input.selectionStart===input.selectionEnd && wikiAt(input.value,input.selectionStart);
    close();
    if (!next) return;
    token=next;
    choices=linkSuggestions(app,source,token.query,state);
    list.hidden=false;
    input.setAttribute("aria-expanded","true");
    if (!choices.length) {
      list.createDiv({cls:"wm-wiki-none",text:"试试完整笔记名或文件夹路径加 /，也可手动输入 ]] 完成链接。"});
      return;
    }
    choices.forEach(({title,detail},i)=>{
      const item=list.createDiv({cls:"wm-wiki-option"});
      item.id=id+"-"+i;
      item.setAttribute("role","option");
      item.createSpan({text:title});
      item.createEl("small",{text:detail});
      item.addEventListener("mousedown",e=>e.preventDefault());
      item.addEventListener("click",e=>{e.preventDefault();insert(i);});
    });
    list.scrollTop=0;
    select(0);
  }
  input.addEventListener("input",update);
  input.addEventListener("compositionend",update);
  input.addEventListener("click",update);
  input.addEventListener("keyup",e=>{
    if (["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) update(e);
  });
  input.addEventListener("blur",()=>{close();state.candidates=null;});
  input.addEventListener("keydown",e=>{
    if (list.hidden || e.isComposing || e.keyCode===229) return;
    if (!["ArrowDown","ArrowUp","Enter","Tab","Escape"].includes(e.key)) return;
    if (e.key==="Tab" && (e.shiftKey || !choices.length)) {close();return;}
    e.preventDefault();
    e.stopPropagation();
    if (e.key==="Escape") close();
    else if (e.key==="ArrowDown" || e.key==="ArrowUp") select(index+(e.key==="ArrowDown"?1:-1));
    else insert(index);
  });
}

// Give a previously counted task its existing key after appending note links.
// Never merge two different tasks or borrow another month's goal or count.
function linkedCountKeys(tasks,month,records,goals) {
  const keys=new Map(tasks.map(t=>[t.name,t.name]));
  if (!tasks.some(t=>t.name.includes("[["))) return keys;
  const used=new Set();
  for (const id of goals.keys()) if (id.startsWith(month+"|")) used.add(id.slice(8));
  for (const [date,rows] of records) {
    if (!date.startsWith(month+"-")) continue;
    for (const row of rows) for (const [name,field] of row.fields) if (field.raw!=="") used.add(name);
  }
  const candidates=new Map();
  for (const {name} of tasks) {
    if (used.has(name)) continue;
    const base=linkPrefixes(name).find(n=>used.has(n));
    if (base && !keys.has(base)) candidates.set(base,candidates.has(base) ? null : name);
  }
  for (const [base,name] of candidates) if (name) keys.set(name,base);
  return keys;
}
