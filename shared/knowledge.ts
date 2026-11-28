import { categoryNames, type CategoryName } from './training.js';
import { fingerprint, type Citation } from './learning-domain.js';
import { knowledgeGuides } from './knowledge-guides.js';

/** 难度五档，分值带对应 Codeforces 题目典型难度区间。 */
export const difficultyTiers = [
  { level: 1, name: '入门', band: '≤1200' },
  { level: 2, name: '基础', band: '1200-1500' },
  { level: 3, name: '进阶', band: '1500-1900' },
  { level: 4, name: '高级', band: '1900-2300' },
  { level: 5, name: '专家', band: '2300+' },
] as const;
export type DifficultyTier = (typeof difficultyTiers)[number];

export interface KnowledgeCard {
  id: string;
  title: string;
  category: CategoryName;
  aliases: string[];
  tags: string[];
  prerequisites: string[];
  /** 难度档位 1-5，对应 difficultyTiers。 */
  difficulty: number;
  summary: string;
  content: string;
}
/** 元组：id, 标题, 领域序号, 别名, CF 标签, 先修, 难度, 摘要 */
const entries: [string, string, number, string[], string[], string[], number, string][] = [
  [
    'simulation',
    '实现与模拟',
    0,
    ['implementation', '模拟', '边界', '溢出'],
    ['implementation', 'brute force'],
    [],
    1,
    '按题意维护状态，明确循环不变量与下标范围。复杂度取决于操作次数；避免每轮全量扫描。检查空集合、单元素、最大值、整型溢出与多测状态清理。',
  ],
  [
    'prefix-sum',
    '前缀和与差分',
    0,
    ['前缀和', '差分', 'prefix sum', '区间加'],
    ['prefix sums'],
    ['simulation'],
    1,
    '前缀和把区间求和降到 O(1)，差分把区间修改降到 O(1)，两者配套处理「多次区间改、多次区间问」。注意下标偏移与还原方向；二维情形按容斥展开。',
  ],
  [
    'sorting',
    '排序与离散化',
    0,
    ['排序', '离散化', 'sortings', '去重'],
    ['sortings'],
    ['simulation'],
    1,
    '排序把无序问题变成有序扫描，离散化把大值域压到下标。比较函数必须满足严格弱序，相等元素的次序要显式决定；离散化先排序去重再二分映射。',
  ],
  [
    'two-pointers',
    '双指针',
    0,
    ['two pointers', '滑动窗口'],
    ['two pointers'],
    ['simulation', 'binary-search'],
    2,
    '适用于区间端点移动具有单调性的场景。两端点各移动至多 n 次时 O(n)，维护状态占 O(1) 或 O(n) 空间。先证明窗口合法性随端点移动的变化，负数可能破坏和的单调性。',
  ],
  [
    'greedy',
    '贪心与构造',
    1,
    ['greedy', 'constructive algorithms', '交换论证'],
    ['greedy', 'constructive algorithms'],
    ['binary-search', 'string'],
    2,
    '证明局部决策可交换成最优解，或证明构造满足所有约束。排序常见 O(n log n)，线性决策 O(n)。不能仅凭样例确认贪心；用小规模穷举寻找反例，检查相等元素与排序次序。',
  ],
  [
    'number-theory',
    '数论',
    2,
    ['math', 'number theory', 'gcd', '模运算'],
    ['math', 'number theory'],
    ['simulation'],
    2,
    '整除、最大公约数与同余约束可转化数学问题。欧几里得算法 O(log min(a,b))；筛法 O(n log log n)。注意 0、负数取模、乘法溢出及模逆元存在条件。',
  ],
  [
    'combinatorics',
    '组合计数',
    2,
    ['combinatorics', '组合数', '容斥'],
    ['combinatorics'],
    ['number-theory', 'search'],
    3,
    '先明确计数对象及是否有序，避免重复或遗漏。阶乘预处理 O(n)，组合数查询 O(1)（满足模逆条件时）。容斥常需 O(2^k)。注意边界 C(n,0)、非法下标与非质数模数。',
  ],
  [
    'binary-search',
    '二分答案',
    3,
    ['binary search', '二分', '单调谓词'],
    ['binary search'],
    ['simulation'],
    2,
    '将最优化转为单调可行性判断。复杂度 O(check × log 范围)，空间取决于 check。先证明单调性，明确左右端点含义；检查全可行、全不可行与中点溢出。',
  ],
  [
    'segment-tree',
    '线段树',
    3,
    ['segment tree', '懒标记', '区间查询'],
    ['data structures', 'segment tree'],
    ['dp', 'divide-conquer'],
    3,
    '维护可合并的区间信息，单点更新与区间查询常为 O(log n)，空间 O(n)。懒标记必须定义组合顺序和对区间值的作用，注意区间长度、空区间及初始化单位元。',
  ],
  [
    'monotonic-stack',
    '单调栈与队列',
    3,
    ['单调栈', '单调队列', 'monotonic stack', '滑动最值'],
    ['data structures'],
    ['two-pointers', 'prefix-sum'],
    2,
    '维护栈内单调性，把「下一个更大元素」类问题降到均摊 O(1)。单调队列维护滑动窗口最值。出栈顺序即答案顺序；相等元素的取舍方向要预先定死。',
  ],
  [
    'sparse-table',
    'ST 表与 RMQ',
    3,
    ['ST表', '倍增', 'RMQ', '区间最值', 'sparse table'],
    ['data structures'],
    ['prefix-sum', 'binary-search'],
    2,
    '倍增预处理 2^k 层区间信息，静态区间最值查询 O(1)，空间 O(n log n)。仅适用于可重复贡献的运算（max/min/gcd）；带修改要换线段树或树状数组。',
  ],
  [
    'heap',
    '堆与优先队列',
    3,
    ['堆', '优先队列', 'heap', '堆排序'],
    ['data structures'],
    ['sorting', 'greedy'],
    2,
    '堆以 O(log n) 完成插入与取最值，适合动态「每次取当前最优」。懒删除用标记数组，双堆对顶求中位数；比较器与堆序方向相反是高频错误。',
  ],
  [
    'dsu',
    '并查集',
    4,
    ['dsu', '连通性', 'union find'],
    ['dsu'],
    ['simulation'],
    2,
    '用于动态合并集合与连通性判断。路径压缩与按秩合并摊还 O(α(n))，空间 O(n)。不能直接处理删除边；带权关系与可回滚并查集需单独维护不变量。',
  ],
  [
    'shortest-path',
    '最短路',
    4,
    ['graphs', 'shortest paths', 'Dijkstra', 'BFS'],
    ['graphs', 'shortest paths'],
    ['tree', 'binary-search'],
    3,
    '无权图 BFS O(V+E)，非负权图堆优化 Dijkstra O((V+E) log V)，空间 O(V+E)。检查不可达、重边和距离溢出；负权边不能直接使用 Dijkstra。',
  ],
  [
    'tree',
    '树与遍历',
    4,
    ['trees', 'DFS', '树形结构'],
    ['trees'],
    ['dsu', 'search'],
    3,
    '树遍历通常 O(n)，空间 O(n)。明确父子方向、根节点和子树边界，深链递归可能栈溢出。树形 DP 需定义状态以及子树合并顺序。',
  ],
  [
    'dp',
    '动态规划',
    5,
    ['dp', '状态转移', '背包'],
    ['dp'],
    ['greedy', 'search', 'combinatorics'],
    3,
    '定义状态含义、初值、转移与计算顺序。复杂度等于状态数乘转移开销，空间取决于保存状态。检查不可达状态、重复使用元素和滚动数组更新方向；优化前先验证朴素转移。',
  ],
  [
    'knapsack',
    '背包 DP',
    5,
    ['背包', '01背包', '完全背包', '分组背包'],
    ['dp'],
    ['dp'],
    2,
    '容量维一维化是核心：01 背包倒序容量、完全背包正序容量，组内互斥则外层物品内层容量。先写二维再压一维；「恰好装满」与「不超过」初值不同。',
  ],
  [
    'interval-dp',
    '区间 DP',
    5,
    ['区间DP', '石子合并', '区间合并'],
    ['dp'],
    ['dp'],
    3,
    '按区间长度从小到大枚举，状态 f(l,r) 由更短的子区间合并。断点枚举使总复杂度 O(n³)。环状问题倍长成链；注意只剩一个元素时的边界值。',
  ],
  [
    'digit-dp',
    '数位 DP',
    5,
    ['数位DP', '数字计数', '数位统计'],
    ['dp'],
    ['dp'],
    3,
    '逐位填数统计 [0,n] 内满足性质的数，状态记「位数 + 已受上界限制 + 其他计数维度」。按上界紧/自由分叉；前导零是否计入要单独决定。',
  ],
  [
    'tree-dp',
    '树形 DP',
    5,
    ['树形DP', '树上DP', '子树合并'],
    ['dp', 'trees'],
    ['dp', 'tree'],
    3,
    '以子树为阶段自底向上合并，状态常记「节点 + 子树内已选数量/颜色」。树上有依赖的背包用「左儿子右兄弟」或逐子树合并。换根 DP 需两遍 DFS 并处理回撤。',
  ],
  [
    'bitmask',
    '状压 DP 与位运算',
    5,
    ['状压', '位运算', 'bitmask', '子集枚举'],
    ['bitmasks', 'dp'],
    ['dp'],
    3,
    '把小集合（≤20 元素）压成整数状态，按位枚举转移。位运算优先级低于比较符，务必加括号；枚举子集用 s=(s-1)&m，含 2^n 与 3^n 两类复杂度。',
  ],
  [
    'slope-dp',
    '斜率优化与决策单调',
    5,
    ['斜率优化', '决策单调性', '四边形不等式', '李超'],
    ['dp'],
    ['dp', 'monotonic-stack'],
    4,
    '转移形如 f[i]=min(f[j]+w(j,i)) 时，用单调队列/凸壳把每步找 j 从 O(n) 降到 O(1)。先证明 w 满足四边形不等式或斜率单调；分治优化与李超线段树处理不单调情形。',
  ],
  [
    'probability',
    '概率与期望',
    2,
    ['概率', '期望', '随机', '马尔可夫'],
    ['probabilities'],
    ['dp', 'combinatorics'],
    4,
    '期望的线性性允许拆贡献：对每个元素求「被统计到的概率 × 权值」。倒推或解方程求期望，环状依赖用高斯消元。期望 DP 常定义「剩余步数的期望」而非「已走」。',
  ],
  [
    'matrices',
    '矩阵与快速幂',
    2,
    ['矩阵快速幂', '矩阵乘法', '快速幂', '线性递推'],
    ['matrices'],
    ['number-theory', 'dp'],
    3,
    '把线性递推写成矩阵幂，O(k³ log n) 求第 n 项；快速幂处理模乘下溢。单位元是单位矩阵；递推阶数决定矩阵大小，注意 n 很小时直接递推更快。',
  ],
  [
    'game',
    '博弈论',
    2,
    ['博弈', 'Nim', 'SG函数', '必胜态'],
    ['games'],
    ['dp', 'search'],
    3,
    '确定性二人游戏常用必胜/必败态分析：能走到必败态的位置是必胜态。Nim 和为零先手必败；SG 定理把子游戏异或合并。转移成环时需拓扑序或判平局。',
  ],
  [
    'geometry',
    '计算几何',
    2,
    ['几何', '叉积', '凸包', '旋转卡壳'],
    ['geometry'],
    ['sorting', 'binary-search', 'greedy'],
    5,
    '一切判断用叉积符号与点积比较，避免斜率和角度。误差控制：先用整数坐标，必要时相对误差比较。凸包 Andrew 算法 O(n log n)；注意共线点取舍与退化情形。',
  ],
  [
    'fft',
    'FFT 与卷积',
    2,
    ['FFT', 'NTT', '卷积', '多项式'],
    ['fft'],
    ['divide-conquer', 'number-theory'],
    5,
    '卷积即多项式乘法，FFT O(n log n)；NTT 用原根避免精度问题。长度取 2 的幂并补零；大数乘法、字符匹配都可转卷积。系数溢出与精度损失是主要坑。',
  ],
  [
    'graph-traversal',
    '拓扑排序与欧拉路',
    4,
    ['拓扑排序', '拓扑', '欧拉路', '入度', 'DAG'],
    ['graphs'],
    ['search', 'dsu'],
    2,
    'DAG 上拓扑序用入度队列 BFS（Kahn）或 DFS 后序，环检测即排序后计数不足。欧拉路要求连通且奇度点数 0 或 2，Hierholzer 算法用栈回溯，注意重边与自环。',
  ],
  [
    'mst',
    '最小生成树',
    4,
    ['MST', 'Kruskal', 'Prim', '生成树'],
    ['graphs'],
    ['greedy', 'dsu'],
    3,
    'Kruskal 排序边 + 并查集 O(m log m)，Prim 适合稠密图 O(n²)。最小生成树不唯一但边权和唯一；次小生成树、最小瓶颈路都建立在交换性质上。',
  ],
  [
    'scc',
    '强连通与缩点',
    4,
    ['强连通', '缩点', 'Tarjan', 'SCC'],
    ['graphs'],
    ['graph-traversal', 'search'],
    4,
    'Tarjan/Kosaraju 求 SCC 后缩点成 DAG，分量内点等价。经典应用：DAG 上 DP、半连通与 2-SAT。栈内标记、low 数组含义与缩点后的重边都要处理干净。',
  ],
  [
    'lca',
    '最近公共祖先',
    4,
    ['LCA', '树上倍增', '最近公共祖先', '路径查询'],
    ['trees'],
    ['tree', 'sparse-table'],
    3,
    '倍增预处理父链 2^k 表，查询 O(log n)；DFS 序 + 欧拉序 + ST 表也可 O(1)。树上路径问题（距离、边权最值）先拆到 LCA 再合并。深度与祖先表要同步更新。',
  ],
  [
    'matching',
    '二分图匹配',
    4,
    ['二分图', '匈牙利', '增广路', '匹配'],
    ['graph matchings'],
    ['graph-traversal', 'search'],
    4,
    '二分图判定用黑白染色。匈牙利算法找增广路 O(VE)，Dinic 跑二分图更快。点覆盖 = 最大匹配（König），独立集 = n - 最大匹配；带权匹配需 KM 或费用流。',
  ],
  [
    'twosat',
    '2-SAT',
    4,
    ['2-SAT', 'sat', '布尔方程'],
    ['2-sat'],
    ['scc'],
    4,
    '每个布尔变量拆成 x 与 ¬x 两个节点，「a 或 b」转成两条蕴含边。建图后求 SCC，同变量两点同分量则无解；按分量拓扑序取值即可构造方案。',
  ],
  [
    'string',
    '字符串匹配',
    6,
    ['strings', 'KMP', '前缀函数', '哈希'],
    ['strings', 'string hashing'],
    ['simulation'],
    2,
    'KMP 匹配 O(n+m)，前缀函数空间 O(m)。哈希查询常 O(1)，但存在碰撞。注意重叠匹配、空模式、字符编码和多测数组清理；不可将哈希相等视为严格证明。',
  ],
  [
    'hashing',
    '字符串哈希',
    6,
    ['哈希', '字符串哈希', 'hash', '滚动哈希'],
    ['hashing'],
    ['string'],
    2,
    '预处理前缀哈希与幂表，O(1) 比较任意子串；双模数降低碰撞概率。基准与模数选好，别用 0 做 OJ 可预测的哈希值；哈希相等是概率结论，关键结论配 KMP/SA 验证。',
  ],
  [
    'suffix-array',
    '后缀数组',
    6,
    ['后缀数组', '后缀排序', '后缀结构', 'height数组'],
    ['string suffix structures'],
    ['hashing', 'string'],
    4,
    '倍增或基数排序构造 O(n log n)，height 数组（LCP）配合 ST 表支持任意两后缀最长公共前缀。子串出现次数、不同子串总数都由 height 推出。注意排名与原下标的对应。',
  ],
  [
    'search',
    '搜索与剪枝',
    7,
    ['dfs and similar', '回溯', '搜索', 'brute force'],
    ['dfs and similar', 'brute force'],
    ['two-pointers', 'dsu'],
    3,
    '枚举解空间并通过可证明的条件剪枝。最坏复杂度通常指数级，深度和状态数决定空间。必须恢复回溯状态；剪枝不得排除正确解。小规模暴力可作对拍参考。',
  ],
  [
    'divide-conquer',
    '分治',
    7,
    ['divide and conquer', 'meet-in-the-middle', '折半搜索'],
    ['divide and conquer', 'meet-in-the-middle'],
    ['search', 'tree'],
    3,
    '将问题分解为独立子问题并合并，复杂度由递推式决定。折半搜索常 O(2^(n/2)) 空间与时间。检查区间端点、合并代价和重复计数。',
  ],
  [
    'ternary',
    '三分搜索',
    7,
    ['三分', '凸函数', '单峰函数'],
    ['ternary search'],
    ['binary-search'],
    2,
    '对单峰/单谷函数取两个 mid 比较函数值决定保留区间，O(log 范围 × f)。先证明函数单峰；浮点用固定迭代次数，整数注意两 mid 不重合与取整方向。',
  ],
  [
    'interactive',
    '交互与构造',
    7,
    ['交互题', '构造', 'interactive', '自适应'],
    ['interactive'],
    ['search', 'greedy'],
    3,
    '交互题每次询问要最大化信息增益，先算清询问次数预算再设计策略；构造题给出一组合法解即可，通常从简单结构（链、环、二分图）出发。输出必须及时刷新。',
  ],
];
export const knowledgeCards: KnowledgeCard[] = entries.map(
  ([id, title, category, aliases, tags, prerequisites, difficulty, content]) => ({
    id,
    title,
    category: categoryNames[category],
    aliases,
    tags,
    prerequisites,
    difficulty,
    summary: knowledgeGuides[id]?.summary ?? content,
    content: knowledgeGuides[id]?.content ?? content,
  }),
);
/**
 * 标签归属：按与输入标签的最大重叠数归属唯一知识卡；平局时更「专」的卡
 * （标签数更少）优先，再按卡数组序取先。早先「返回所有命中卡」会让一道题
 * 命中多张卡而被判混合、不计入掌握证据；精确归属后，普通练习与连战证据都
 * 能落到具体知识点。
 */
