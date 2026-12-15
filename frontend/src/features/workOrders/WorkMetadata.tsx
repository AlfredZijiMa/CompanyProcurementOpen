import { createContext, useContext, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import type { Envelope } from "../../types";
import { useAuth } from "../auth/AuthProvider";
import type { Metadata } from "./domain";

type WorkState = { meta?: Metadata; error: string };
const pending: WorkState = { error: "" };
const WorkContext = createContext<WorkState>(pending);

export function useMetadata() {
  return useContext(WorkContext);
}

/** Share one request across navigation, the active page and its nested panels. */
export default function WorkMetadataProvider() {
  const { user, can } = useAuth();
  const { pathname } = useLocation();
  const allowed = user && !user.must_change_password && can("procurement.read");
  // Keep the current form mounted while search parameters and tabs change.
  const key = allowed ? user.id + ":" + pathname : "";
  const [result, setResult] = useState<WorkState & { key: string }>();

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    api
      .get<Envelope<Metadata>>("/work-metadata", { signal })
      .then(({ data }) => {
        if (!signal.aborted) setResult({ key, meta: data.data, error: "" });
      })
      .catch((error) => {
        if (!signal.aborted) setResult({ key, error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [key]);

  return (
    <WorkContext.Provider value={result?.key === key ? result : pending}>
      <Outlet />
    </WorkContext.Provider>
  );
}
