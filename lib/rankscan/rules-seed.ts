/**
 * 热榜风向 · 内置榜单规则种子（15 家平台 / 93 个榜）。
 *
 * 由 WriterX Hermes 逆向分析时自其公开规则端点抓取的快照转换而来（2026-11-15），
 * 仅含公开榜单页/公开接口的地址与解析规则。首次建库时幂等种入 rank_rules 表，
 * 此后以库内数据为准、运营后台可改；「重置为内置规则」即用本文件覆盖。
 *
 * 例外：
 * - 番茄带 fontPage（rank 页），供 PUA 加密字解码器发现混淆字体；
 *   其接口返回的书名/简介/作者为 PUA 加密字，引擎抓取后自动像素匹配解码。
 * - 起点 v3 桌面站（novel-scope-api 实测结构：#book-img-text li[data-rid] + h2>a
 *   + p.author>a.name，单页 Top 10）。数据中心 IP 会撞 probe.js 验证页（引擎
 *   识别为 SITE_CHALLENGE，自动降级系统 Edge 真浏览器），住宅宽带可直抓。
 * - QQ阅读 v2（2026-11 改版：van-list > li > a.book-rank-large；月票数与封面
 *   均为前端懒加载，服务端不渲染，heat/cover 留空）。
 */
export interface RankRuleSeed {
  sourceKey: string;
  name: string;
  site: string;
  baseUrl: string;
  ua: 'desktop' | 'mobile';
  charset: string;
  item: Record<string, unknown> | null;
  detail: Record<string, unknown> | null;
  logo: string;
  version: number;
  fontPage?: string;
  lists: unknown[];
}

