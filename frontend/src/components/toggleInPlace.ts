import { flushSync } from "react-dom";

// A collapse near the end of a list can make the old scrollTop unreachable.
// Reserve only the missing space, and release it as the user scrolls back up.
const releaseSpace = new WeakMap<HTMLElement, () => void>();

export function clearFoldSpace(host: HTMLElement) {
  releaseSpace.get(host)?.();
  groups.delete(host);
}

function restoreScroll(host: HTMLElement, top: number) {
  const page = host.matches(".import-review-page, .material-archive");
  const scroller = page ? document.scrollingElement : host;
  if (!scroller) return;
  clearFoldSpace(host);
  if (top < 0) {
    // A shortcut near the end of the first item can place its heading below
    // the natural top of the document. Consume this inset on the next scroll.
    let inset = -top;
    const clear = () => {
      host.removeEventListener("scroll", consume);
      host.style.removeProperty("--fold-inset");
      releaseSpace.delete(host);
    };
    function consume() {
      if (host.scrollTop <= 0) return;
      const offset = host.scrollTop - inset;
      if (offset >= 0) clear();
      else {
        inset = -offset;
        host.style.setProperty("--fold-inset", inset + "px");
      }
      host.scrollTop = Math.max(0, offset);
    }
    host.style.setProperty("--fold-inset", inset + "px");
    host.scrollTop = 0;
    host.addEventListener("scroll", consume, { passive: true });
    releaseSpace.set(host, clear);
    return;
  }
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

// A fixed toolbar stays visible even when the entire list above the current
// item changes height. Reuse that item on the reverse toggle, until scrolling.
const groups = new WeakMap<HTMLElement, {
  row: HTMLElement;
  scrollTop: number;
  offset: number;
}>();

function groupAnchor(button: HTMLElement, host: HTMLElement) {
  const section = button.closest(".section-editor-body");
  const toolbar = button.closest(".item-list-toolbar");
  if (!section || !toolbar) return;
  const rows = Array.from(section.querySelectorAll<HTMLElement>(".item-editor"));
  const top = toolbar.getBoundingClientRect().bottom;
  const bottom = host.getBoundingClientRect().bottom;
  return rows.find((row) => {
    const y = row.getBoundingClientRect().top;
    return y >= top && y < bottom;
  }) ?? rows.find((row) => row.getBoundingClientRect().bottom > top);
}

export function toggleInPlace(
  anchor: HTMLElement,
  change: () => void,
  options: { fromBottom?: HTMLElement; group?: boolean } = {},
) {
  const host = anchor.closest<HTMLElement>(".editor-scroll, .content-library-list, .import-review-page, .material-archive");
  if (!host) return change();
  const page = host.matches(".import-review-page, .material-archive");
  const scroller = page ? document.scrollingElement : host;
  if (!scroller) return change();
  const inset = parseFloat(host.style.getPropertyValue("--fold-inset")) || 0;
  const top = scroller.scrollTop - inset;
  const previous = options.group ? groups.get(host) : undefined;
  const restore = previous && previous.scrollTop === top && host.contains(previous.row)
    ? previous : undefined;
  const row = restore?.row ?? (options.group ? groupAnchor(anchor, host) : undefined);
  const target = row ?? anchor;
  const before = target.getBoundingClientRect();
  const trigger = options.fromBottom;
  let wanted = before.top;
  let toolbarLimit = 0;
  if (row || trigger) {
    const toolbar = anchor.closest(".section-editor-body")?.querySelector(".item-list-toolbar");
    const sticky = anchor.closest("article")?.querySelector<HTMLElement>(".content-library-card-header:has(.library-add-item)");
    const cover = sticky && getComputedStyle(sticky).position === "sticky" ? sticky.offsetHeight : 0;
    const edge = host.getBoundingClientRect();
    const visibleTop = toolbar?.getBoundingClientRect().bottom ?? edge.top + cover;
    if (row && toolbar) {
      const start = toolbar.parentElement!.getBoundingClientRect().top - edge.top + top;
      toolbarLimit = Math.min(top, Math.ceil(start));
    }
    if (restore) {
      wanted = edge.top + restore.offset;
    } else if (before.top < visibleTop) {
      // Keep a visible heading still. For a long item, replace the disappearing
      // bottom shortcut with the heading at the same height, not at the top.
      if (trigger) {
        const button = trigger.getBoundingClientRect();
        wanted = Math.max(visibleTop, Math.min(
          button.top + (button.height - before.height) / 2,
          edge.bottom - before.height,
        ));
      } else {
        wanted = visibleTop;
      }
    }
  }

  flushSync(change);
  if (!target.isConnected) return;
  // Normal disclosures only change the content below the heading. Restore the
  // original offset even if the browser clamped it while applying the update.
  let next = top;
  if (row || wanted !== before.top) {
    const after = target.getBoundingClientRect().top;
    next = scroller.scrollTop - inset + after - wanted;
  }
  restoreScroll(host, row ? Math.max(toolbarLimit, next) : next);
  if (row) {
    groups.set(host, {
      row,
      scrollTop: host.scrollTop - (parseFloat(host.style.getPropertyValue("--fold-inset")) || 0),
      offset: before.top - host.getBoundingClientRect().top,
    });
  }
  if (trigger) anchor.focus({ preventScroll: true });
}
