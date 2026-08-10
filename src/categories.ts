export interface BookCategory {
  major: string;
  minor: string;
}

export const PENDING_CATEGORY: BookCategory = {
  major: "0 待确认",
  minor: "01 待确认"
};

/** A++ 默认分类树（可在设置中修改） */
export const DEFAULT_CATEGORY_TREE: Record<string, string[]> = {
  "0 待确认": ["01 待确认"],
  "1 交易投研": ["01 技术分析", "02 公司研究", "03 宏观周期", "04 产业研究", "05 投资心智"],
  "2 社会洞察": ["01 制度治理", "02 社会文化", "03 历史人物"],
  "3 自我经营": ["01 心理关系", "02 认知行为", "03 表达沟通", "04 人生观念"],
  "4 身体生活": ["01 健康养生", "02 运动身体"],
  "5 自然审美": ["01 自然观察", "02 艺术审美"],
  "6 叙事阅读": ["01 文学小说"]
};

/** @deprecated 使用 DEFAULT_CATEGORY_TREE / settings.categoryTree */
export const CATEGORY_TREE = DEFAULT_CATEGORY_TREE;

interface TitleRule {
  match: RegExp;
  category: BookCategory;
}

/** 系列锁定：同系列强制同一分类 */
const SERIES_RULES: TitleRule[] = [
  { match: /魏斯曼的演讲大师课/, category: { major: "3 自我经营", minor: "表达沟通" } },
  { match: /精准瑜伽解剖书/, category: { major: "4 身体生活", minor: "运动身体" } },
  { match: /激荡三十年/, category: { major: "1 交易投研", minor: "产业研究" } },
  { match: /逃不开的经济周期/, category: { major: "1 交易投研", minor: "宏观周期" } }
];

/**
 * 书名精确/关键词规则（优先于微信分类）
 * 制度治理：理解社会运转规则、政府与制度如何运行
 */
const TITLE_RULES: TitleRule[] = [
  { match: /置身事内/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /转型中的地方政府/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /基层中国/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /变化社会中的政治秩序/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /可能性的艺术/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /孙子兵法/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /财产、法律与政府/, category: { major: "2 社会洞察", minor: "制度治理" } },
  { match: /圆圈正义/, category: { major: "2 社会洞察", minor: "社会文化" } },
  { match: /常识的力量/, category: { major: "1 交易投研", minor: "公司研究" } },
  { match: /历代经济变革得失/, category: { major: "1 交易投研", minor: "宏观周期" } },
  { match: /经济学原理/, category: { major: "1 交易投研", minor: "宏观周期" } },
  { match: /AI未来进行式|人工智能|机器人/, category: { major: "1 交易投研", minor: "产业研究" } },
  { match: /商业模式/, category: { major: "1 交易投研", minor: "产业研究" } },
  { match: /潜规则/, category: { major: "2 社会洞察", minor: "历史人物" } },
  { match: /曾国藩|富兰克林|波伏瓦|我的世界观/, category: { major: "2 社会洞察", minor: "历史人物" } },
  { match: /巨人的陨落/, category: { major: "6 叙事阅读", minor: "文学小说" } },
  { match: /精油|芳疗|香薰|芳香疗法/, category: { major: "4 身体生活", minor: "健康养生" } },
  { match: /云彩|观云|博物|自然笔记|观鸟|植物志|野外|星空|天文|地质|海洋|昆虫|园艺|花卉/, category: { major: "5 自然审美", minor: "自然观察" } },
  { match: /艺术史|设计中的设计|美学|绘画|书法|摄影|建筑|雕塑|美术|鉴赏/, category: { major: "5 自然审美", minor: "艺术审美" } },
  { match: /瑜伽|呼吸训练|普拉提/, category: { major: "4 身体生活", minor: "运动身体" } },
  { match: /抗炎|体质养生|中医/, category: { major: "4 身体生活", minor: "健康养生" } }
];