export function knowledgeFor(tags: string[]): string[] {
  let best: { id: string; score: number; breadth: number } | null = null;
  for (const card of knowledgeCards) {
    const score = tags.filter((t) => card.tags.includes(t)).length;
    if (!score) continue;
    const breadth = card.tags.length;
    if (!best || score > best.score || (score === best.score && breadth < best.breadth))
      best = { id: card.id, score, breadth };
  }
  return best ? [best.id] : [];
}
export interface SearchDocument extends Citation {
  content: string;
  aliases: string[];
}
export function normalizeKnowledgeQuery(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}
export function matchesKnowledgeQuery(text: string, query: string, aliases: string[] = []): boolean {
  const normalized = normalizeKnowledgeQuery(query);
  if (!normalized) return true;
  const searchable = normalizeKnowledgeQuery([text, ...aliases].join(' '));
  return normalized.split(' ').every((term) => searchable.includes(term));
}
export function tokens(value: string): string[] {
  const normalized = normalizeKnowledgeQuery(value);
  const words = normalized.match(/[a-z0-9_+]+|[\u3400-\u9fff]+/g) ?? [];
  return [
    ...new Set(
      words.flatMap((w) =>
        /[\u3400-\u9fff]/.test(w) && w.length > 2
          ? [w, ...Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2))]
          : [w],
      ),
    ),
  ];
}
export function searchDocuments(docs: SearchDocument[], query: string, limit = 8): Citation[] {
  const normalizedQuery = normalizeKnowledgeQuery(query),
    terms = tokens(normalizedQuery);
  if (!terms.length) return [];
  const groups = normalizedQuery
    .split(' ')
    .map(tokens)
    .filter((group) => group.length);
  const expanded = new Set(terms);
  for (const k of knowledgeCards)
    if ([k.title, ...k.aliases].some((a) => normalizedQuery.includes(normalizeKnowledgeQuery(a))))
      for (const t of tokens([k.title, ...k.aliases].join(' '))) expanded.add(t);
  return docs
    .map((doc) => {
      const title = normalizeKnowledgeQuery(doc.title),
        content = normalizeKnowledgeQuery(doc.content),
        aliases = normalizeKnowledgeQuery(doc.aliases.join(' '));
      const includes = (term: string) =>
        title.includes(term) || aliases.includes(term) || content.includes(term);
      const coverage = groups.filter((group) => group.some(includes)).length;
      const score = [...expanded].reduce(
        (n, t) =>
          n + (title.includes(t) ? 5 : 0) + (aliases.includes(t) ? 4 : 0) + (content.includes(t) ? 1 : 0),
        0,
      );
      return { doc, content, score, coverage };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.coverage - a.coverage || b.score - a.score || a.doc.id.localeCompare(b.doc.id))
    .slice(0, limit)
    .map(({ doc, content }) => {
      const pos = [...expanded].map((t) => content.indexOf(t)).find((p) => p >= 0) ?? 0;
      return {
        id: doc.id,
        title: doc.title,
        url: doc.url,
        fingerprint: fingerprint(doc.content),
        excerpt: doc.content.slice(Math.max(0, pos - 100), Math.max(0, pos - 100) + 900),
      };
    });
}
