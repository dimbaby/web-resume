import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./ui-redesign.css";
// 这些样式也用于首页的素材表单与创建弹窗，顺序不能由打开页面的先后决定。
import "./components/workspace.css";
import "./pages/editor.css";
import "./pages/home.css";
import "./pages/materials.css";
import "./components/settings.css";
import "./pages/import.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
