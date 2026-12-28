const BOARD_ICON = "chart-pie";

class PlanView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.board = plugin;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return BOARD_NAME; }
  getIcon() { return BOARD_ICON; }
  async onOpen() {
    this.contentEl.classList.add("pymd-view");
    this.disposeBoard = this.board.attach(this.contentEl,"all");
  }
  async onClose() { this.disposeBoard?.(); }
}

class EmbeddedBoard extends MarkdownRenderChild {
  constructor(el, board, selection) {
    super(el);
    this.board = board;
    this.selection = selection;
  }
  onload() { this.register(this.board.attach(this.containerEl,this.selection)); }
}

module.exports = class PlanYearMonthDay extends Plugin {
  async onload() {
    this.instances = new Set();
    const saved = await this.loadData();
    this.order = createMonthOrder(saved, data=>this.saveData(data));
    try { this.config = parseSettings({...DEFAULTS,...saved}); }
    catch (error) {
      this.config = parseSettings(DEFAULTS);
      new Notice(BOARD_NAME + "设置无效，已临时使用默认配置。" + error.message);
    }
    this.addSettingTab(new BoardSettings(this.app,this));
    this.registerView(VIEW_TYPE,leaf=>new PlanView(leaf,this));
    const open = () => this.openBoard().catch(error=>new Notice(error.message));
    const openLabel = "打开" + BOARD_NAME;
    this.addRibbonIcon(BOARD_ICON,openLabel,open);
    this.addCommand({id:"open-board",name:openLabel,icon:BOARD_ICON,callback:open});
    this.addCommand({id:"insert-board",name:"插入" + BOARD_NAME,editorCallback:editor=>{
      editor.replaceRange("\n```plan-ymd\nall\n```\n",editor.getCursor());
    }});
    this.registerMarkdownCodeBlockProcessor("plan-ymd",(source,el,context)=>{
      const selection = source.trim() || "all";
      if (selection !== "all" && !PANELS.includes(selection)) {
        el.createEl("p",{text:"此代码块仅接受 all、day、month 或 year。"});
        return;
      }
      context.addChild(new EmbeddedBoard(el,this,selection));
    });
  }
  async openBoard() {
    const {workspace} = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({type:VIEW_TYPE,active:true});
    }
    await workspace.revealLeaf(leaf);
  }
  refreshBoards() {
    for (const instance of this.instances) instance.render();
  }
  attach(parent, selection) {
    const host = parent.createDiv({cls:"pymd-host"});
    const panes = selection==="all" ? PANELS : [selection];
    const cleanups = [];
    const clear = () => {
      for (const dispose of cleanups.splice(0)) dispose();
      host.replaceChildren();
    };
    const render = () => {
      clear();
      try {
        const config = this.config;
        const missing = missingNotes(this.app.vault, config);
        if (missing.length) {
          const prompt = host.createDiv({cls:"pymd-start"});
          prompt.createEl("h3",{text:"开始使用" + BOARD_NAME});
          prompt.createEl("p",{text:"将创建以下笔记，已有文件会保留。也可以先在插件设置里选择已有的任务和计数文件。\n\n"+missing.join("\n")});
          const setup = prompt.createEl("button",{text:"创建缺少的笔记",cls:"mod-cta"});
          setup.addEventListener("click",async()=>{
            setup.disabled = true;
            try {
              await createNotes(this.app.vault, config);
              this.refreshBoards();
            } catch (error) { new Notice(error.message); }
            finally { setup.disabled = false; }
          });
          return;
        }
        for (const kind of panes) cleanups.push(mountPanel(this.app,host.createDiv(),config,kind,this.order));
      } catch (error) { host.createEl("p",{text:error.message}); }
    };
    const instance = {render, dispose:()=>{
      if (!this.instances.delete(instance)) return;
      clear();
      host.remove();
    }};
    this.instances.add(instance);
    render();
    return instance.dispose;
  }
  onunload() {
    for (const instance of this.instances ?? []) instance.dispose();
  }
};
