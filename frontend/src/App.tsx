import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { EditorPage } from "./pages/EditorPage";
import { HomePage } from "./pages/HomePage";
import { ImportReviewPage } from "./pages/ImportReviewPage";
import { PrintPage } from "./pages/PrintPage";

const router = createBrowserRouter([
  { path: "/", element: <HomePage /> },
  { path: "/import/:id", element: <ImportReviewPage /> },
  { path: "/edit/:id", element: <EditorPage /> },
  { path: "/print/:id", element: <PrintPage /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
