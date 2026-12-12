import { flushSync } from "react-dom";

// A collapse near the end of a list can make the old scrollTop unreachable.
// Reserve only the missing space, and release it as the user scrolls back up.
const releaseSpace = new WeakMap<HTMLElement, () => void>();

function restoreScroll(host: HTMLElement, top: number) {
  const page = host.matches(".import-review-page");
  const scroller = page ? document.scrollingElement : host;
  if (!scroller) return;
  releaseSpace.get(host)?.();
  if (top + scroller.clientHeight > scroller.scrollHeight) {
    // scrollHeight is at least clientHeight, even for a mostly empty panel.
    const probe = scroller.clientHeight;
    host.style.setProperty("--fold-space", probe + "px");
    const needed = Math.ceil(top + scroller.clientHeight - (scroller.scrollHeight - probe));
    const events = page ? window : host;
    const clear = () => {
      events.removeEventListener("scroll", shrink);
      host.style.removeProperty("--fold-space");
      releaseSpace.delete(host);
    };
    let space = needed;
    function shrink() {
      if (!host.isConnected || !scroller || scroller.scrollTop <= 0) return clear();
      const unused = Math.floor(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
      if (unused <= 0) return;
      space -= unused;
      if (space <= 0) return clear();
      host.style.setProperty("--fold-space", space + "px");
    }
    host.style.setProperty("--fold-space", space + "px");
    events.addEventListener("scroll", shrink, { passive: true });
    releaseSpace.set(host, clear);
  }
  scroller.scrollTop = top;
}

export function toggleInPlace(
  anchor: HTMLElement,
  change: () => void,
  options: { fromBottom?: boolean; group?: boolean } = {},
) {
  const host = anchor.closest<HTMLElement>(".editor-scroll, .content-library-list, .import-review-page");
  if (!host) return change();
  const page = host.matches(".import-review-page");
  const top = page ? window.scrollY : host.scrollTop;
  const edge = page ? 0 : host.getBoundingClientRect().top;
  const toolbar = anchor.closest(".section-editor-body")?.querySelector(".item-list-toolbar");
  const sticky = anchor.closest("article")?.querySelector<HTMLElement>(".content-library-card-header:has(.library-add-item)");
  const cover = sticky && getComputedStyle(sticky).position === "sticky" ? sticky.offsetHeight : 0;
  const visibleTop = toolbar ? toolbar.getBoundingClientRect().bottom : edge + cover;
  const entries = options.group ? Array.from(host.querySelectorAll<HTMLElement>(".item-editor")) : [];
  const bottom = host.getBoundingClientRect().bottom;
  const entry = entries.find((el) => {
    const y = el.getBoundingClientRect().top;
    return y >= visibleTop && y < bottom;
  }) ?? entries.find((el) => el.getBoundingClientRect().bottom > visibleTop);
  const target = entry ?? anchor;
  const before = target.getBoundingClientRect().top;
  const wanted = Math.max(visibleTop + 6, before);
  flushSync(change);
  if (!target.isConnected) return;
  let next = top;
  if (entry || options.fromBottom) {
    const after = target.getBoundingClientRect().top;
    next = (page ? window.scrollY : host.scrollTop) + after - wanted;
    // When the whole group shrinks, keep its sticky controls pinned too.
    if (entry && toolbar) {
      const range = toolbar.parentElement!.getBoundingClientRect().top - edge + host.scrollTop;
      next = Math.max(next, Math.min(top, range));
    }
  }
  restoreScroll(host, Math.max(0, next));
  if (options.fromBottom) anchor.focus({ preventScroll: true });
}
