"use strict";

const { Plugin, ItemView, MarkdownRenderChild, PluginSettingTab, Setting, Notice, TFile, TFolder, normalizePath } = require("obsidian");
const VIEW_TYPE = "plan-year-month-day-view";
const BOARD_NAME = "任务看板";
const PANELS = ["day", "month", "year"];
const DEFAULTS = {
  tasks: "Plan-Year-Month-Day/计划任务.md",
  records: "Plan-Year-Month-Day/计数记录.md",
  presets: "数学三=23\n英语二=48"
};
const EMPTY_TASKS = "# 计划任务\n\n在看板中添加月任务或固定日期任务。勾选后保存可标记完成。\n";
const EMPTY_LOG = "# 计数记录\n\n空白表示未填，0 表示当天没有新增。每个日期只写一行。\n\n" +
  "## 月度目标\n\n| 月份 | 科目 | 目标总数 | 单位 |\n| --- | --- | ---: | --- |\n\n" +
  "## 每日记录\n\n| 日期 |\n| --- |\n";

function normalizeLabel(value) {
  return value.normalize("NFKC").replace(/\s+/gu, "").replace(/数学3$/u, "数学三").replace(/英语2$/u, "英语二");
}
function markdownPath(value) {
  const path = value.trim();
  if (!path.endsWith(".md") || /[\\:*?"<>|#^\[\]\u0000-\u001f]/u.test(path) ||
      path.split("/").some(part=>!part || part.startsWith(".") || part !== part.trim()) ||
      normalizePath(path) !== path) {
    throw Error("文件路径须为库内相对路径，以 .md 结尾，不能包含隐藏目录。");
  }
  return path;
}
function parseSettings(input) {
  const tasks = markdownPath(input.tasks), records = markdownPath(input.records);
  const [a,b] = [tasks,records].map(s=>s.normalize("NFC").toLowerCase());
  if (a === b || a.startsWith(b + "/") || b.startsWith(a + "/")) throw Error("任务与计数需要两个独立文件。");
  const rules = [];
  for (const line of input.presets.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.trim().match(/^([^=]+)=\s*([1-9][0-9]*)$/u);
    if (!match || !Number.isSafeInteger(Number(match[2]))) throw Error("每行填写任务名后缀和正整数，例如 阅读=20。");
    const key = normalizeLabel(match[1]);
    if (!key || rules.some(r=>r.key === key)) throw Error("任务名后缀不能为空或重复。");
    rules.push({key, amount:Number(match[2]), color:rules.length});
  }
  rules.sort((x,y)=>y.key.length-x.key.length);
  return {tasks, records, presets:input.presets.trim(), rules};
}
function missingNotes(vault, config) {
  return [config.tasks,config.records].filter(path=>{
    const file = vault.getAbstractFileByPath(path);
    if (file && (!(file instanceof TFile) || file.path !== path)) throw Error("请检查文件名和大小写 " + path);
    return !file;
  });
}
// This runs only from an explicit setup button. Existing notes are never replaced.
async function createNotes(vault, config) {
  const missing = missingNotes(vault, config);
  for (const path of missing) {
    const parts = path.split("/");
    for (let i=1; i<parts.length; i++) {
      const dir = parts.slice(0,i).join("/");
      const found = vault.getAbstractFileByPath(dir);
      if (!found) await vault.createFolder(dir);
      else if (!(found instanceof TFolder)) throw Error("目录与笔记同名 " + dir);
    }
    if (!vault.getAbstractFileByPath(path)) await vault.create(path,path===config.tasks ? EMPTY_TASKS : EMPTY_LOG);
  }
}

class BoardSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app,plugin);
    this.board = plugin;
  }
  display() {
    const {containerEl:container, board} = this;
    container.replaceChildren();
    container.classList.add("pymd-setting");
    const {tasks,records,presets} = board.config;
    const draft = {tasks,records,presets};
    const pathInput = (name,key,desc) => new Setting(container).setName(name).setDesc(desc)
      .addText(t=>t.setValue(draft[key]).onChange(v=>{draft[key]=v;}));
    pathInput("任务文件","tasks","填写库内路径。仅选择专门保存本看板任务的笔记。");
    pathInput("计数文件","records","包含月度目标和每日记录表。更换路径不会迁移已有数据。");
    new Setting(container).setName("默认总数").setDesc("每行填写 名称后缀=总数，例如 阅读=20。优先匹配较长后缀。单月手动目标优先。清空可关闭预设。")
      .addTextArea(t=>t.setValue(draft.presets).onChange(v=>{draft.presets=v;}));
    new Setting(container).setName("应用更改").setDesc("保存后会刷新所有看板。请先保存正在编辑的任务。")
      .addButton(b=>b.setButtonText("保存设置").setCta().onClick(async()=>{
        try {
          const next = parseSettings(draft);
          missingNotes(this.app.vault,next);
          await board.saveData({tasks:next.tasks,records:next.records,presets:next.presets});
          board.config = next;
          board.refreshBoards();
          new Notice(BOARD_NAME + "设置已保存");
        } catch(error) { new Notice(error.message); }
      }));
  }
}