/** 微信「主分类-子分类」→ 个人分类 */
const WECHAT_MAP: Record<string, BookCategory> = {
  "经济理财-理财": { major: "1 交易投研", minor: "公司研究" },
  "经济理财-财经": { major: "1 交易投研", minor: "宏观周期" },
  "经济理财-商业": { major: "1 交易投研", minor: "产业研究" },
  "经济理财-管理": { major: "1 交易投研", minor: "产业研究" },
  "心理-亲密关系": { major: "3 自我经营", minor: "心理关系" },
  "心理-社会心理学": { major: "3 自我经营", minor: "心理关系" },
  "心理-积极心理学": { major: "3 自我经营", minor: "心理关系" },
  "心理-心理学应用": { major: "3 自我经营", minor: "认知行为" },
  "心理-心理学研究": { major: "3 自我经营", minor: "认知行为" },
  "心理-认知与行为": { major: "3 自我经营", minor: "认知行为" },
  "个人成长-沟通表达": { major: "3 自我经营", minor: "表达沟通" },
  "个人成长-人生哲学": { major: "3 自我经营", minor: "人生观念" },
  "个人成长-女性成长": { major: "3 自我经营", minor: "人生观念" },
  "文学-语言文字": { major: "3 自我经营", minor: "表达沟通" },
  "哲学宗教-哲学著作": { major: "3 自我经营", minor: "人生观念" },
  "政治军事-政治": { major: "2 社会洞察", minor: "制度治理" },
  "政治军事-军事": { major: "2 社会洞察", minor: "制度治理" },
  "社会文化-社科": { major: "2 社会洞察", minor: "社会文化" },
  "社会文化-法律": { major: "2 社会洞察", minor: "社会文化" },
  "历史-中国古代": { major: "2 社会洞察", minor: "历史人物" },
  "历史-历史文化": { major: "2 社会洞察", minor: "历史人物" },
  "人物传记-传记综合": { major: "2 社会洞察", minor: "历史人物" },
  "人物传记-女性人物": { major: "2 社会洞察", minor: "历史人物" },
  "医学健康-健康": { major: "4 身体生活", minor: "健康养生" },
  "医学健康-医学": { major: "4 身体生活", minor: "健康养生" },
  "生活百科-体育": { major: "4 身体生活", minor: "运动身体" },
  "生活百科-自然": { major: "5 自然审美", minor: "自然观察" },
  "生活百科-家居": { major: "4 身体生活", minor: "健康养生" },
  "科学技术-天文": { major: "5 自然审美", minor: "自然观察" },
  "科学技术-地理": { major: "5 自然审美", minor: "自然观察" },
  "科学技术-生物": { major: "5 自然审美", minor: "自然观察" },
  "艺术-艺术": { major: "5 自然审美", minor: "艺术审美" },
  "艺术-绘画": { major: "5 自然审美", minor: "艺术审美" },
  "艺术-摄影": { major: "5 自然审美", minor: "艺术审美" },
  "艺术-设计": { major: "5 自然审美", minor: "艺术审美" },
  "艺术-建筑": { major: "5 自然审美", minor: "艺术审美" },
  "艺术-书法": { major: "5 自然审美", minor: "艺术审美" },
  "文学-外国文学": { major: "6 叙事阅读", minor: "文学小说" },
  "文学-中国文学": { major: "6 叙事阅读", minor: "文学小说" },
  "计算机-人工智能": { major: "1 交易投研", minor: "产业研究" },
  "教育学习-考试": { major: "1 交易投研", minor: "宏观周期" }
};

const WECHAT_MAJOR_FALLBACK: Record<string, BookCategory> = {
  经济理财: { major: "1 交易投研", minor: "宏观周期" },
  心理: { major: "3 自我经营", minor: "认知行为" },
  个人成长: { major: "3 自我经营", minor: "人生观念" },
  政治军事: { major: "2 社会洞察", minor: "制度治理" },
  社会文化: { major: "2 社会洞察", minor: "社会文化" },
  历史: { major: "2 社会洞察", minor: "历史人物" },
  人物传记: { major: "2 社会洞察", minor: "历史人物" },
  哲学宗教: { major: "3 自我经营", minor: "人生观念" },
  医学健康: { major: "4 身体生活", minor: "健康养生" },
  生活百科: { major: "4 身体生活", minor: "健康养生" },
  文学: { major: "6 叙事阅读", minor: "文学小说" },
  计算机: { major: "1 交易投研", minor: "产业研究" },
  艺术: { major: "5 自然审美", minor: "艺术审美" },
  科学技术: { major: "5 自然审美", minor: "自然观察" }
};

