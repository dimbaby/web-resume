import { afterEach, describe, expect, it } from "vitest";
import { toggleInPlace } from "./toggleInPlace";

function panel() {
  const host = document.createElement("div");
  host.className = "editor-scroll";
  const button = document.createElement("button");
  host.append(button);
  document.body.append(host);
  let height = 1400;
  Object.defineProperties(host, {
    clientHeight: { value: 600 },
    scrollHeight: { get: () => Math.max(600, height + (parseFloat(host.style.getPropertyValue("--fold-space")) || 0)) },
  });
  host.scrollTop = 800;
  function resize(next: number) {
    height = next;
    // Simulate the browser clamping scrollTop when a panel shrinks.
    host.scrollTop = Math.min(host.scrollTop, host.scrollHeight - host.clientHeight);
  }
  return { host, button, resize };
}

afterEach(() => document.body.replaceChildren());

describe("toggleInPlace", () => {
  it("anchors the last material in the workspace rather than scrolling the document", () => {
    const { host, button, resize } = panel();
    host.className = "archive material-archive";
    toggleInPlace(button, () => resize(810));
    expect(host.scrollTop).toBe(800);
    expect(host.scrollHeight).toBe(1400);
  });

  it("keeps the last heading fixed, then releases temporary space on scroll or re-open", () => {
    const { host, button, resize } = panel();
    toggleInPlace(button, () => resize(1000));
    expect(host.scrollTop).toBe(800);
    expect(host.scrollHeight).toBe(1400);
    host.scrollTop = 640;
    host.dispatchEvent(new Event("scroll"));
    expect(host.scrollHeight).toBe(1240);
    toggleInPlace(button, () => resize(1400));
    expect(host.scrollTop).toBe(640);
    expect(host.scrollHeight).toBe(1400);
    expect(host.style.getPropertyValue("--fold-space")).toBe("");
  });

  it("keeps even a short collapsed list reachable and returns focus without a second scroll", () => {
    const { host, button, resize } = panel();
    button.getBoundingClientRect = () => new DOMRect(0, 890 - host.scrollTop, 100, 40);
    toggleInPlace(button, () => resize(980), { fromBottom: button });
    expect(host.scrollTop).toBe(800);
    expect(button).toHaveFocus();
    toggleInPlace(button, () => resize(1400));
    host.scrollTop = 200;
    toggleInPlace(button, () => resize(300));
    expect(host.scrollTop).toBe(200);
    expect(host.scrollHeight).toBe(800);
    host.scrollTop = 0;
    host.dispatchEvent(new Event("scroll"));
    expect(host.style.getPropertyValue("--fold-space")).toBe("");
  });

  it("leaves the next item in place when the top of a long entry is off screen", () => {
    const { host, button, resize } = panel();
    const shortcut = document.createElement("button");
    host.append(shortcut);
    host.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600);
    button.getBoundingClientRect = () => new DOMRect(0, 600 - host.scrollTop, 220, 40);
    shortcut.getBoundingClientRect = () => new DOMRect(0, 295, 30, 30);

    toggleInPlace(button, () => {
      shortcut.remove();
      resize(890);
    }, { fromBottom: shortcut });
    expect(button.getBoundingClientRect().top).toBe(290);
    expect(button).toHaveFocus();
    toggleInPlace(button, () => resize(1400));
    expect(button.getBoundingClientRect().top).toBe(290);
  });

  it("can replace a bottom shortcut with the first heading and consume the inset on scroll", () => {
    const { host, button, resize } = panel();
    const shortcut = document.createElement("button");
    host.append(shortcut);
    host.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600);
    button.getBoundingClientRect = () => new DOMRect(0, 20 - host.scrollTop, 100, 40);
    shortcut.getBoundingClientRect = () => new DOMRect(0, 400, 40, 40);
    toggleInPlace(button, () => resize(100), { fromBottom: shortcut });
    expect(host.style.getPropertyValue("--fold-inset")).toBe("380px");
    toggleInPlace(button, () => resize(1400));
    host.scrollTop = 90;
    host.dispatchEvent(new Event("scroll"));
    expect(host.style.getPropertyValue("--fold-inset")).toBe("290px");
    host.scrollTop = 350;
    host.dispatchEvent(new Event("scroll"));
    expect(host.style.getPropertyValue("--fold-inset")).toBe("");
    expect(host.scrollTop).toBe(60);
  });

  it("keeps the same visible entry for a bulk fold and unfold even as earlier entries become visible", () => {
    const { host, button, resize } = panel();
    const section = document.createElement("div");
    section.className = "section-editor-body";
    const toolbar = document.createElement("div");
    toolbar.className = "item-list-toolbar";
    host.append(section);
    section.append(toolbar);
    toolbar.append(button);
    let collapsed = false;
    host.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600);
    toolbar.getBoundingClientRect = () => new DOMRect(0, 0, 360, 50);
    section.getBoundingClientRect = () => new DOMRect(0, 60 - host.scrollTop, 360, host.scrollHeight);
    const rows = [0, 1, 2].map((i) => {
      const row = document.createElement("div");
      row.className = "item-editor";
      section.append(row);
      row.getBoundingClientRect = () => {
        const height = collapsed ? 60 : 400;
        return new DOMRect(0, 150 + i * height - host.scrollTop, 300, height);
      };
      return row;
    });
    const toggle = () => toggleInPlace(button, () => {
      collapsed = !collapsed;
      resize(collapsed ? 400 : 1400);
    }, { group: true });
    toggle();
    expect(rows[2].getBoundingClientRect().top).toBe(150);
    expect(rows[1].getBoundingClientRect().top).toBe(90);
    toggle();
    expect(rows[2].getBoundingClientRect().top).toBe(150);
    expect(host.scrollTop).toBe(800);
    host.scrollTop = 200;
    toggle();
    expect(host.scrollTop).toBe(60);
    toggle();
    expect(host.scrollTop).toBe(200);
  });
});
