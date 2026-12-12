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
    toggleInPlace(button, () => resize(980), { fromBottom: true });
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
});
