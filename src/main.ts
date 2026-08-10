import { App, FuzzySuggestModal, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile } from "obsidian";
import { cloneCategoryTree, DEFAULT_CATEGORY_TREE } from "./categories";
import {
  CategoryVaultOps,
  moveMajor,
  moveMinor,
  notifyRenameError,
  renameMajorInTree,
  renameMinorInTree,
  renumberMajors,
  renumberMinors
} from "./category-ops";
import { PLUGIN_NAME } from "./constants";
import { bookFileRelativePath } from "./markdown";
import { DEFAULT_SETTINGS, StructuredPluginSettings } from "./settings";
import { StructuredSyncService } from "./sync";
import { isApiKeyProbablyValid } from "./utils";
import { parseNoteMeta, upsertYamlField } from "./writer";

export default class WeChatReadingStructuredPlugin extends Plugin {
  settings!: StructuredPluginSettings;
  syncService!: StructuredSyncService;
  private isResyncing = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.syncService = new StructuredSyncService(this.app.vault, this.app.fileManager, () => this.settings);

    this.addSettingTab(new StructuredSettingTab(this.app, this));

    this.addCommand({
      id: "sync-all-structured-notes",
      name: "结构化同步：同步全部笔记",
      callback: () => void this.syncService.syncAll()
    });

