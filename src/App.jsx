import { Suspense, lazy } from "react";
import { Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import UniverseShell from "./universe/UniverseShell.jsx";

const PlayScreen = lazy(() => import("./play/PlayScreen.jsx"));

const router = createBrowserRouter([
  { path: "/", element: <UniverseShell /> },
  { path: "/work", element: <UniverseShell /> },
  { path: "/work/:slug", element: <UniverseShell /> },
  { path: "/about", element: <UniverseShell /> },
  { path: "/contact", element: <UniverseShell /> },
  {
    path: "/play",
    element: (
      <Suspense fallback={<div style={{ position: "fixed", inset: 0, background: "#07080c" }} />}>
        <PlayScreen />
      </Suspense>
    ),
  },
  { path: "/home", element: <Navigate to="/" replace /> },
  { path: "/projects", element: <Navigate to="/work" replace /> },
]);

const App = () => {
  return <RouterProvider router={router} />;
};

export default App;
