import { getCurrentScope, onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * 贴底滚动。
 *
 * 生成过程中正文不断变长，若视口不动，用户就看不到新输出。
 * 但不能无条件抢回视口：用户主动上滚看历史时，生成继续也不该把他拽回底部。
 *
 * 规则很简单——只有「本来就在底部」时才跟随。
 */

/** 距底部多少像素以内算贴底。 */
const BOTTOM_THRESHOLD = 48;

export function useStickToBottom(target: Ref<HTMLElement | null>) {
  /** 用户当前是否贴在底部。 */
  let atBottom = true;
  /** 当前挂着滚动监听的对象（元素，或整页滚动时的 document）。 */
  let attached: EventTarget | null = null;

  /**
   * 监听挂在哪。
   *
   * 整页滚动时，目标是 document.scrollingElement（documentElement），但页面的
   * scroll 事件是派发给 document 的，不挂在 documentElement 上就收不到。
   */
  function listenTarget(el: HTMLElement): EventTarget {
    const doc = el.ownerDocument;
    if (!doc) return el;
    return el === doc.scrollingElement ? doc : el;
  }

  function measure() {
    const el = target.value;
    if (!el) return;
    atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD;
  }

  function onScroll() {
    measure();
  }

  /**
   * 滚到底部。
   *
   * 默认只在贴底时执行；force 用于「用户刚发了消息」这类明确要到底部的场景。
   */
  function scrollToBottom(force = false) {
    const el = target.value;
    if (!el) return;
    if (!force && !atBottom) return;
    el.scrollTop = el.scrollHeight;
  }

  /**
   * 跟着元素引用挂监听，而不是只在挂载时挂一次。
   *
   * 对话区是「先判定用对话视图还是经典视图」之后才渲染的：默认首页模式是 auto，
   * 状态探测完成前对话区还不存在。只在 onMounted 挂一次会整个漏掉它 ——
   * 用户主动上滚这件事永远不被记录，视口每次都被拽回底部。
   * 元素换了（重新渲染）也要跟上，所以旧监听要先摘掉。
   */
  watch(
    target,
    (el) => {
      attached?.removeEventListener('scroll', onScroll);
      attached = null;
      if (el) {
        const listener = listenTarget(el);
        listener.addEventListener('scroll', onScroll, { passive: true });
        attached = listener;
      }
      measure();
    },
    { immediate: true, flush: 'post' },
  );

  if (getCurrentScope()) onBeforeUnmount(() => attached?.removeEventListener('scroll', onScroll));

  return { measure, onScroll, scrollToBottom };
}