export const RANK_RULE_SEEDS: RankRuleSeed[] = [
  {
    "sourceKey": "qidian",
    "name": "起点",
    "site": "起点中文网",
    "baseUrl": "https://www.qidian.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "#book-img-text li",
      "name": "h2 a",
      "link": "h2 a@href",
      "author": "p.author a:nth-of-type(1)",
      "category": "p.author a:nth-of-type(2)",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "",
      "intro": "",
      "heat": "",
      "cover": ".book-img-box img@src"
    },
    "detail": null,
    "logo": "https://m.qidian.com/favicon.ico",
    "version": 3,
    "fontPage": "",
    "lists": [
      {
        "id": "yuepiao",
        "name": "月票榜",
        "url": "https://www.qidian.com/rank/yuepiao/",
        "heatLabel": "月票",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "hotsales",
        "name": "畅销榜",
        "url": "https://www.qidian.com/rank/hotsales/",
        "heatLabel": "热销",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "readIndex",
        "name": "阅读榜",
        "url": "https://www.qidian.com/rank/readIndex/",
        "heatLabel": "阅读",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "rec",
        "name": "推荐榜",
        "url": "https://www.qidian.com/rank/rec/",
        "heatLabel": "推荐票",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "collect",
        "name": "收藏榜",
        "url": "https://www.qidian.com/rank/collect/",
        "heatLabel": "收藏",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "newbook",
        "name": "新书榜",
        "url": "https://www.qidian.com/rank/newbook/",
        "heatLabel": "推荐票",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "signnewbook",
        "name": "签约榜",
        "url": "https://www.qidian.com/rank/signnewbook/",
        "heatLabel": "签约",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      },
      {
        "id": "newauthor",
        "name": "新人榜",
        "url": "https://www.qidian.com/rank/newauthor/",
        "heatLabel": "推荐票",
        "note": "桌面站 · 前 10 名（数据中心 IP 会撞验证页，住宅宽带可直抓）",
        "pages": 0,
        "params": [],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "fanqie",
    "name": "番茄",
    "site": "番茄小说网",
    "baseUrl": "https://fanqienovel.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "data.book_list",
      "name": "bookName",
      "link": "https://fanqienovel.com/page/{{bookId}}",
      "author": "author",
      "category": "",
      "sub": "",
      "tags": "",
      "words": "wordNumber",
      "status": "creationStatus",
      "intro": "abstract",
      "heat": "read_count",
      "cover": "thumbUri",
      "statusMap": {
        "0": "完结",
        "1": "连载"
      }
    },
    "detail": {
      "url": "",
      "name": ".info-name h1",
      "author": ".author-name-text",
      "category": ".info-label-grey",
      "sub": "",
      "tags": ".info-label-grey",
      "words": ".info-count-word",
      "status": ".info-label-yellow",
      "intro": ".page-abstract-content",
      "heat": "",
      "cover": "@html##\"thumbUri\":\"([^\"]+)\"",
      "limit": 30
    },
    "logo": "https://p1-tt.byteimg.com/origin/novel-static/a3621391ca2e537045168afda6722ee9",
    "version": 1,
    "fontPage": "https://fanqienovel.com/rank",
    "lists": [
      {
        "id": "male-read",
        "name": "男频阅读榜",
        "url": "https://fanqienovel.com/api/rank/category/list?app_id=2503&rank_list_type=3&offset={{offset}}&limit=10&category_id={{cat}}&rank_version=&gender=1&rankMold=2",
        "heatLabel": "在读",
        "note": "30 万字以上的签约作品 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "西方奇幻",
                "value": "1141"
              },
              {
                "label": "东方仙侠",
                "value": "1140"
              },
              {
                "label": "科幻末世",
                "value": "8"
              },
              {
                "label": "都市日常",
                "value": "261"
              },
              {
                "label": "都市修真",
                "value": "124"
              },
              {
                "label": "都市高武",
                "value": "1014"
              },
              {
                "label": "历史古代",
                "value": "273"
              },
              {
                "label": "战神赘婿",
                "value": "27"
              },
              {
                "label": "都市种田",
                "value": "263"
              },
              {
                "label": "传统玄幻",
                "value": "258"
              },
              {
                "label": "历史脑洞",
                "value": "272"
              },
              {
                "label": "悬疑脑洞",
                "value": "539"
              },
              {
                "label": "都市脑洞",
                "value": "262"
              },
              {
                "label": "玄幻脑洞",
                "value": "257"
              },
              {
                "label": "悬疑灵异",
                "value": "751"
              },
              {
                "label": "抗战谍战",
                "value": "504"
              },
              {
                "label": "游戏体育",
                "value": "746"
              },
              {
                "label": "动漫衍生",
                "value": "718"
              },
              {
                "label": "男频衍生",
                "value": "1016"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 10
      },
      {
        "id": "male-new",
        "name": "男频新书榜",
        "url": "https://fanqienovel.com/api/rank/category/list?app_id=2503&rank_list_type=3&offset={{offset}}&limit=10&category_id={{cat}}&rank_version=&gender=1&rankMold=1",
        "heatLabel": "在读",
        "note": "30 万字以下的签约新书 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "西方奇幻",
                "value": "1141"
              },
              {
                "label": "东方仙侠",
                "value": "1140"
              },
              {
                "label": "科幻末世",
                "value": "8"
              },
              {
                "label": "都市日常",
                "value": "261"
              },
              {
                "label": "都市修真",
                "value": "124"
              },
              {
                "label": "都市高武",
                "value": "1014"
              },
              {
                "label": "历史古代",
                "value": "273"
              },
              {
                "label": "战神赘婿",
                "value": "27"
              },
              {
                "label": "都市种田",
                "value": "263"
              },
              {
                "label": "传统玄幻",
                "value": "258"
              },
              {
                "label": "历史脑洞",
                "value": "272"
              },
              {
                "label": "悬疑脑洞",
                "value": "539"
              },
              {
                "label": "都市脑洞",
                "value": "262"
              },
              {
                "label": "玄幻脑洞",
                "value": "257"
              },
              {
                "label": "悬疑灵异",
                "value": "751"
              },
              {
                "label": "抗战谍战",
                "value": "504"
              },
              {
                "label": "游戏体育",
                "value": "746"
              },
              {
                "label": "动漫衍生",
                "value": "718"
              },
              {
                "label": "男频衍生",
                "value": "1016"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 10
      },
      {
        "id": "female-read",
        "name": "女频阅读榜",
        "url": "https://fanqienovel.com/api/rank/category/list?app_id=2503&rank_list_type=3&offset={{offset}}&limit=10&category_id={{cat}}&rank_version=&gender=0&rankMold=2",
        "heatLabel": "在读",
        "note": "30 万字以上的签约作品 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "古风世情",
                "value": "1139"
              },
              {
                "label": "科幻末世",
                "value": "8"
              },
              {
                "label": "游戏体育",
                "value": "746"
              },
              {
                "label": "女频衍生",
                "value": "1015"
              },
              {
                "label": "玄幻言情",
                "value": "248"
              },
              {
                "label": "种田",
                "value": "23"
              },
              {
                "label": "年代",
                "value": "79"
              },
              {
                "label": "现言脑洞",
                "value": "267"
              },
              {
                "label": "宫斗宅斗",
                "value": "246"
              },
              {
                "label": "悬疑脑洞",
                "value": "539"
              },
              {
                "label": "古言脑洞",
                "value": "253"
              },
              {
                "label": "快穿",
                "value": "24"
              },
              {
                "label": "青春甜宠",
                "value": "749"
              },
              {
                "label": "星光璀璨",
                "value": "745"
              },
              {
                "label": "女频悬疑",
                "value": "747"
              },
              {
                "label": "职场婚恋",
                "value": "750"
              },
              {
                "label": "豪门总裁",
                "value": "748"
              },
              {
                "label": "民国言情",
                "value": "1017"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 10
      },
      {
        "id": "female-new",
        "name": "女频新书榜",
        "url": "https://fanqienovel.com/api/rank/category/list?app_id=2503&rank_list_type=3&offset={{offset}}&limit=10&category_id={{cat}}&rank_version=&gender=0&rankMold=1",
        "heatLabel": "在读",
        "note": "30 万字以下的签约新书 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "古风世情",
                "value": "1139"
              },
              {
                "label": "科幻末世",
                "value": "8"
              },
              {
                "label": "游戏体育",
                "value": "746"
              },
              {
                "label": "女频衍生",
                "value": "1015"
              },
              {
                "label": "玄幻言情",
                "value": "248"
              },
              {
                "label": "种田",
                "value": "23"
              },
              {
                "label": "年代",
                "value": "79"
              },
              {
                "label": "现言脑洞",
                "value": "267"
              },
              {
                "label": "宫斗宅斗",
                "value": "246"
              },
              {
                "label": "悬疑脑洞",
                "value": "539"
              },
              {
                "label": "古言脑洞",
                "value": "253"
              },
              {
                "label": "快穿",
                "value": "24"
              },
              {
                "label": "青春甜宠",
                "value": "749"
              },
              {
                "label": "星光璀璨",
                "value": "745"
              },
              {
                "label": "女频悬疑",
                "value": "747"
              },
              {
                "label": "职场婚恋",
                "value": "750"
              },
              {
                "label": "豪门总裁",
                "value": "748"
              },
              {
                "label": "民国言情",
                "value": "1017"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 10
      }
    ]
  },
  {
    "sourceKey": "qimao",
    "name": "七猫",
    "site": "七猫中文网",
    "baseUrl": "https://www.qimao.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "data.table_data",
      "name": "title",
      "link": "book_url",
      "author": "author",
      "category": "category1_name",
      "sub": "category2_name",
      "tags": "",
      "words": "words_num",
      "status": "is_over",
      "intro": "intro",
      "heat": "{{number}}{{unit}}",
      "cover": "image_link",
      "statusMap": {
        "0": "连载",
        "1": "完结"
      }
    },
    "detail": null,
    "logo": "https://cdn-front.qimao.com/global/static/images/favicon2022.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "hot",
        "name": "大热榜",
        "url": "https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}&rank_type=1&date_type={{period}}&page={{page}}",
        "heatLabel": "热度",
        "note": "按热度排行 · 前 100 名",
        "pages": 5,
        "params": [
          {
            "key": "girl",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "0"
              },
              {
                "label": "女生",
                "value": "1"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "日榜",
                "value": "1"
              },
              {
                "label": "月榜",
                "value": "2"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "new",
        "name": "新书榜",
        "url": "https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}&rank_type=2&date_type={{period}}&page={{page}}",
        "heatLabel": "热度",
        "note": "新书 · 前 100 名",
        "pages": 5,
        "params": [
          {
            "key": "girl",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "0"
              },
              {
                "label": "女生",
                "value": "1"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "日榜",
                "value": "1"
              },
              {
                "label": "月榜",
                "value": "2"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "over",
        "name": "完结榜",
        "url": "https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}&rank_type=3&date_type={{period}}&page={{page}}",
        "heatLabel": "热度",
        "note": "已完结 · 前 100 名",
        "pages": 5,
        "params": [
          {
            "key": "girl",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "0"
              },
              {
                "label": "女生",
                "value": "1"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "日榜",
                "value": "1"
              },
              {
                "label": "月榜",
                "value": "2"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "collect",
        "name": "收藏榜",
        "url": "https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}&rank_type=4&date_type=1&page={{page}}",
        "heatLabel": "",
        "note": "按收藏排行 · 只有日榜 · 前 100 名",
        "pages": 5,
        "params": [
          {
            "key": "girl",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "0"
              },
              {
                "label": "女生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "json",
        "item": {
          "scope": "",
          "item": "data.table_data",
          "name": "title",
          "link": "book_url",
          "author": "author",
          "category": "category1_name",
          "sub": "category2_name",
          "tags": "",
          "words": "words_num",
          "status": "is_over",
          "intro": "intro",
          "heat": "",
          "cover": "image_link",
          "statusMap": {
            "0": "连载",
            "1": "完结"
          }
        }
      },
      {
        "id": "update",
        "name": "更新榜",
        "url": "https://api-www.qimao.com/api/rank/book-list?is_girl={{girl}}&rank_type=6&date_type=1&page={{page}}",
        "heatLabel": "",
        "note": "按更新排行 · 只有日榜 · 前 100 名",
        "pages": 5,
        "params": [
          {
            "key": "girl",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "0"
              },
              {
                "label": "女生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "json",
        "item": {
          "scope": "",
          "item": "data.table_data",
          "name": "title",
          "link": "book_url",
          "author": "author",
          "category": "category1_name",
          "sub": "category2_name",
          "tags": "",
          "words": "words_num",
          "status": "is_over",
          "intro": "intro",
          "heat": "",
          "cover": "image_link",
          "statusMap": {
            "0": "连载",
            "1": "完结"
          }
        }
      }
    ]
  },
  {
    "sourceKey": "jjwxc",
    "name": "晋江",
    "site": "晋江文学城",
    "baseUrl": "https://www.jjwxc.net/",
    "ua": "desktop",
    "charset": "gb18030",
    "item": {
      "scope": "",
      "item": "tr[onmouseover]",
      "name": "td:nth-child(3) a",
      "link": "td:nth-child(3) a@href",
      "author": "td:nth-child(2) a",
      "category": "td:nth-child(4)##^[^-]+-([^-]+)",
      "sub": "td:nth-child(4)##^[^-]+-[^-]+-([^-]+)",
      "tags": "",
      "words": "td:nth-child(6)",
      "status": "td:nth-child(5)",
      "intro": "td:nth-child(3) a@rel",
      "heat": "td:nth-child(7)",
      "cover": ""
    },
    "detail": null,
    "logo": "https://www.jjwxc.net/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "month",
        "name": "月榜",
        "url": "https://www.jjwxc.net/topten.php?orderstr=5&t={{t}}",
        "heatLabel": "积分",
        "note": "榜单页没有封面",
        "pages": 0,
        "params": [
          {
            "key": "t",
            "label": "频道",
            "options": [
              {
                "label": "言情",
                "value": "0"
              },
              {
                "label": "纯爱衍生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "season",
        "name": "季榜",
        "url": "https://www.jjwxc.net/topten.php?orderstr=4&t={{t}}",
        "heatLabel": "积分",
        "note": "榜单页没有封面",
        "pages": 0,
        "params": [
          {
            "key": "t",
            "label": "频道",
            "options": [
              {
                "label": "言情",
                "value": "0"
              },
              {
                "label": "纯爱衍生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "half",
        "name": "半年榜",
        "url": "https://www.jjwxc.net/topten.php?orderstr=6&t={{t}}",
        "heatLabel": "积分",
        "note": "榜单页没有封面",
        "pages": 0,
        "params": [
          {
            "key": "t",
            "label": "频道",
            "options": [
              {
                "label": "言情",
                "value": "0"
              },
              {
                "label": "纯爱衍生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "newauthor",
        "name": "新晋作者榜",
        "url": "https://www.jjwxc.net/topten.php?orderstr=3&t={{t}}",
        "heatLabel": "积分",
        "note": "榜单页没有封面",
        "pages": 0,
        "params": [
          {
            "key": "t",
            "label": "频道",
            "options": [
              {
                "label": "言情",
                "value": "0"
              },
              {
                "label": "纯爱衍生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "total",
        "name": "总分榜",
        "url": "https://www.jjwxc.net/topten.php?orderstr=7&t={{t}}",
        "heatLabel": "积分",
        "note": "榜单页没有封面",
        "pages": 0,
        "params": [
          {
            "key": "t",
            "label": "频道",
            "options": [
              {
                "label": "言情",
                "value": "0"
              },
              {
                "label": "纯爱衍生",
                "value": "1"
              }
            ]
          }
        ],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "qqread",
    "name": "QQ阅读",
    "site": "QQ阅读",
    "baseUrl": "https://book.qq.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "ul li",
      "name": "h4.book-title-main",
      "link": "a@href",
      "author": ".book-survey .author",
      "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
      "sub": "",
      "tags": "",
      "words": ".book-survey span:nth-of-type(3)##·?\\s*([\\d.]+\\s*万?字)",
      "status": "",
      "intro": "",
      "heat": "",
      "cover": ""
    },
    "detail": null,
    "logo": "https://book.qq.com/favicon.ico",
    "version": 2,
    "fontPage": "",
    "lists": [
      {
        "id": "male-monthly",
        "name": "男生月票榜",
        "url": "https://ubook.reader.qq.com/book-rank/male-monthly/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "当月 · 前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "玄幻",
                "value": "1"
              },
              {
                "label": "都市",
                "value": "2"
              },
              {
                "label": "科幻",
                "value": "3"
              },
              {
                "label": "仙侠",
                "value": "4"
              },
              {
                "label": "历史",
                "value": "5"
              },
              {
                "label": "悬疑",
                "value": "6"
              },
              {
                "label": "军事",
                "value": "7"
              },
              {
                "label": "奇幻",
                "value": "8"
              },
              {
                "label": "武侠",
                "value": "9"
              },
              {
                "label": "体育",
                "value": "10"
              },
              {
                "label": "现实",
                "value": "11"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "male-sell",
        "name": "男生畅销榜",
        "url": "https://ubook.reader.qq.com/book-rank/male-sell/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "玄幻",
                "value": "1"
              },
              {
                "label": "都市",
                "value": "2"
              },
              {
                "label": "科幻",
                "value": "3"
              },
              {
                "label": "轻小说",
                "value": "4"
              },
              {
                "label": "仙侠",
                "value": "5"
              },
              {
                "label": "历史",
                "value": "6"
              },
              {
                "label": "游戏",
                "value": "7"
              },
              {
                "label": "悬疑",
                "value": "8"
              },
              {
                "label": "军事",
                "value": "9"
              },
              {
                "label": "奇幻",
                "value": "10"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "male-poten",
        "name": "男生潜力榜",
        "url": "https://ubook.reader.qq.com/book-rank/male-poten/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "玄幻",
                "value": "1"
              },
              {
                "label": "都市",
                "value": "2"
              },
              {
                "label": "现实",
                "value": "3"
              },
              {
                "label": "科幻",
                "value": "4"
              },
              {
                "label": "轻小说",
                "value": "5"
              },
              {
                "label": "仙侠",
                "value": "6"
              },
              {
                "label": "历史",
                "value": "7"
              },
              {
                "label": "游戏",
                "value": "8"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "male-new",
        "name": "男生新书榜",
        "url": "https://ubook.reader.qq.com/book-rank/male-new/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "新书 · 前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "玄幻",
                "value": "1"
              },
              {
                "label": "都市",
                "value": "2"
              },
              {
                "label": "科幻",
                "value": "3"
              },
              {
                "label": "轻小说",
                "value": "4"
              },
              {
                "label": "仙侠",
                "value": "5"
              },
              {
                "label": "历史",
                "value": "6"
              },
              {
                "label": "游戏",
                "value": "7"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "female-monthly",
        "name": "女生月票榜",
        "url": "https://ubook.reader.qq.com/book-rank/female-monthly/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "当月 · 前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "现言",
                "value": "1"
              },
              {
                "label": "古言",
                "value": "2"
              },
              {
                "label": "玄幻",
                "value": "3"
              },
              {
                "label": "科幻",
                "value": "4"
              },
              {
                "label": "仙侠",
                "value": "5"
              },
              {
                "label": "悬疑",
                "value": "6"
              },
              {
                "label": "青春",
                "value": "7"
              },
              {
                "label": "游戏",
                "value": "8"
              },
              {
                "label": "轻小说",
                "value": "9"
              },
              {
                "label": "短篇",
                "value": "10"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "female-sell",
        "name": "女生畅销榜",
        "url": "https://ubook.reader.qq.com/book-rank/female-sell/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "现言",
                "value": "1"
              },
              {
                "label": "古言",
                "value": "2"
              },
              {
                "label": "玄幻",
                "value": "3"
              },
              {
                "label": "科幻",
                "value": "4"
              },
              {
                "label": "仙侠",
                "value": "5"
              },
              {
                "label": "青春",
                "value": "6"
              },
              {
                "label": "游戏",
                "value": "7"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "female-new",
        "name": "女生新书榜",
        "url": "https://ubook.reader.qq.com/book-rank/female-new/catid{{cat}}",
        "heatLabel": "加书架",
        "note": "新书 · 前 20 名 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "现言",
                "value": "1"
              },
              {
                "label": "古言",
                "value": "2"
              },
              {
                "label": "科幻",
                "value": "3"
              },
              {
                "label": "游戏",
                "value": "4"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "a.book-rank-large",
          "name": ".book-title-main",
          "link": "@href",
          "author": ".book-survey .author",
          "category": ".book-survey span:nth-of-type(2)##^·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": ".book-survey##([\\d.]+\\s*万?字)",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "hot",
        "name": "热门榜",
        "url": "https://book.qq.com/book-rank/{{gender}}-sell/cycle-{{cycle}}-{{page}}",
        "heatLabel": "加书架",
        "note": "按上架时间分段、不分题材 · 热度是加书架人数",
        "pages": 0,
        "params": [
          {
            "key": "gender",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "male"
              },
              {
                "label": "女生",
                "value": "female"
              }
            ]
          },
          {
            "key": "cycle",
            "label": "上架时间",
            "options": [
              {
                "label": "全部书籍",
                "value": "5"
              },
              {
                "label": "上架30天内",
                "value": "1"
              },
              {
                "label": "上架120天内",
                "value": "2"
              },
              {
                "label": "上架300天内",
                "value": "3"
              },
              {
                "label": "上架300天以上",
                "value": "4"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "div.rank-book",
          "name": "h4.title",
          "link": "a.wrap@href",
          "author": "p.other object a:nth-of-type(1)",
          "category": "p.other object a:nth-of-type(2)##·\\s*(.+)",
          "sub": "",
          "tags": "",
          "words": "p.other##([\\d.]+\\s*万?字)",
          "status": "p.other##·\\s*(连载|完结|完本)",
          "intro": "p.intro",
          "heat": "",
          "cover": ""
        }
      }
    ]
  },
  {
    "sourceKey": "shuqi",
    "name": "书旗",
    "site": "书旗小说",
    "baseUrl": "https://www.shuqi.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "ul.ranklist-ul > li",
      "name": ".ranklinst-bk h3",
      "link": ".ranklinst-bk a@href",
      "author": ".bkuser-icon",
      "category": ".bkcate-icon",
      "sub": "",
      "tags": ".ranklist-tag a",
      "words": "",
      "status": "",
      "intro": ".ranklist-des",
      "heat": "",
      "cover": "img@src"
    },
    "detail": null,
    "logo": "https://www.shuqi.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "hot",
        "name": "人气榜",
        "url": "https://www.shuqi.com/ranklist?rank={{rank}}&page={{page}}",
        "heatLabel": "",
        "note": "周榜 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "rank",
            "label": "频道",
            "options": [
              {
                "label": "男频",
                "value": "boyhot"
              },
              {
                "label": "女频",
                "value": "girlhot"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "order",
        "name": "订阅榜",
        "url": "https://www.shuqi.com/ranklist?rank={{rank}}&page={{page}}",
        "heatLabel": "",
        "note": "周榜 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "rank",
            "label": "频道",
            "options": [
              {
                "label": "全站",
                "value": "allOrder"
              },
              {
                "label": "男频",
                "value": "boyOrder"
              },
              {
                "label": "女频",
                "value": "girlOrder"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "click",
        "name": "点击榜",
        "url": "https://www.shuqi.com/ranklist?rank={{rank}}&page={{page}}",
        "heatLabel": "",
        "note": "周榜 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "rank",
            "label": "频道",
            "options": [
              {
                "label": "全站",
                "value": "allClick"
              },
              {
                "label": "男频",
                "value": "boyClick"
              },
              {
                "label": "女频",
                "value": "girlClick"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "store",
        "name": "收藏榜",
        "url": "https://www.shuqi.com/ranklist?rank={{rank}}&page={{page}}",
        "heatLabel": "",
        "note": "周榜 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "rank",
            "label": "频道",
            "options": [
              {
                "label": "全站",
                "value": "allStore"
              },
              {
                "label": "男频",
                "value": "boyStore"
              },
              {
                "label": "女频",
                "value": "girlStore"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "end",
        "name": "完结榜",
        "url": "https://www.shuqi.com/ranklist?rank={{rank}}&page={{page}}",
        "heatLabel": "",
        "note": "已完结 · 总榜 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "rank",
            "label": "频道",
            "options": [
              {
                "label": "全站",
                "value": "allEnd"
              },
              {
                "label": "男频",
                "value": "boyEnd"
              },
              {
                "label": "女频",
                "value": "girlEnd"
              }
            ]
          }
        ],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "zhangyue",
    "name": "掌阅",
    "site": "掌阅小说网",
    "baseUrl": "https://m.zhangyue.com/",
    "ua": "mobile",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "ul.rank_booklist > li",
      "name": "dt",
      "link": "a@href",
      "author": "dd.author",
      "category": "",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "",
      "intro": "dd.content",
      "heat": "",
      "cover": "img@data-src"
    },
    "detail": null,
    "logo": "https://m.zhangyue.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "hot",
        "name": "热销榜",
        "url": "https://m.zhangyue.com/rank/list/{{id}}",
        "heatLabel": "",
        "note": "前 20 名",
        "pages": 0,
        "params": [
          {
            "key": "id",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "19258"
              },
              {
                "label": "女生",
                "value": "19261"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "end",
        "name": "完结榜",
        "url": "https://m.zhangyue.com/rank/list/{{id}}",
        "heatLabel": "",
        "note": "已完结 · 前 20 名",
        "pages": 0,
        "params": [
          {
            "key": "id",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "19265"
              },
              {
                "label": "女生",
                "value": "19264"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "free",
        "name": "免费榜",
        "url": "https://m.zhangyue.com/rank/list/{{id}}",
        "heatLabel": "",
        "note": "免费书 · 前 20 名",
        "pages": 0,
        "params": [
          {
            "key": "id",
            "label": "频道",
            "options": [
              {
                "label": "男生",
                "value": "19272"
              },
              {
                "label": "女生",
                "value": "19269"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "male-cate",
        "name": "男频分类热门",
        "url": "https://m.zhangyue.com/category/10/{{cat}}?currentPage={{page}}",
        "heatLabel": "本周在读",
        "note": "分类里按下载排的热门书 · 前 30 名 · 热度是本周在读人数",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "玄幻",
                "value": "11"
              },
              {
                "label": "都市",
                "value": "27"
              },
              {
                "label": "武侠",
                "value": "19"
              },
              {
                "label": "仙侠",
                "value": "22"
              },
              {
                "label": "奇幻",
                "value": "16"
              },
              {
                "label": "校园",
                "value": "39"
              },
              {
                "label": "历史",
                "value": "42"
              },
              {
                "label": "军事",
                "value": "50"
              },
              {
                "label": "游戏",
                "value": "54"
              },
              {
                "label": "竞技",
                "value": "57"
              },
              {
                "label": "科幻",
                "value": "60"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "ul.category_booklist > li",
          "name": "dt",
          "link": "a@href",
          "author": "dd.author",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "dd.content",
          "heat": "dl.book_info##本周\\s*([\\d.]+\\s*万?)\\s*人在读",
          "cover": "img@data-src"
        }
      },
      {
        "id": "female-cate",
        "name": "女频分类热门",
        "url": "https://m.zhangyue.com/category/68/{{cat}}?currentPage={{page}}",
        "heatLabel": "本周在读",
        "note": "分类里按下载排的热门书 · 前 30 名 · 热度是本周在读人数",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "现代言情",
                "value": "69"
              },
              {
                "label": "古代言情",
                "value": "74"
              },
              {
                "label": "幻想言情",
                "value": "82"
              },
              {
                "label": "青春校园",
                "value": "86"
              },
              {
                "label": "同人作品",
                "value": "89"
              },
              {
                "label": "推理悬疑",
                "value": "90"
              },
              {
                "label": "惊悚/恐怖",
                "value": "91"
              },
              {
                "label": "次元专区",
                "value": "723"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "",
          "item": "ul.category_booklist > li",
          "name": "dt",
          "link": "a@href",
          "author": "dd.author",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "dd.content",
          "heat": "dl.book_info##本周\\s*([\\d.]+\\s*万?)\\s*人在读",
          "cover": "img@data-src"
        }
      }
    ]
  },
  {
    "sourceKey": "douban-read",
    "name": "豆瓣",
    "site": "豆瓣阅读",
    "baseUrl": "https://read.douban.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "list",
      "name": "works.title",
      "link": "works.url",
      "author": "works.author.*.name",
      "category": "works.kinds.0.shortName",
      "sub": "",
      "tags": "works.highlightTags.*.name",
      "words": "works.wordCount",
      "status": "",
      "intro": "works.abstract",
      "heat": "",
      "cover": "works.cover"
    },
    "detail": null,
    "logo": "https://static.arkread.com/ark/pics/favicon/v6/favicon.10c09c23.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "serial",
        "name": "连载榜",
        "url": "https://read.douban.com/j/index/charts/?index={{channel}}&type=unfinished_column&verbose=1&limit=50",
        "heatLabel": "",
        "note": "签约连载 · 2 日内有更新 · 按周热度 · 最多 50 名",
        "pages": 0,
        "params": [
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "原创",
                "value": "featured"
              },
              {
                "label": "言情",
                "value": "romance_fiction"
              },
              {
                "label": "女性",
                "value": "womens_fiction"
              },
              {
                "label": "悬疑",
                "value": "mystery_fiction"
              },
              {
                "label": "幻想",
                "value": "science_fiction"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "bestseller",
        "name": "畅销榜",
        "url": "https://read.douban.com/j/index/charts/?index={{channel}}&type=bestseller_column&period={{period}}&verbose=1&limit=50",
        "heatLabel": "",
        "note": "签约连载 · 最多 50 名",
        "pages": 0,
        "params": [
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "原创",
                "value": "featured"
              },
              {
                "label": "言情",
                "value": "romance_fiction"
              },
              {
                "label": "女性",
                "value": "womens_fiction"
              },
              {
                "label": "悬疑",
                "value": "mystery_fiction"
              },
              {
                "label": "幻想",
                "value": "science_fiction"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "w"
              },
              {
                "label": "月榜",
                "value": "m"
              },
              {
                "label": "总榜",
                "value": "t"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "finished",
        "name": "完本榜",
        "url": "https://read.douban.com/j/index/charts/?index={{channel}}&type=long_finalized&period={{period}}&verbose=1&limit=50",
        "heatLabel": "",
        "note": "全文完结 · 最多 50 名",
        "pages": 0,
        "params": [
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "原创",
                "value": "featured"
              },
              {
                "label": "言情",
                "value": "romance_fiction"
              },
              {
                "label": "女性",
                "value": "womens_fiction"
              },
              {
                "label": "悬疑",
                "value": "mystery_fiction"
              },
              {
                "label": "幻想",
                "value": "science_fiction"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "月榜",
                "value": "m"
              },
              {
                "label": "季榜",
                "value": "s"
              },
              {
                "label": "年榜",
                "value": "y"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "voted",
        "name": "推荐票榜",
        "url": "https://read.douban.com/j/index/charts/?index={{channel}}&type=most_voted_column&period={{period}}&verbose=1&limit=50",
        "heatLabel": "",
        "note": "签约连载 · 最多 50 名",
        "pages": 0,
        "params": [
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "原创",
                "value": "featured"
              },
              {
                "label": "言情",
                "value": "romance_fiction"
              },
              {
                "label": "女性",
                "value": "womens_fiction"
              },
              {
                "label": "悬疑",
                "value": "mystery_fiction"
              },
              {
                "label": "幻想",
                "value": "science_fiction"
              }
            ]
          },
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "月榜",
                "value": "m"
              },
              {
                "label": "季榜",
                "value": "s"
              },
              {
                "label": "年榜",
                "value": "y"
              }
            ]
          }
        ],
        "format": "json"
      },
      {
        "id": "midlength",
        "name": "中篇榜",
        "url": "https://read.douban.com/j/index/charts/?index=featured&type=intermediate_finalized&verbose=1&limit=50",
        "heatLabel": "",
        "note": "八万字以下、全文完结、上架 30～120 天 · 按周阅读时长",
        "pages": 0,
        "params": [],
        "format": "json"
      },
      {
        "id": "potential",
        "name": "潜力榜",
        "url": "https://read.douban.com/j/index/charts/?index=featured&type=new_column&verbose=1&limit=50",
        "heatLabel": "",
        "note": "二万至十万字的签约连载 · 2 日内有更新 · 按周阅读时长",
        "pages": 0,
        "params": [],
        "format": "json"
      },
      {
        "id": "newbie",
        "name": "新人榜",
        "url": "https://read.douban.com/j/index/charts/?index=featured&type=newbie_column&verbose=1&limit=50",
        "heatLabel": "",
        "note": "作者首次签约、签约 60 天内 · 按周阅读时长",
        "pages": 0,
        "params": [],
        "format": "json"
      }
    ]
  },
  {
    "sourceKey": "zongheng",
    "name": "纵横",
    "site": "纵横中文网",
    "baseUrl": "https://www.zongheng.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "div.rank-content-default__main > div:nth-of-type(1)",
      "item": ".zh-modules-rank-book",
      "name": ".book-rank--title-text a",
      "link": ".book-rank--title-text a@href",
      "author": ".rank-content-default__right-slot a",
      "category": "",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "",
      "intro": "",
      "heat": ".rank-content-default__rank-text",
      "cover": ".book-rankimg--cover img@src"
    },
    "detail": {
      "url": "",
      "name": ".book-info--title span",
      "author": ".author-info--name",
      "category": ".book-info--tags .cateFineId",
      "sub": ".crumb a:nth-child(3)",
      "tags": ".book-info--tags span:not(.vip):not(.serialStatus):not(.cateFineId)",
      "words": ".book-info--nums##([\\d.]+\\s*万?)字数",
      "status": ".book-info--tags .serialStatus",
      "intro": "meta[name=\"og:description\"]@content##观看小说[：:]\\s*([^\"]+)",
      "heat": "",
      "cover": ".book-info--coverImage-img@src",
      "limit": 10
    },
    "logo": "https://www.zongheng.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "yuepiao",
        "name": "月票榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "月票",
        "note": "本月 · 前 10 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(1)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      },
      {
        "id": "changxiao",
        "name": "24小时畅销榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "",
        "note": "前 10 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(2)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      },
      {
        "id": "newbook",
        "name": "新书榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "人气",
        "note": "前 10 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(3)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      },
      {
        "id": "newsub",
        "name": "新书订阅榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "",
        "note": "前 5 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(4)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      },
      {
        "id": "click",
        "name": "点击榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "点击",
        "note": "前 10 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(5)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      },
      {
        "id": "rec",
        "name": "推荐榜",
        "url": "https://www.zongheng.com/rank?nav=default",
        "heatLabel": "推荐票",
        "note": "前 10 名",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": "div.rank-content-default__main > div:nth-of-type(6)",
          "item": ".zh-modules-rank-book",
          "name": ".book-rank--title-text a",
          "link": ".book-rank--title-text a@href",
          "author": ".rank-content-default__right-slot a",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": ".rank-content-default__rank-text",
          "cover": ".book-rankimg--cover img@src"
        }
      }
    ]
  },
  {
    "sourceKey": "17k",
    "name": "17K",
    "site": "17K小说网",
    "baseUrl": "https://www.17k.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "div.Title1 + div.TYPE > div.BOX:first-child",
      "item": "tr",
      "name": "td:nth-child(3) a",
      "link": "td:nth-child(3) a@href",
      "author": "td:nth-child(6) a",
      "category": "td:nth-child(2)##([^\\[\\]\\s]+)",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "td:nth-child(7)",
      "intro": "",
      "heat": "",
      "cover": ""
    },
    "detail": {
      "url": "",
      "name": ".Info h1 a",
      "author": "",
      "category": "#bookInfo td a[href*=\"/all/book/\"]",
      "sub": "",
      "tags": "#bookInfo tr.label a span",
      "words": ".BookData##已写\\s*([\\d.]+\\s*万?)\\s*字",
      "status": ".Info .label a[href*=\"/all/book/\"] span",
      "intro": ".Info p.intro",
      "heat": "",
      "cover": "#bookCover img@src",
      "limit": 30
    },
    "logo": "https://www.17k.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "week",
        "name": "周榜",
        "url": "https://www.17k.com/top/refactor/top100/{{rank}}_top_100_pc.html",
        "heatLabel": "",
        "note": "本周 · 前 100 名 · 第 30 名后的长书名带省略号",
        "pages": 0,
        "params": [
          {
            "key": "rank",
            "label": "榜单",
            "options": [
              {
                "label": "畅销榜",
                "value": "01_subscribe/01_subscribe_"
              },
              {
                "label": "推荐票榜",
                "value": "14_recommend/14_recommend"
              },
              {
                "label": "人气榜",
                "value": "18_popularityListScore/18_popularityListScore"
              },
              {
                "label": "礼物榜",
                "value": "16_gift/16_gift"
              },
              {
                "label": "收藏榜",
                "value": "10_bookshelf/10_bookshelf"
              },
              {
                "label": "完本榜",
                "value": "18_popularityListScore/18_popularityListScore_finishBook"
              },
              {
                "label": "免费榜",
                "value": "06_vipclick/06_click_freeBook"
              },
              {
                "label": "新作品点击榜",
                "value": "06_vipclick/06_vipclick_new"
              },
              {
                "label": "新作品订阅榜",
                "value": "01_subscribe/01_subscribe_newBook"
              },
              {
                "label": "新人作品点击榜",
                "value": "06_vipclick/06_vipclick_newUser_new"
              },
              {
                "label": "新人作品订阅榜",
                "value": "01_subscribe/01_subscribe_newUser_newBook"
              },
              {
                "label": "新人推荐票榜",
                "value": "14_recommend/14_recommend_newUser"
              },
              {
                "label": "作品点击榜",
                "value": "06_vipclick/06_vipclick_serialWithLong"
              },
              {
                "label": "男生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_man"
              },
              {
                "label": "女生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_mm"
              },
              {
                "label": "潜力作品榜",
                "value": "06_vipclick/06_vipclick_noSign"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "div.Title1 + div.TYPE > div.BOX:first-child",
          "item": "tr",
          "name": "td:nth-child(3) a",
          "link": "td:nth-child(3) a@href",
          "author": "td:nth-child(6) a",
          "category": "td:nth-child(2)##([^\\[\\]\\s]+)",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "td:nth-child(7)",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "month",
        "name": "月榜",
        "url": "https://www.17k.com/top/refactor/top100/{{rank}}_top_100_pc.html",
        "heatLabel": "",
        "note": "本月 · 前 100 名 · 第 30 名后的长书名带省略号",
        "pages": 0,
        "params": [
          {
            "key": "rank",
            "label": "榜单",
            "options": [
              {
                "label": "畅销榜",
                "value": "01_subscribe/01_subscribe_"
              },
              {
                "label": "推荐票榜",
                "value": "14_recommend/14_recommend"
              },
              {
                "label": "人气榜",
                "value": "18_popularityListScore/18_popularityListScore"
              },
              {
                "label": "礼物榜",
                "value": "16_gift/16_gift"
              },
              {
                "label": "收藏榜",
                "value": "10_bookshelf/10_bookshelf"
              },
              {
                "label": "完本榜",
                "value": "18_popularityListScore/18_popularityListScore_finishBook"
              },
              {
                "label": "免费榜",
                "value": "06_vipclick/06_click_freeBook"
              },
              {
                "label": "新作品点击榜",
                "value": "06_vipclick/06_vipclick_new"
              },
              {
                "label": "新作品订阅榜",
                "value": "01_subscribe/01_subscribe_newBook"
              },
              {
                "label": "新人作品点击榜",
                "value": "06_vipclick/06_vipclick_newUser_new"
              },
              {
                "label": "新人作品订阅榜",
                "value": "01_subscribe/01_subscribe_newUser_newBook"
              },
              {
                "label": "新人推荐票榜",
                "value": "14_recommend/14_recommend_newUser"
              },
              {
                "label": "作品点击榜",
                "value": "06_vipclick/06_vipclick_serialWithLong"
              },
              {
                "label": "男生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_man"
              },
              {
                "label": "女生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_mm"
              },
              {
                "label": "潜力作品榜",
                "value": "06_vipclick/06_vipclick_noSign"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "div.Title1 + div.TYPE + div.TYPE > div.BOX:first-child",
          "item": "tr",
          "name": "td:nth-child(3) a",
          "link": "td:nth-child(3) a@href",
          "author": "td:nth-child(6) a",
          "category": "td:nth-child(2)##([^\\[\\]\\s]+)",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "td:nth-child(7)",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "total",
        "name": "总榜",
        "url": "https://www.17k.com/top/refactor/top100/{{rank}}_top_100_pc.html",
        "heatLabel": "",
        "note": "历史累计 · 前 100 名 · 第 30 名后的长书名带省略号",
        "pages": 0,
        "params": [
          {
            "key": "rank",
            "label": "榜单",
            "options": [
              {
                "label": "畅销榜",
                "value": "01_subscribe/01_subscribe_"
              },
              {
                "label": "推荐票榜",
                "value": "14_recommend/14_recommend"
              },
              {
                "label": "人气榜",
                "value": "18_popularityListScore/18_popularityListScore"
              },
              {
                "label": "礼物榜",
                "value": "16_gift/16_gift"
              },
              {
                "label": "收藏榜",
                "value": "10_bookshelf/10_bookshelf"
              },
              {
                "label": "完本榜",
                "value": "18_popularityListScore/18_popularityListScore_finishBook"
              },
              {
                "label": "免费榜",
                "value": "06_vipclick/06_click_freeBook"
              },
              {
                "label": "新作品点击榜",
                "value": "06_vipclick/06_vipclick_new"
              },
              {
                "label": "新作品订阅榜",
                "value": "01_subscribe/01_subscribe_newBook"
              },
              {
                "label": "新人作品点击榜",
                "value": "06_vipclick/06_vipclick_newUser_new"
              },
              {
                "label": "新人作品订阅榜",
                "value": "01_subscribe/01_subscribe_newUser_newBook"
              },
              {
                "label": "新人推荐票榜",
                "value": "14_recommend/14_recommend_newUser"
              },
              {
                "label": "作品点击榜",
                "value": "06_vipclick/06_vipclick_serialWithLong"
              },
              {
                "label": "男生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_man"
              },
              {
                "label": "女生作品榜",
                "value": "06_vipclick/06_vipclick_cnl_mm"
              },
              {
                "label": "潜力作品榜",
                "value": "06_vipclick/06_vipclick_noSign"
              }
            ]
          }
        ],
        "format": "html",
        "item": {
          "scope": "div.Title1 + div.TYPE + div.TYPE + div.TYPE > div.BOX:first-child",
          "item": "tr",
          "name": "td:nth-child(3) a",
          "link": "td:nth-child(3) a@href",
          "author": "td:nth-child(6) a",
          "category": "td:nth-child(2)##([^\\[\\]\\s]+)",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "td:nth-child(7)",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      }
    ]
  },
  {
    "sourceKey": "ciweimao",
    "name": "刺猬猫",
    "site": "刺猬猫阅读",
    "baseUrl": "https://www.ciweimao.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "ol.rank-book-list > li",
      "name": "h3.tit a",
      "link": "h3.tit a@href",
      "author": ".cnt a[href*=\"/reader/\"]",
      "category": "",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "",
      "intro": "p.desc",
      "heat": "",
      "cover": "a.cover img@data-original"
    },
    "detail": {
      "url": "",
      "name": "",
      "author": "",
      "category": ".breadcrumb a[href*=\"/book_list/\"]",
      "sub": "",
      "tags": ".book-info .label-box .label",
      "words": ".book-grade##总字数[：:]\\s*([\\d,.]+\\s*万?)",
      "status": ".book-info .update-state",
      "intro": "",
      "heat": "",
      "cover": "",
      "limit": 30
    },
    "logo": "https://www.ciweimao.com/resources/image/icon/CiWeiMao_Icon_32_R.png",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "yp",
        "name": "月票榜",
        "url": "https://www.ciweimao.com/rank-index/yp-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "newbook",
        "name": "新书榜",
        "url": "https://www.ciweimao.com/rank-index/yp_new-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "新书月票 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "月榜",
                "value": "month"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "buy",
        "name": "订阅榜",
        "url": "https://www.ciweimao.com/rank-index/buy-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "click",
        "name": "点击榜",
        "url": "https://www.ciweimao.com/rank-index/no-vip-click-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "favor",
        "name": "收藏榜",
        "url": "https://www.ciweimao.com/rank-index/favor-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "recommend",
        "name": "推荐榜",
        "url": "https://www.ciweimao.com/rank-index/recommend-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "tsukkomi",
        "name": "吐槽榜",
        "url": "https://www.ciweimao.com/rank-index/tsukkomi-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "blade",
        "name": "刀片榜",
        "url": "https://www.ciweimao.com/rank-index/blade-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "update",
        "name": "更新榜",
        "url": "https://www.ciweimao.com/rank-index/get-update-most-{{period}}/{{page}}",
        "heatLabel": "",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "period",
            "label": "周期",
            "options": [
              {
                "label": "周榜",
                "value": "week"
              },
              {
                "label": "月榜",
                "value": "month"
              },
              {
                "label": "总榜",
                "value": "total"
              }
            ]
          }
        ],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "faloo",
    "name": "飞卢",
    "site": "飞卢小说网",
    "baseUrl": "https://b.faloo.com/",
    "ua": "desktop",
    "charset": "gb18030",
    "item": {
      "scope": "#BookContent",
      "item": "div.TwoBox02_02",
      "name": ".TwoBox02_08 h1 a",
      "link": ".TwoBox02_08 h1 a@href",
      "author": ".TwoBox02_09 a[href*=\"t=2\"]",
      "category": ".fontSize14andHui a",
      "sub": "",
      "tags": "",
      "words": ".fontSize14andHui##\\|\\s*字数[：:]\\s*([\\d.]+\\s*万?)",
      "status": "",
      "intro": ".TwoBox02_06 a",
      "heat": ".fontSize14andHui##\\|[^|：:]+[：:]\\s*([\\d.]+\\s*万?)\\s*\\|\\s*字数",
      "cover": ".TwoBox02_03 img@data-original"
    },
    "detail": null,
    "logo": "https://b.faloo.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "yuepiao",
        "name": "月票榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_3_15_{{page}}.html",
        "heatLabel": "月票",
        "note": "VIP 作品 · 前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "newpk",
        "name": "新书PK榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_0_66_{{page}}.html",
        "heatLabel": "指数",
        "note": "新书 · 前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "click",
        "name": "点击榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_0_{{sort}}_{{page}}.html",
        "heatLabel": "点击",
        "note": "前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          },
          {
            "key": "sort",
            "label": "周期",
            "options": [
              {
                "label": "月点击",
                "value": "2"
              },
              {
                "label": "总点击",
                "value": "3"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "reward",
        "name": "打赏榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_3_{{sort}}_{{page}}.html",
        "heatLabel": "打赏",
        "note": "VIP 作品 · 前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          },
          {
            "key": "sort",
            "label": "周期",
            "options": [
              {
                "label": "周打赏",
                "value": "13"
              },
              {
                "label": "月打赏",
                "value": "17"
              },
              {
                "label": "总打赏",
                "value": "18"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "flower",
        "name": "鲜花榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_0_{{sort}}_{{page}}.html",
        "heatLabel": "鲜花",
        "note": "前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          },
          {
            "key": "sort",
            "label": "周期",
            "options": [
              {
                "label": "周鲜花",
                "value": "4"
              },
              {
                "label": "月鲜花",
                "value": "5"
              },
              {
                "label": "总鲜花",
                "value": "6"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "collect",
        "name": "收藏榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_0_{{sort}}_{{page}}.html",
        "heatLabel": "",
        "note": "前 60 名 · 网页上不显示收藏数",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          },
          {
            "key": "sort",
            "label": "周期",
            "options": [
              {
                "label": "周收藏",
                "value": "7"
              },
              {
                "label": "月收藏",
                "value": "8"
              },
              {
                "label": "总收藏",
                "value": "9"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "urge",
        "name": "催更榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_0_19_{{page}}.html",
        "heatLabel": "催更",
        "note": "按昨日催更 · 前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "finished",
        "name": "完本榜",
        "url": "https://b.faloo.com/y_{{cat}}_0_0_0_2_{{sort}}_{{page}}.html",
        "heatLabel": "点击",
        "note": "已完本 · 按点击 · 前 60 名",
        "pages": 2,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "同人小说",
                "value": "44"
              },
              {
                "label": "玄幻奇幻",
                "value": "1"
              },
              {
                "label": "武侠仙侠",
                "value": "6"
              },
              {
                "label": "都市言情",
                "value": "4"
              },
              {
                "label": "军事历史",
                "value": "3"
              },
              {
                "label": "科幻网游",
                "value": "2"
              },
              {
                "label": "恐怖灵异",
                "value": "5"
              },
              {
                "label": "青春校园",
                "value": "7"
              },
              {
                "label": "轻小说",
                "value": "97"
              },
              {
                "label": "女生小说",
                "value": "54"
              }
            ]
          },
          {
            "key": "sort",
            "label": "周期",
            "options": [
              {
                "label": "月点击",
                "value": "2"
              },
              {
                "label": "总点击",
                "value": "3"
              }
            ]
          }
        ],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "tadu",
    "name": "塔读",
    "site": "塔读文学",
    "baseUrl": "https://www.tadu.com/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "div.classify_book div.booklist",
      "name": ".bookname_name",
      "link": ".bookname a@href",
      "author": ".booknick##^\\s*([^·]+?)\\s*·",
      "category": ".booknick##·\\s*([^·]+?)\\s*·",
      "sub": "",
      "tags": "",
      "words": ".booknick##([\\d.]+\\s*万?)字",
      "status": "",
      "intro": ".bookdes",
      "heat": ".booknick##·\\s*[^·\\d]*([\\d.]+\\s*万?)[^·字]*$",
      "cover": ".bookimg img@data-src"
    },
    "detail": null,
    "logo": "https://www.tadu.com/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "male-hot",
        "name": "男频人气榜",
        "url": "https://www.tadu.com/book/rank/list/0-hour72-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "日人气",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "东方玄幻",
                "value": "99"
              },
              {
                "label": "现代都市",
                "value": "103"
              },
              {
                "label": "脑洞创意",
                "value": "135"
              },
              {
                "label": "历史架空",
                "value": "108"
              },
              {
                "label": "军事战争",
                "value": "113"
              },
              {
                "label": "游戏竞技",
                "value": "112"
              },
              {
                "label": "武侠仙侠",
                "value": "109"
              },
              {
                "label": "科幻末世",
                "value": "111"
              },
              {
                "label": "灵异悬疑",
                "value": "128"
              },
              {
                "label": "西方奇幻",
                "value": "107"
              },
              {
                "label": "短篇小说",
                "value": "281"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "male-new",
        "name": "男频新书榜",
        "url": "https://www.tadu.com/book/rank/list/0-potential-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "日人气",
        "note": "新书 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "东方玄幻",
                "value": "99"
              },
              {
                "label": "现代都市",
                "value": "103"
              },
              {
                "label": "脑洞创意",
                "value": "135"
              },
              {
                "label": "历史架空",
                "value": "108"
              },
              {
                "label": "军事战争",
                "value": "113"
              },
              {
                "label": "游戏竞技",
                "value": "112"
              },
              {
                "label": "武侠仙侠",
                "value": "109"
              },
              {
                "label": "科幻末世",
                "value": "111"
              },
              {
                "label": "灵异悬疑",
                "value": "128"
              },
              {
                "label": "西方奇幻",
                "value": "107"
              },
              {
                "label": "短篇小说",
                "value": "281"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "male-votes",
        "name": "男频银票榜",
        "url": "https://www.tadu.com/book/rank/list/0-votes-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "银票",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "东方玄幻",
                "value": "99"
              },
              {
                "label": "现代都市",
                "value": "103"
              },
              {
                "label": "脑洞创意",
                "value": "135"
              },
              {
                "label": "历史架空",
                "value": "108"
              },
              {
                "label": "军事战争",
                "value": "113"
              },
              {
                "label": "游戏竞技",
                "value": "112"
              },
              {
                "label": "武侠仙侠",
                "value": "109"
              },
              {
                "label": "科幻末世",
                "value": "111"
              },
              {
                "label": "灵异悬疑",
                "value": "128"
              },
              {
                "label": "西方奇幻",
                "value": "107"
              },
              {
                "label": "短篇小说",
                "value": "281"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "male-interactive",
        "name": "男频互动榜",
        "url": "https://www.tadu.com/book/rank/list/0-interactive-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "互动",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "东方玄幻",
                "value": "99"
              },
              {
                "label": "现代都市",
                "value": "103"
              },
              {
                "label": "脑洞创意",
                "value": "135"
              },
              {
                "label": "历史架空",
                "value": "108"
              },
              {
                "label": "军事战争",
                "value": "113"
              },
              {
                "label": "游戏竞技",
                "value": "112"
              },
              {
                "label": "武侠仙侠",
                "value": "109"
              },
              {
                "label": "科幻末世",
                "value": "111"
              },
              {
                "label": "灵异悬疑",
                "value": "128"
              },
              {
                "label": "西方奇幻",
                "value": "107"
              },
              {
                "label": "短篇小说",
                "value": "281"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "male-end",
        "name": "男频完本榜",
        "url": "https://www.tadu.com/book/rank/list/0-wholebook-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "",
        "note": "已完本 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "东方玄幻",
                "value": "99"
              },
              {
                "label": "现代都市",
                "value": "103"
              },
              {
                "label": "脑洞创意",
                "value": "135"
              },
              {
                "label": "历史架空",
                "value": "108"
              },
              {
                "label": "军事战争",
                "value": "113"
              },
              {
                "label": "游戏竞技",
                "value": "112"
              },
              {
                "label": "武侠仙侠",
                "value": "109"
              },
              {
                "label": "科幻末世",
                "value": "111"
              },
              {
                "label": "灵异悬疑",
                "value": "128"
              },
              {
                "label": "西方奇幻",
                "value": "107"
              },
              {
                "label": "短篇小说",
                "value": "281"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "female-hot",
        "name": "女频人气榜",
        "url": "https://www.tadu.com/book/rank/list/3-hour72-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "日人气",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "古代言情",
                "value": "129"
              },
              {
                "label": "幻想言情",
                "value": "133"
              },
              {
                "label": "现代言情",
                "value": "104"
              },
              {
                "label": "浪漫青春",
                "value": "105"
              },
              {
                "label": "悬疑小说",
                "value": "288"
              },
              {
                "label": "短篇小说",
                "value": "291"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "female-new",
        "name": "女频新书榜",
        "url": "https://www.tadu.com/book/rank/list/3-potential-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "日人气",
        "note": "新书 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "古代言情",
                "value": "129"
              },
              {
                "label": "幻想言情",
                "value": "133"
              },
              {
                "label": "现代言情",
                "value": "104"
              },
              {
                "label": "浪漫青春",
                "value": "105"
              },
              {
                "label": "悬疑小说",
                "value": "288"
              },
              {
                "label": "短篇小说",
                "value": "291"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "female-votes",
        "name": "女频银票榜",
        "url": "https://www.tadu.com/book/rank/list/3-votes-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "银票",
        "note": "前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "古代言情",
                "value": "129"
              },
              {
                "label": "幻想言情",
                "value": "133"
              },
              {
                "label": "现代言情",
                "value": "104"
              },
              {
                "label": "浪漫青春",
                "value": "105"
              },
              {
                "label": "悬疑小说",
                "value": "288"
              },
              {
                "label": "短篇小说",
                "value": "291"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "female-end",
        "name": "女频完本榜",
        "url": "https://www.tadu.com/book/rank/list/3-wholebook-{{cat}}-{{len}}-{{page}}",
        "heatLabel": "",
        "note": "已完本 · 前 30 名",
        "pages": 3,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "古代言情",
                "value": "129"
              },
              {
                "label": "幻想言情",
                "value": "133"
              },
              {
                "label": "现代言情",
                "value": "104"
              },
              {
                "label": "浪漫青春",
                "value": "105"
              },
              {
                "label": "悬疑小说",
                "value": "288"
              },
              {
                "label": "短篇小说",
                "value": "291"
              }
            ]
          },
          {
            "key": "len",
            "label": "字数",
            "options": [
              {
                "label": "不限",
                "value": "0"
              },
              {
                "label": "100万字以下",
                "value": "11"
              },
              {
                "label": "200万字以下",
                "value": "12"
              }
            ]
          }
        ],
        "format": "html"
      }
    ]
  },
  {
    "sourceKey": "shbook",
    "name": "山海书盟",
    "site": "山海书盟",
    "baseUrl": "https://shbook.top/",
    "ua": "desktop",
    "charset": "utf-8",
    "item": {
      "scope": "ul[type=size]",
      "item": "li",
      "name": "a@title",
      "link": "a@href",
      "author": "",
      "category": "",
      "sub": "",
      "tags": "",
      "words": "",
      "status": "",
      "intro": "",
      "heat": "",
      "cover": ""
    },
    "detail": {
      "url": "",
      "name": "meta[property='og:novel:book_title']@content",
      "author": "meta[property='og:novel:author']@content",
      "category": "meta[property='og:novel:category']@content",
      "sub": "",
      "tags": ".contentxx a[href^='/tags/']:not([href='/tags/']):not([title*='编辑'])",
      "words": "",
      "status": "meta[property='og:novel:status']@content",
      "intro": "#intro",
      "heat": "meta[property='og:novel:visits_cnt']@content",
      "cover": "meta[property='og:image']@content",
      "limit": 0
    },
    "logo": "https://shbook.top/favicon.ico",
    "version": 1,
    "fontPage": "",
    "lists": [
      {
        "id": "hot",
        "name": "热门榜",
        "url": "https://shbook.top/{{cat}}",
        "heatLabel": "点击",
        "note": "按点击 · 前 10 名 · 点击是累计数",
        "pages": 0,
        "params": [
          {
            "key": "cat",
            "label": "分类",
            "options": [
              {
                "label": "全站",
                "value": "shuku/"
              },
              {
                "label": "历史·军事",
                "value": "qihuan.html"
              },
              {
                "label": "玄幻·奇幻",
                "value": "wuxia.html"
              },
              {
                "label": "文学·短篇",
                "value": "dushi.html"
              },
              {
                "label": "都市·游戏",
                "value": "lishi.html"
              },
              {
                "label": "科幻·悬疑",
                "value": "youxi.html"
              },
              {
                "label": "仙侠·武侠",
                "value": "kehuan.html"
              },
              {
                "label": "女频·现言",
                "value": "nupin.html"
              },
              {
                "label": "耽美·纯爱",
                "value": "danmei.html"
              },
              {
                "label": "女频·古言",
                "value": "huanxiang.html"
              }
            ]
          }
        ],
        "format": "html"
      },
      {
        "id": "collect",
        "name": "收藏榜",
        "url": "https://shbook.top/wap/paihang/",
        "heatLabel": "点击",
        "note": "按收藏 · 前 8 名 · 热度一栏是累计点击",
        "pages": 0,
        "params": [],
        "format": "html",
        "item": {
          "scope": ".home-nav + .novel + .novel",
          "item": "ol li",
          "name": "a@title",
          "link": "a@href##^/wap(/.+)$",
          "author": "",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": ""
        }
      },
      {
        "id": "end",
        "name": "完本书目",
        "url": "https://shbook.top/quanben/{{page}}/",
        "heatLabel": "点击",
        "note": "已完本 · 站点自己的顺序，不按点击也不按更新时间 · 每页 43 本",
        "pages": 2,
        "params": [],
        "format": "html",
        "item": {
          "scope": "",
          "item": "ul.ul_m_list li.item-cover",
          "name": "a@title",
          "link": "a@href",
          "author": "",
          "category": "",
          "sub": "",
          "tags": "",
          "words": "",
          "status": "",
          "intro": "",
          "heat": "",
          "cover": "img@crs"
        }
      }
    ]
  },
  {
    "sourceKey": "zhihu-yanyan",
    "name": "盐言",
    "site": "知乎盐言故事",
    "baseUrl": "https://story.zhihu.com/vip-ranking",
    "ua": "mobile",
    "charset": "utf-8",
    "item": {
      "scope": "",
      "item": "data",
      "name": "title",
      "link": "url##^(.*?)(?:[?&]transmission=.*)?$",
      "author": "author_text",
      "category": "labels.0",
      "sub": "labels.1",
      "tags": "labels.*",
      "words": "",
      "status": "{{type}}{{finish_status}}",
      "intro": "content_abstract",
      "heat": "interaction_text##([0-9.]+\\s*[万亿]?)",
      "cover": "tab_artwork",
      "statusMap": {
        "Section": "完结",
        "Well": "连载",
        "Well完结": "完结"
      }
    },
    "detail": null,
    "logo": "https://zhihu-live.zhimg.com/namespace_1001/static/20230327/af0662eed90c3165a9f821ef52ed91b8.ico",
    "version": 2,
    "fontPage": "",
    "lists": [
      {
        "id": "hot",
        "name": "热度榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=hot",
        "heatLabel": "热度",
        "note": "按热度 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "虐恋",
                "value": "32"
              },
              {
                "label": "甜宠",
                "value": "31"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "校园",
                "value": "41"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "重生",
                "value": "48"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "hot-search",
        "name": "热搜榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type=female&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=hot_search",
        "heatLabel": "热搜值",
        "note": "按热搜值 · 男女频同一份 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "古言",
                "value": "15"
              },
              {
                "label": "恐怖惊悚",
                "value": "20"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "salt",
        "name": "盐气榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=salt_soda",
        "heatLabel": "盐气值",
        "note": "读者投票 · 每日 12 点前更新 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "虐恋",
                "value": "32"
              },
              {
                "label": "甜宠",
                "value": "31"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "大女主",
                "value": "15"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "new",
        "name": "新书榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=new_book",
        "heatLabel": "潜力",
        "note": "新书 · 按潜力值 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "家庭",
                "value": "40"
              },
              {
                "label": "复仇",
                "value": "46"
              },
              {
                "label": "恐怖",
                "value": "4"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "病娇",
                "value": "18"
              },
              {
                "label": "娱乐圈",
                "value": "43"
              },
              {
                "label": "沙雕文",
                "value": "44"
              },
              {
                "label": "重生",
                "value": "48"
              },
              {
                "label": "校园",
                "value": "41"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "potential",
        "name": "潜力榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type=female&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=potential",
        "heatLabel": "潜力",
        "note": "只有女频 · 按潜力值 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "家庭",
                "value": "40"
              },
              {
                "label": "复仇",
                "value": "46"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "病娇",
                "value": "18"
              },
              {
                "label": "沙雕文",
                "value": "44"
              },
              {
                "label": "重生",
                "value": "48"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "reputation",
        "name": "口碑榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=reputation",
        "heatLabel": "赞",
        "note": "按近期新增点赞与好评排 · 显示的是累计赞 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "家庭",
                "value": "40"
              },
              {
                "label": "复仇",
                "value": "46"
              },
              {
                "label": "恐怖",
                "value": "4"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "病娇",
                "value": "18"
              },
              {
                "label": "娱乐圈",
                "value": "43"
              },
              {
                "label": "沙雕文",
                "value": "44"
              },
              {
                "label": "重生",
                "value": "48"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "interactive",
        "name": "互动榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=interactive",
        "heatLabel": "互动",
        "note": "按互动量 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "虐恋",
                "value": "32"
              },
              {
                "label": "甜宠",
                "value": "31"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "校园",
                "value": "41"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "重生",
                "value": "48"
              },
              {
                "label": "家庭",
                "value": "40"
              },
              {
                "label": "复仇",
                "value": "46"
              },
              {
                "label": "恐怖",
                "value": "4"
              },
              {
                "label": "病娇",
                "value": "18"
              },
              {
                "label": "娱乐圈",
                "value": "43"
              },
              {
                "label": "沙雕文",
                "value": "44"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      },
      {
        "id": "long",
        "name": "长篇榜",
        "url": "https://www.zhihu.com/api/vip/km-indep-home-comm/billboard/list?channel_type={{channel}}&filter_key={{filter}}&limit=50&offset={{offset}}&tab_type=well",
        "heatLabel": "热度",
        "note": "中长篇 · 带连载 / 完结 · 最多 100 名（不登录看不全）",
        "pages": 2,
        "params": [
          {
            "key": "filter",
            "label": "分类",
            "options": [
              {
                "label": "全部",
                "value": "0"
              },
              {
                "label": "言情",
                "value": "1"
              },
              {
                "label": "虐恋",
                "value": "32"
              },
              {
                "label": "甜宠",
                "value": "31"
              },
              {
                "label": "现实情感",
                "value": "2"
              },
              {
                "label": "悬疑",
                "value": "3"
              },
              {
                "label": "爽文",
                "value": "45"
              },
              {
                "label": "脑洞",
                "value": "12"
              },
              {
                "label": "大女主",
                "value": "15"
              },
              {
                "label": "校园",
                "value": "41"
              },
              {
                "label": "追妻火葬场",
                "value": "36"
              },
              {
                "label": "重生",
                "value": "48"
              }
            ]
          },
          {
            "key": "channel",
            "label": "频道",
            "options": [
              {
                "label": "女频",
                "value": "female"
              },
              {
                "label": "男频",
                "value": "male"
              }
            ]
          }
        ],
        "format": "json",
        "pageSize": 50
      }
    ]
  }
];

export const RANK_RULE_SEED_VERSION = 3;
