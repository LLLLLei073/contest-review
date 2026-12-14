import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, ref } from 'vue';
import { useStickToBottom } from '../src/composables/useStickToBottom';

/** 假滚动容器：只实现贴底判定与滚动事件需要的那几个成员。 */
function fakeLog(scrollHeight: number, clientHeight: number) {
  const el = new EventTarget() as EventTarget & {
    scrollHeight: number;
    clientHeight: number;
    scrollTop: number;
  };
  el.scrollHeight = scrollHeight;
  el.clientHeight = clientHeight;
  el.scrollTop = 0;
  return el;
}

test('元素晚于组合式函数出现时也要挂上滚动监听：用户上滚必须被记住', async () => {
  const target = ref<HTMLElement | null>(null);
  const { scrollToBottom } = useStickToBottom(target);

  // 对话区要等首页判定完视图才渲染：此刻还没有元素。
  assert.equal(target.value, null);

  const log = fakeLog(1200, 400);
  target.value = log as unknown as HTMLElement;
  await nextTick();

  // 用户主动上滚到顶。
  log.scrollTop = 0;
  log.dispatchEvent(new Event('scroll'));

  // 之后内容继续变长：视口不能被拽回底部。
  log.scrollHeight = 2000;
  scrollToBottom();
  assert.equal(log.scrollTop, 0, '用户已经上滚，不能被拽回底部');
});

test('本来就在底部时仍然跟着输出走', async () => {
  const target = ref<HTMLElement | null>(null);
  const { scrollToBottom } = useStickToBottom(target);
  const log = fakeLog(1200, 400);
  target.value = log as unknown as HTMLElement;
  await nextTick();

  log.scrollTop = 800; // 正好贴底
  log.dispatchEvent(new Event('scroll'));
  log.scrollHeight = 2000;
  scrollToBottom();
  assert.equal(log.scrollTop, 2000, '贴底时应跟随新输出');
});

test('发送时的强制到底部不受贴底状态影响', async () => {
  const target = ref<HTMLElement | null>(null);
  const { scrollToBottom } = useStickToBottom(target);
  const log = fakeLog(1200, 400);
  target.value = log as unknown as HTMLElement;
  await nextTick();

  log.scrollTop = 0;
  log.dispatchEvent(new Event('scroll'));
  log.scrollHeight = 2000;
  scrollToBottom(true);
  assert.equal(log.scrollTop, 2000, '发送后要强制到底部');
});
