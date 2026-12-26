import { useEffect } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ArchiveNavigation, HomePage } from "./pages/HomePage";
import { useWorkspaceBlocker } from "./components/useWorkspaceBlocker";

function ArchiveRoute() {
  useWorkspaceBlocker(() => false);
  return <HomePage />;
}

function LoadError() {
  useEffect(() => {
    if (window.location.pathname.startsWith("/print/")) {
      window.__RESUME_ERROR__ = "打印页面加载失败，请重新启动本地服务后再试。";
    }
  }, []);
  return <main className="center-state" role="alert">
    <strong>页面未能打开</strong>
    <span>请确认本地服务正在运行，再重新加载。</span>
    <button className="primary-button" onClick={() => window.location.reload()}>重新加载</button>
  </main>;
}

const router = createBrowserRouter([{
  errorElement: <LoadError />,
  hydrateFallbackElement: <div className="center-state" role="status">正在打开…</div>,
  children: [
    { path: "/", element: <ArchiveRoute /> },
    { path: "/import/:id", lazy: async () => ({ Component: (await import("./pages/ImportReviewPage")).ImportReviewPage }) },
    { path: "/edit/:id", lazy: async () => ({ Component: (await import("./pages/EditorPage")).EditorPage }) },
    { path: "/print/:id", lazy: async () => ({ Component: (await import("./pages/PrintPage")).PrintPage }) },
  ],
}]);

export default function App() {
  return <ArchiveNavigation><RouterProvider router={router} /></ArchiveNavigation>;
}
