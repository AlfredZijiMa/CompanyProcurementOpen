import "@ant-design/v5-patch-for-react-19";
import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { App as AntApp } from "antd";
import { LanguageProvider } from "./i18n/LanguageProvider";

import App from "./App";
import { AuthProvider } from "./features/auth/AuthProvider";
import "./styles.css";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource-variable/noto-serif-sc";
import "@fontsource-variable/source-sans-3";
import "./theme/atelier.css";

const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <AuthProvider>
        <App />
      </AuthProvider>
    ),
  },
]);
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <AntApp message={{ maxCount: 2, duration: 3 }}>
        <RouterProvider router={router} />
      </AntApp>
    </LanguageProvider>
  </React.StrictMode>,
);
