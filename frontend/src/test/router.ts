import { vi } from "vitest";

// jsdom 提供 DOM AbortSignal，Node 的 Request 只接受自身的信号类型。
// 在无网络请求的内存路由测试中，把原信号交回路由，保留导航取消语义。
export function useDOMRequest() {
  vi.stubGlobal("Request", class extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, { ...init, signal: undefined });
      if (init?.signal) Object.defineProperty(this, "signal", { value: init.signal });
    }
  });
}
