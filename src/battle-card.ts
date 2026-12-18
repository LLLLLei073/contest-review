// 连战结算卡：canvas 2D 手绘 PNG，无外部依赖。
// 延续比赛战报卡的固定深色画风与 1080×560 尺寸，分享出去的观感与站内主题无关。
export interface BattleCardInput {
  theme: string;
  dateText: string;
  handle: string;
  score: number;
  accuracy: number;
  durationSeconds: number;
  maxStreak: number;
  answered: number;
  questions: number;
  independent: number;
  hint: number;
  failed: number;
  unanswered: number;
  knowledgePoints: string[];
  fileName: string;
}
const W = 1080,
  H = 560;
const bg = '#0f1724',
  ink = '#f2f6fb',
  muted = '#8fa1b8',
  line = 'rgba(255,255,255,0.08)',
  accent = '#6ee7a0',
  accentInk = '#0b1220';
const font = (weight: number | string, size: number) =>
  `${weight} ${size}px "Microsoft YaHei UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(text.slice(0, end) + '…').width > maxWidth) end--;
  return text.slice(0, end) + '…';
}
function chip(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, value: string) {
  const text = `${label} ${value}`;
  ctx.font = font(600, 24);
  const width = ctx.measureText(text).width + 44;
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  roundRect(ctx, x, y, width, 56, 28);
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, width, 56, 28);
  ctx.stroke();
  ctx.fillStyle = muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 22, y + 29);
  const labelWidth = ctx.measureText(label).width;
  ctx.fillStyle = ink;
  ctx.fillText(value, x + 22 + labelWidth + 10, y + 29);
  return x + width + 16;
}
export function formatBattleDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
export function drawBattleCard(input: BattleCardInput): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境不支持画布渲染，无法生成卡片');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // 顶部品牌绿光晕与右下轻光晕，呼应站内 Sigma 卡片。
  const glow = ctx.createRadialGradient(200, -70, 40, 200, -70, 640);
  glow.addColorStop(0, accent + '30');
  glow.addColorStop(1, '#0000');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  const glow2 = ctx.createRadialGradient(980, 600, 30, 980, 600, 420);
  glow2.addColorStop(0, '#4d7cff1f');
  glow2.addColorStop(1, '#0000');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // 顶栏：徽章 + 品牌
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = font(700, 22);
  const badge = '连战结算';
  const badgeWidth = ctx.measureText(badge).width + 44;
  ctx.fillStyle = accent;
  roundRect(ctx, 64, 56, badgeWidth, 46, 23);
  ctx.fill();
  ctx.fillStyle = accentInk;
  ctx.fillText(badge, 64 + 22, 80);
  ctx.font = font(600, 22);
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText('回解 · BATTLE', W - 64, 80);
  ctx.textAlign = 'left';

  // 主题、时间与账号、知识点
  ctx.font = font(700, 44);
  ctx.fillStyle = ink;
  ctx.fillText(truncate(ctx, input.theme || '综合连战', W - 128), 64, 160);
  const meta = [input.dateText, input.handle, `已答 ${input.answered}/${input.questions} 题`]
    .filter(Boolean)
    .join(' · ');
  ctx.font = font(400, 24);
  ctx.fillStyle = muted;
  ctx.fillText(truncate(ctx, meta, W - 128), 64, 206);
  const points = input.knowledgePoints.length
    ? `涉及知识点：${input.knowledgePoints.join(' · ')}`
    : '涉及知识点：暂未沉淀';
  ctx.font = font(400, 21);
  ctx.fillText(truncate(ctx, points, W - 128), 64, 242);

  // 左侧大分数
  ctx.font = font(400, 24);
  ctx.fillStyle = muted;
  ctx.fillText('得分', 64, 290);
  ctx.font = font(750, 92);
  ctx.fillStyle = accent;
  ctx.fillText(String(input.score), 64, 346);
  ctx.font = font(600, 24);
  ctx.fillStyle = ink;
  ctx.fillText(`正确率 ${input.accuracy}%`, 64, 416);

  // 右侧三项统计
  const stats: { label: string; value: string }[] = [
    { label: '用时', value: formatBattleDuration(input.durationSeconds) },
    { label: '连对最高', value: String(input.maxStreak) },
    { label: '独立做对', value: String(input.independent) },
  ];
  stats.forEach((stat, index) => {
    const x = 590 + index * 148;
    ctx.font = font(400, 21);
    ctx.fillStyle = muted;
    ctx.fillText(stat.label, x, 302);
    ctx.font = font(700, 34);
    ctx.fillStyle = ink;
    ctx.fillText(stat.value, x, 350);
  });

  // 底部作答分布 chips
  let x = 64;
  const y = 452;
  for (const fact of [
    { label: '独立做对', value: String(input.independent) },
    { label: '借助提示', value: String(input.hint) },
    { label: '没做出来', value: String(input.failed) },
    { label: '未作答', value: String(input.unanswered) },
  ]) {
    ctx.font = font(600, 24);
    const width = ctx.measureText(`${fact.label} ${fact.value}`).width + 44;
    if (x + width > W - 64) {
      x = 64;
    }
    x = chip(ctx, x, y, fact.label, fact.value);
  }

  // 底部分隔线与生成时间
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(64, H - 44);
  ctx.lineTo(W - 64, H - 44);
  ctx.stroke();
  ctx.font = font(400, 18);
  ctx.fillStyle = muted;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(new Date().toLocaleString('zh-CN'), 64, H - 22);
  ctx.textAlign = 'right';
  ctx.fillText('连战 · 个人训练', W - 64, H - 22);
  ctx.textAlign = 'left';
  return canvas;
}
export async function downloadBattleCard(input: BattleCardInput): Promise<void> {
  const canvas = drawBattleCard(input);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('卡片导出失败，请重试');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = input.fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
