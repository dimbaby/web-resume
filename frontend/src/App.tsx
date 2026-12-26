import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { EditorPage } from "./pages/EditorPage";
import { ArchiveNavigation, HomePage } from "./pages/HomePage";
import { ImportReviewPage } from "./pages/ImportReviewPage";
import { PrintPage } from "./pages/PrintPage";
import { useWorkspaceBlocker } from "./components/useWorkspaceBlocker";

function ArchiveRoute() {
  useWorkspaceBlocker(() => false);
  return <HomePage />;
}

const router = createBrowserRouter([
  { path: "/", element: <ArchiveRoute /> },
  { path: "/import/:id", element: <ImportReviewPage /> },
  { path: "/edit/:id", element: <EditorPage /> },
  { path: "/print/:id", element: <PrintPage /> },
]);

export default function App() {
  return <ArchiveNavigation><RouterProvider router={router} /></ArchiveNavigation>;
}