    this.addCommand({
      id: "sync-current-structured-book",
      name: "结构化同步：同步当前笔记对应书籍",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.syncCurrentBook(file);
        return true;
      }
    });

    this.addCommand({
      id: "resync-all-structured-notes",
      name: "结构化同步：清空后重新同步",
      callback: () => this.runResyncAll()
    });

    this.addCommand({
      id: "change-current-book-category",
      name: "结构化同步：修改当前笔记分类",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.changeCurrentCategory(file);
        return true;
      }
    });

    this.addCommand({
      id: "confirm-current-book-category",
      name: "结构化同步：确认当前笔记分类",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.confirmCurrentCategory(file);
        return true;
      }
    });

    this.addCommand({
      id: "lock-current-structured-note",
      name: "结构化同步：锁定当前笔记（同步不再改动）",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.setNoteLocked(file, true);
        return true;
      }
    });

    this.addCommand({
      id: "unlock-current-structured-note",
      name: "结构化同步：解锁当前笔记",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.setNoteLocked(file, false);
        return true;
      }
    });

    this.addCommand({
      id: "apply-category-tree-to-folders",
      name: "结构化同步：更新文件夹结构（按分类树）",
      callback: () => {
        const ops = new CategoryVaultOps(this.app);
        void (async () => {
          try {
            new Notice("结构化同步：正在按分类树更新文件夹…");
            const result = await ops.applyCategoryTreeToFolders(
              this.settings.syncFolder,
              cloneCategoryTree(this.settings.categoryTree)
            );
            this.settings.categoryTree = result.tree;
            await this.saveSettings();
            new Notice(
              `结构化同步：文件夹已更新。实际改名 ${result.folderChanges} 个，笔记 ${result.notesUpdated} 篇。`
            );
          } catch (error) {
            notifyRenameError(error);
          }
        })();
      }
    });

    this.addCommand({
      id: "test-structured-api-key",
      name: "结构化同步：测试 API Key",
      callback: () => void this.testConnectionWithNotice()
    });

    this.addCommand({
      id: "open-structured-settings",
      name: "结构化同步：打开设置",
      callback: () => {
        const setting = (this.app as App & { setting?: { open: () => void; openTabById: (id: string) => void } }).setting;
        setting?.open();
        setting?.openTabById(this.manifest.id);
      }
    });

    this.addRibbonIcon("book", "结构化同步微信读书", () => {
      void this.syncService.syncAll();
    });

    console.log(`${PLUGIN_NAME} 已加载。`);
  }

  onunload(): void {
    console.log(`${PLUGIN_NAME} 已卸载。`);
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<StructuredPluginSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
    if (!this.settings.categoryTree || Object.keys(this.settings.categoryTree).length === 0) {
      this.settings.categoryTree = cloneCategoryTree(DEFAULT_CATEGORY_TREE);
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async testConnectionWithNotice(): Promise<void> {
    try {
      await this.syncService.testConnection();
      new Notice("结构化同步：连接测试成功。");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`结构化同步：连接测试失败，${message}`);
    }
  }

  async syncCurrentBook(file: TFile): Promise<void> {
    const content = await this.app.vault.read(file);
    const meta = parseNoteMeta(content);
    if (!meta.bookId) {
      new Notice("结构化同步：当前笔记缺少 bookId，无法单本同步。");
      return;
    }
    await this.syncService.syncBookById(meta.bookId);
  }

  async confirmCurrentCategory(file: TFile): Promise<void> {
    const content = await this.app.vault.read(file);
    if (!/^---\n[\s\S]*?\n---/.test(content)) {
      new Notice("结构化同步：当前笔记没有 YAML frontmatter。");
      return;
    }
    const next = upsertYamlField(content, "分类已确认", "true");
    await this.app.vault.modify(file, next);
    new Notice("结构化同步：已确认分类。之后同步不改大类/子类/路径；划线内容仍可更新（除非已锁定）。");
  }

  async setNoteLocked(file: TFile, locked: boolean): Promise<void> {
    const content = await this.app.vault.read(file);
    if (!/^---\n[\s\S]*?\n---/.test(content)) {
      new Notice("结构化同步：当前笔记没有 YAML frontmatter。");
      return;
    }
    const next = upsertYamlField(content, "笔记已锁定", locked ? "true" : "false");
    await this.app.vault.modify(file, next);
    new Notice(
      locked
        ? "结构化同步：内容已锁定。之后任何同步都会整篇跳过；若要改分类请用「修改当前笔记分类」。"
        : "结构化同步：已解锁。之后同步可再次更新这篇笔记。"
    );
  }

  async changeCurrentCategory(file: TFile): Promise<void> {
    const tree = this.settings.categoryTree;
    const choices: Array<{ label: string; major: string; minor: string }> = [];
    for (const [major, minors] of Object.entries(tree)) {
      for (const minor of minors) {
        choices.push({ label: `${major} / ${minor}`, major, minor });
      }
    }
    if (choices.length === 0) {
      new Notice("结构化同步：分类树为空，请先在设置中添加大类/子类。");
      return;
    }

    const picked = await this.suggestCategory(choices);
    if (!picked) {
      new Notice("结构化同步：未选择分类，已取消。");
      return;
    }

    const { major, minor } = picked;
    try {
      const content = await this.app.vault.read(file);
      const meta = parseNoteMeta(content);
      let next = upsertYamlField(content, "大类", `"${major}"`);
      next = upsertYamlField(next, "子类", `"${minor}"`);
      next = upsertYamlField(next, "分类已确认", "true");
      await this.app.vault.modify(file, next);

      const titleMatch = /^书名:\s*"?([^"\n]*)"?\s*$/m.exec(next);
      const title = titleMatch?.[1]?.trim() || file.basename;
      const relative = bookFileRelativePath({ major, minor }, title);
      const targetPath = `${this.settings.syncFolder.replace(/\/$/, "")}/${relative}`.replace(/\\/g, "/");

      if (file.path !== targetPath) {
        await this.ensureVaultFolder(targetPath.includes("/") ? targetPath.slice(0, targetPath.lastIndexOf("/")) : "");
        await this.app.fileManager.renameFile(file, targetPath);
      }

      new Notice(`结构化同步：已改为 ${major} / ${minor}，并已确认分类。`);
      if (meta.bookId) {
        new Notice("如需刷新划线内容，可再执行：结构化同步：同步当前笔记对应书籍");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[WeChat Reading Structured] 修改分类失败", error);
      new Notice(`结构化同步：修改分类失败，${message}`);
    }
  }

  private suggestCategory(
    choices: Array<{ label: string; major: string; minor: string }>
  ): Promise<{ major: string; minor: string } | null> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: { major: string; minor: string } | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const modal = new CategorySuggestModal(this.app, choices, (item) => {
        finish({ major: item.major, minor: item.minor });
      });
      // FuzzySuggestModal 可能先关窗再回调；延后判定取消，避免选中被当成取消
      const originalClose = modal.onClose.bind(modal);
      modal.onClose = () => {
        originalClose();
        window.setTimeout(() => finish(null), 50);
      };
      modal.open();
    });
  }

  private async ensureVaultFolder(folderPath: string): Promise<void> {
    if (!folderPath) return;
    const parts = folderPath.replace(/\\/g, "/").split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.app.vault.adapter.exists(current))) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  runResyncAll(): void {
    if (this.isResyncing) {
      new Notice("结构化同步：清空后重新同步正在进行中。");
      return;
    }
    const apiKey = this.settings.apiKey.trim();
    if (!apiKey) {
      new Notice("结构化同步：API Key 为空，未执行清空。");
      return;
    }
    if (!isApiKeyProbablyValid(apiKey)) {
      new Notice("结构化同步：API Key 格式不正确，未执行清空。");
      return;
    }

    this.isResyncing = true;
    new Notice("结构化同步：开始清空并重新同步...");
    void this.syncService
      .resyncAll()
      .finally(() => {
        this.isResyncing = false;
      });
  }
}