/** 技术分析关键词（书名） */
const TECH_ANALYSIS = /蜡烛图|量价|趋势技术|炒股的智慧|国债期货|盘口|威科夫/;
const COMPANY_RESEARCH = /财报|银行股|证券分析|股市真规则|投资中最简单|投资者的未来|看透银行/;
const MACRO = /周期|货币|衰退|国富论|黄奇帆|汇率/;
const MINDSET = /原则|随机漫步|错误”的行为|错误的行为|羊群的共识|行为经济学/;
const RELATION = /亲密|分手|蛤蟆|聊聊|深度关系|被讨厌|走出压抑/;
const COGNITION = /自控力|福格|思维的囚徒|可塑的我|社会性动物/;

export function resolveBookCategory(title: string, wechatCategory?: string): BookCategory {
  const name = title.trim();

  for (const rule of SERIES_RULES) {
    if (rule.match.test(name)) return rule.category;
  }
  for (const rule of TITLE_RULES) {
    if (rule.match.test(name)) return rule.category;
  }

  if (TECH_ANALYSIS.test(name)) return { major: "1 交易投研", minor: "技术分析" };
  if (COMPANY_RESEARCH.test(name)) return { major: "1 交易投研", minor: "公司研究" };
  if (MACRO.test(name)) return { major: "1 交易投研", minor: "宏观周期" };
  if (MINDSET.test(name)) return { major: "1 交易投研", minor: "投资心智" };
  if (RELATION.test(name)) return { major: "3 自我经营", minor: "心理关系" };
  if (COGNITION.test(name)) return { major: "3 自我经营", minor: "认知行为" };

  const wechat = (wechatCategory || "").trim();
  if (wechat && WECHAT_MAP[wechat]) return WECHAT_MAP[wechat];

  const major = wechat.split("-")[0]?.trim();
  if (major && WECHAT_MAJOR_FALLBACK[major]) return WECHAT_MAJOR_FALLBACK[major];

  return { ...PENDING_CATEGORY };
}

export function categoryFolderPath(category: BookCategory): string {
  return `${category.major}/${category.minor}`;
}

/** 把自动映射结果对齐到用户分类树中的真实带序号名称 */
export function resolveCategoryInTree(
  category: BookCategory,
  tree: Record<string, string[]>
): BookCategory {
  const strip = (name: string) => name.replace(/^\d+\s+/, "").trim() || name.trim();
  const majorKey =
    Object.keys(tree).find((key) => key === category.major || strip(key) === strip(category.major)) ||
    category.major;
  const minors = tree[majorKey] ?? [];
  const minorKey =
    minors.find((item) => item === category.minor || strip(item) === strip(category.minor)) ||
    category.minor;
  return { major: majorKey, minor: minorKey };
}

export function listAllCategoryFolders(tree: Record<string, string[]> = DEFAULT_CATEGORY_TREE): string[] {
  const folders: string[] = [];
  for (const [major, minors] of Object.entries(tree)) {
    for (const minor of minors) {
      folders.push(`${major}/${minor}`);
    }
  }
  return folders;
}

export function isValidCategory(
  category: BookCategory,
  tree: Record<string, string[]> = DEFAULT_CATEGORY_TREE
): boolean {
  const minors = tree[category.major];
  return Boolean(minors && minors.includes(category.minor));
}

export function cloneCategoryTree(tree: Record<string, string[]>): Record<string, string[]> {
  const cloned: Record<string, string[]> = {};
  for (const [major, minors] of Object.entries(tree)) {
    cloned[major] = [...minors];
  }
  return cloned;
}
