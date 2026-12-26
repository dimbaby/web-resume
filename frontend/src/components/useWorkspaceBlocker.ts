import { useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { currentDialogClose } from "./useDialogFocus";

// 每个路由只能有一个导航拦截器。后退手势先处理弹窗，再由页面处理未保存正文。
export function useWorkspaceBlocker(shouldBlock: () => boolean) {
  const dismiss = useRef<(() => void) | undefined>(undefined);
  const blocker = useBlocker(({ historyAction }) => {
    dismiss.current = historyAction === "POP" ? currentDialogClose() : undefined;
    return !!dismiss.current || shouldBlock();
  });
  const close = blocker.state === "blocked" ? dismiss.current : undefined;
  useEffect(() => {
    if (blocker.state !== "blocked" || !close || close !== dismiss.current) return;
    dismiss.current = undefined;
    blocker.reset();
    close();
  }, [blocker, close]);
  return close ? { state: "unblocked" as const } : blocker;
}