class CategorySuggestModal extends FuzzySuggestModal<{ label: string; major: string; minor: string }> {
  constructor(
    app: App,
    private readonly choices: Array<{ label: string; major: string; minor: string }>,
    private readonly onPick: (value: { label: string; major: string; minor: string }) => void
  ) {
    super(app);
    this.setPlaceholder("选择分类（大类 / 子类）");
  }

  getItems(): Array<{ label: string; major: string; minor: string }> {
    return this.choices;
  }

  getItemText(item: { label: string; major: string; minor: string }): string {
    return item.label;
  }

  onChooseItem(item: { label: string; major: string; minor: string }): void {
    this.onPick(item);
  }
}

class StructuredSettingTab extends PluginSettingTab {
  private newMajorName = "";
  private newMinorDraft: Record<string, string> = {};

  constructor(
    app: App,
    private readonly plugin: WeChatReadingStructuredPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "WeChat Reading Structured" });
    containerEl.createEl("p", {
      text: "分类确认与内容锁定彼此独立。确认分类后同步不改文件夹；锁定内容后整篇跳过。清空重建也会保留这两类笔记。"
    });

    new Setting(containerEl)
      .setName("微信读书 API Key")
      .setDesc("在微信读书 App → 我 → 设置 → 微信读书 Skill 中获取，通常以 wrk- 开头。")
      .addText((text) =>
        text
          .setPlaceholder("wrk-...")
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("测试连接")
      .addButton((button) =>
        button.setButtonText("测试 API Key").onClick(() => void this.plugin.testConnectionWithNotice())
      );

    new Setting(containerEl)
      .setName("同步目录")
      .setDesc("结构化笔记写入的文件夹（相对 vault 根目录）。")
      .addText((text) =>
        text.setValue(this.plugin.settings.syncFolder).onChange(async (value) => {
          this.plugin.settings.syncFolder = value.trim() || "微信读书结构化笔记";
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("只同步已开始阅读的书")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.onlySyncStartedBooks).onChange(async (value) => {
          this.plugin.settings.onlySyncStartedBooks = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("只同步有划线/想法的书")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.onlySyncBooksWithNotes).onChange(async (value) => {
          this.plugin.settings.onlySyncBooksWithNotes = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("跳过已锁定笔记")
      .setDesc("建议保持开启。锁定后任何同步（含清空重建、单本）都会整篇跳过。命令：锁定/解锁当前笔记。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.skipLockedNotes).onChange(async (value) => {
          this.plugin.settings.skipLockedNotes = value;
          await this.plugin.saveSettings();
        })
      );

    this.renderCategoryTreeEditor(containerEl);

    containerEl.createEl("h3", { text: "同步操作" });

    new Setting(containerEl)
      .setName("同步当前打开的笔记")
      .setDesc("只更新当前标签页对应的那一本书（仍遵守分类确认 / 内容锁定）。")
      .addButton((button) =>
        button.setButtonText("同步这一本").setCta().onClick(() => {
          const file = this.app.workspace.getActiveFile();
          if (!file || file.extension !== "md") {
            new Notice("结构化同步：请先打开一本结构化笔记。");
            return;
          }
          void this.plugin.syncCurrentBook(file);
        })
      );

    new Setting(containerEl)
      .setName("同步全部笔记")
      .addButton((button) =>
        button.setButtonText("开始同步").onClick(() => void this.plugin.syncService.syncAll())
      );

    new Setting(containerEl)
      .setName("清空后重新同步")
      .setDesc("只清理「未确认分类且未锁定」的笔记后重建；已确认分类 / 已锁定的笔记会保留。")
      .addButton((button) =>
        button
          .setButtonText("清空并重同步")
          .setClass("wrs-danger-button")
          .onClick(() => this.plugin.runResyncAll())
      );
  }

  private renderCategoryTreeEditor(containerEl: HTMLElement): void {
    containerEl.createEl("h3", { text: "分类树" });
    containerEl.createEl("p", {
      text: "大类序号为 0/1/2…，子类为 01/02/03…。先用上移/下移调顺序，再点「更新文件夹结构」合并重复并按序号重命名。"
    });

    const tree = this.plugin.settings.categoryTree;
    const majors = Object.keys(tree);
    const vaultOps = new CategoryVaultOps(this.app);
    const syncFolder = this.plugin.settings.syncFolder;

    new Setting(containerEl)
      .setName("新增大类")
      .addText((text) =>
        text.setPlaceholder("例如：07 其他").onChange((value) => {
          this.newMajorName = value.trim();
        })
      )
      .addButton((button) =>
        button.setButtonText("添加大类").onClick(async () => {
          const name = this.newMajorName.trim();
          if (!name) {
            new Notice("请输入大类名称");
            return;
          }
          if (tree[name]) {
            new Notice("该大类已存在");
            return;
          }
          tree[name] = ["未命名子类"];
          this.newMajorName = "";
          await this.plugin.saveSettings();
          this.display();
        })
      )
      .addButton((button) =>
        button.setButtonText("恢复默认分类树").onClick(async () => {
          this.plugin.settings.categoryTree = cloneCategoryTree(DEFAULT_CATEGORY_TREE);
          await this.plugin.saveSettings();
          new Notice("已恢复默认分类树（不会自动还原已改名的文件夹）");
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("应用分类到文件夹")
      .setDesc("按上方分类树的当前顺序，自动给大类/子类加序号并搬动 vault 文件夹、更新笔记 YAML。调完顺序后点这一下即可。")
      .addButton((button) =>
        button.setButtonText("更新文件夹结构").setCta().onClick(async () => {
          await this.applyCategoryTreeToFolders(vaultOps, syncFolder);
        })
      );

    majors.forEach((major, majorIndex) => {
      const majorBlock = containerEl.createDiv({ cls: "wrs-category-major" });
      majorBlock.createEl("h4", { text: major });

      new Setting(majorBlock)
        .setName("大类操作")
        .addButton((button) =>
          button.setButtonText("上移").setDisabled(majorIndex === 0).onClick(async () => {
            await this.reorderMajorWithFolders(vaultOps, syncFolder, major, -1);
          })
        )
        .addButton((button) =>
          button
            .setButtonText("下移")
            .setDisabled(majorIndex === majors.length - 1)
            .onClick(async () => {
              await this.reorderMajorWithFolders(vaultOps, syncFolder, major, 1);
            })
        )
        .addButton((button) =>
          button.setButtonText("改名").onClick(() => {
            void this.promptName("重命名大类", major, async (newName) => {
              const renamed = renameMajorInTree(this.plugin.settings.categoryTree, major, newName);
              if (!renamed) {
                new Notice("无法重命名：名称无效或已存在");
                return;
              }
              try {
                const updated = await vaultOps.renameMajor(syncFolder, major, newName);
                this.plugin.settings.categoryTree = renamed;
                await this.plugin.saveSettings();
                new Notice(`大类已改名，并更新 ${updated} 篇笔记`);
                this.display();
              } catch (error) {
                notifyRenameError(error);
              }
            });
          })
        )
        .addButton((button) =>
          button.setButtonText("删除大类").setWarning().onClick(async () => {
            delete this.plugin.settings.categoryTree[major];
            await this.plugin.saveSettings();
            this.display();
          })
        );

      const minors = tree[major] ?? [];
      minors.forEach((minor, minorIndex) => {
        new Setting(majorBlock)
          .setName(minor)
          .setDesc(`属于 ${major}`)
          .addButton((button) =>
            button.setButtonText("上移").setDisabled(minorIndex === 0).onClick(async () => {
              await this.reorderMinorWithFolders(vaultOps, syncFolder, major, minor, -1);
            })
          )
          .addButton((button) =>
            button
              .setButtonText("下移")
              .setDisabled(minorIndex === minors.length - 1)
              .onClick(async () => {
                await this.reorderMinorWithFolders(vaultOps, syncFolder, major, minor, 1);
              })
          )
          .addButton((button) =>
            button.setButtonText("改名").onClick(() => {
              void this.promptName("重命名子类", minor, async (newName) => {
                const preview = cloneCategoryTree(this.plugin.settings.categoryTree);
                if (!renameMinorInTree(preview, major, minor, newName)) {
                  new Notice("无法重命名：名称无效或已存在");
                  return;
                }
                try {
                  const updated = await vaultOps.renameMinor(syncFolder, major, minor, newName);
                  this.plugin.settings.categoryTree = preview;
                  await this.plugin.saveSettings();
                  new Notice(`子类已改名，并更新 ${updated} 篇笔记`);
                  this.display();
                } catch (error) {
                  notifyRenameError(error);
                }
              });
            })
          )
          .addButton((button) =>
            button.setButtonText("删除").onClick(async () => {
              const list = this.plugin.settings.categoryTree[major];
              this.plugin.settings.categoryTree[major] = list.filter((item) => item !== minor);
              if (this.plugin.settings.categoryTree[major].length === 0) {
                this.plugin.settings.categoryTree[major] = ["未命名子类"];
              }
              await this.plugin.saveSettings();
              this.display();
            })
          );
      });

      new Setting(majorBlock)
        .setName("新增子类")
        .addText((text) => {
          text.setPlaceholder("子类名称").setValue(this.newMinorDraft[major] ?? "").onChange((value) => {
            this.newMinorDraft[major] = value.trim();
          });
        })
        .addButton((button) =>
          button.setButtonText("添加").onClick(async () => {
            const name = (this.newMinorDraft[major] ?? "").trim();
            if (!name) {
              new Notice("请输入子类名称");
              return;
            }
            if (this.plugin.settings.categoryTree[major].includes(name)) {
              new Notice("该子类已存在");
              return;
            }
            this.plugin.settings.categoryTree[major].push(name);
            this.newMinorDraft[major] = "";
            await this.plugin.saveSettings();
            this.display();
          })
        );
    });
  }

  private async applyCategoryTreeToFolders(vaultOps: CategoryVaultOps, syncFolder: string): Promise<void> {
    try {
      new Notice("结构化同步：正在按分类树更新文件夹…");
      const result = await vaultOps.applyCategoryTreeToFolders(
        syncFolder,
        cloneCategoryTree(this.plugin.settings.categoryTree)
      );
      this.plugin.settings.categoryTree = result.tree;
      await this.plugin.saveSettings();
      new Notice(
        `结构化同步：文件夹已更新。改名 ${result.folderChanges} 个文件夹，更新 ${result.notesUpdated} 篇笔记。`
      );
      this.display();
    } catch (error) {
      notifyRenameError(error);
    }
  }

  private async reorderMajorWithFolders(
    vaultOps: CategoryVaultOps,
    syncFolder: string,
    major: string,
    direction: -1 | 1
  ): Promise<void> {
    try {
      const moved = moveMajor(this.plugin.settings.categoryTree, major, direction);
      const { tree, renames } = renumberMajors(moved);
      const updated = await vaultOps.applyMajorRenumber(syncFolder, renames);
      this.plugin.settings.categoryTree = tree;
      await this.plugin.saveSettings();
      new Notice(
        renames.length > 0
          ? `大类已重排并重编号，更新 ${updated} 篇笔记、${renames.length} 个文件夹`
          : "大类顺序已更新"
      );
      this.display();
    } catch (error) {
      notifyRenameError(error);
    }
  }

  private async reorderMinorWithFolders(
    vaultOps: CategoryVaultOps,
    syncFolder: string,
    major: string,
    minor: string,
    direction: -1 | 1
  ): Promise<void> {
    try {
      const working = cloneCategoryTree(this.plugin.settings.categoryTree);
      if (!moveMinor(working, major, minor, direction)) return;
      const { tree, renames } = renumberMinors(working, major);
      const updated = await vaultOps.applyMinorRenumber(syncFolder, major, renames);
      this.plugin.settings.categoryTree = tree;
      await this.plugin.saveSettings();
      new Notice(
        renames.length > 0
          ? `子类已重排并重编号，更新 ${updated} 篇笔记、${renames.length} 个文件夹`
          : "子类顺序已更新"
      );
      this.display();
    } catch (error) {
      notifyRenameError(error);
    }
  }

  private promptName(title: string, initial: string, onSubmit: (value: string) => void | Promise<void>): void {
    const modal = new NamePromptModal(this.app, title, initial, (value) => {
      void onSubmit(value);
    });
    modal.open();
  }
}

class NamePromptModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private readonly titleText: string,
    initial: string,
    private readonly onSubmit: (value: string) => void
  ) {
    super(app);
    this.value = initial;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: this.titleText });

    new Setting(contentEl).setName("新名称").addText((text) => {
      text.setValue(this.value).onChange((value) => {
        this.value = value;
      });
      text.inputEl.focus();
      text.inputEl.select();
    });

    new Setting(contentEl)
      .addButton((button) =>
        button.setButtonText("取消").onClick(() => {
          this.close();
        })
      )
      .addButton((button) =>
        button
          .setButtonText("确定")
          .setCta()
          .onClick(() => {
            const name = this.value.trim();
            if (!name) {
              new Notice("名称不能为空");
              return;
            }
            this.close();
            this.onSubmit(name);
          })
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
