/**
 * 热榜风向 · 类型与规则 DSL 约定。
 *
 * 设计照 WriterX Hermes「热榜风向」的规则驱动思路：抓取规则是纯 JSON DSL
 * （不含可执行代码），由运营后台维护；引擎按规则抓公开榜单页/接口、解析成
 * 书目、与历史快照对比出名次升降。只抓公开元数据，不登录、不绕验证、不碰正文。
 */

/** 平台 UA 形态：mobile 用手机 UA（起点/掌阅/盐言等手机站），其余用桌面 */
export type RankUaKind = 'desktop' | 'mobile';

/** 榜单数据格式：HTML 页面（cheerio 选择器）或 JSON 接口（点路径） */
export type RankListFormat = 'html' | 'json';

/** 参数下拉选项 */
export interface RankParamOption {
  label: string;
  value: string;
}

export interface RankParam {
  key: string;
  label: string;
  options: RankParamOption[];
}

/** 单个榜单的抓取规则 */
export interface RankList {
  id: string;
  name: string;
  /** URL 模板，{{占位符}} 由 params 填充；JSON 榜自带 {{page}}/{{offset}} */
  url: string;
  /** 热度指标名（月票/在读/热度…），界面与 AI 材料共用 */
  heatLabel?: string;
  note?: string;
  /** 翻页数（0 或缺省 = 单页） */
  pages?: number;
  params?: RankParam[];
  format?: RankListFormat;
  /** JSON 榜每页条数（用于 {{offset}} 步进） */
  pageSize?: number;
  /** 榜级条目规则覆盖（缺省用平台级 item） */
  item?: ItemRule;
  /** 榜级启用开关（缺省启用） */
  enabled?: boolean;
}

/**
 * 条目解析规则。字段集白名单，规则里多出来的键不参与求值。
 * - HTML 语法：`选择器`（取文本）/ `选择器##正则`（第一捕获组）/ `选择器@属性`
 * - JSON 语法：点路径 `data.book_list` / `labels.0` / 通配 `labels.*` /
 *   模板拼接 `https://…/{{bookId}}`、`{{type}}{{finish_status}}` / `字段##正则`
 */
export interface ItemRule {
  /** HTML：每本书的容器选择器；JSON：数组所在的点路径 */
  item: string;
  /** HTML：容器内再往上层找的作用域选择器（可空） */
  scope?: string;
  name: string;
  /** 书页链接的取法；缺省的榜单书目 link 为空（bookKey 落到 书名|作者） */
  link?: string;
  author?: string;
  category?: string;
  sub?: string;
  tags?: string;
  words?: string;
  status?: string;
  intro?: string;
  heat?: string;
  cover?: string;
  /** JSON：原始状态值 → 显示文案的枚举映射 */
  statusMap?: Record<string, string>;
}

/** 详情页补全规则（可选）：缺字段逐本抓详情页补上 */
export interface DetailRule {
  /** 详情地址模板：空 = 直接用条目 link；非空 = {{url}} 替换条目链接 */
  url?: string;
  name?: string;
  author?: string;
  category?: string;
  sub?: string;
  tags?: string;
  words?: string;
  status?: string;
  intro?: string;
  heat?: string;
  cover?: string;
  /** 每次最多补几本详情；0/缺省按默认，上限 MAX_DETAIL_LIMIT */
  limit?: number;
}

/** 平台级规则(rank_rules 表一行展开后的形态) */
export interface RankRule {
  id: number;
  sourceKey: string;
  name: string;
  site: string;
  baseUrl: string;
  ua: RankUaKind;
  charset: string;
  item: ItemRule | null;
  detail: DetailRule | null;
  logo: string;
  lists: RankList[];
  version: number;
  enabled: boolean;
  /** 字体发现页:JSON 接口榜拿不到页面 HTML 时,从这里找 @font-face 的混淆字体(PUA 解码用,可空) */
  fontPage: string;
}

/** 解析出的一本书（引擎内部口径，字段与 market_books 对齐） */
export interface RankBook {
  rank: number;
  title: string;
  author: string;
  category: string;
  sub?: string;
  words: number;
  votes: number;
  tags: string;
  intro: string;
  cover: string;
  status: string;
  link: string;
  /** 快照对比结果：上一轮名次（无基准/新上榜为 null） */
  prevRank?: number | null;
  isNew?: boolean;
}

/** 掉出榜的书（只有上一轮有、这一轮没有） */
export interface DroppedBook {
  title: string;
  author: string;
  prevRank: number;
}

/** 抓取错误代码（结构化，前端按 code 给文案与重试提示） */
export type RankScanErrorCode =
  | 'BAD_REQUEST'
  | 'RULE_INVALID'
  | 'FORBIDDEN_ADDRESS'
  | 'SITE_CHALLENGE'
  | 'FETCH_FAILED'
  | 'LIST_EMPTY'
  | 'PARSE_FAILED'
  | 'INTERNAL_ERROR';

export class RankScanError extends Error {
  code: RankScanErrorCode;
  retryable: boolean;
  constructor(code: RankScanErrorCode, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

/** 界面侧的平台/榜单视图：只给名字、参数与说明，不给网址、选择器、UA */
export interface RankSourceView {
  key: string;
  name: string;
  site: string;
  logo: string;
  lists: {
    id: string;
    name: string;
    heatLabel: string;
    note: string;
    params: RankParam[];
  }[];
}
