import axios from "axios";
import type { Envelope } from "../types";
import { publishWorkOrderUpdate } from "./workOrderUpdates";
import { readLanguage } from "../i18n/LanguageProvider";
import { localizeText } from "../i18n/LocalizedText";

export const api = axios.create({
  baseURL: "/api/v1",
  withCredentials: true,
  timeout: 15000,
});
let csrfToken = "";
let csrfRequest: Promise<void> | undefined;
export function setCsrfToken(token: string) {
  csrfToken = token;
}
export async function ensureCsrf() {
  if (csrfToken) return;
  csrfRequest ??= api
    .get<Envelope<{ csrf_token: string }>>("/auth/csrf")
    .then((response) => {
      csrfToken = response.data.data.csrf_token;
    })
    .finally(() => {
      csrfRequest = undefined;
    });
  await csrfRequest;
}
api.interceptors.request.use(async (config) => {
  config.headers.set("Accept-Language", readLanguage());
  if (["post", "put", "patch", "delete"].includes(config.method || "")) {
    await ensureCsrf();
    config.headers.set("X-CSRF-Token", csrfToken);
  }
  return config;
});
api.interceptors.response.use(
  (response) => {
    if (["post", "patch", "delete"].includes(response.config.method || "")) {
      const match = (response.config.url || "").match(
        /^\/work-(?:inquiries|orders)\/([a-f0-9]{32})(?:\/|$)/,
      );
      if (match) publishWorkOrderUpdate(match[1]);
    }
    return response;
  },
  (error) => {
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      error.response?.data?.error?.code === "UNAUTHENTICATED"
    ) {
      window.dispatchEvent(new Event("session-expired"));
    }
    if (axios.isAxiosError(error) && error.response?.data?.error?.code === "PASSWORD_CHANGE_REQUIRED") {
      window.location.assign("/account");
    }
    return Promise.reject(error);
  },
);
export function errorMessage(error: unknown): string {
  if (axios.isAxiosError<{ error: { message: string; request_id?: string } }>(error)) {
    const problem = error.response?.data?.error;
    return problem?.message
      ? localizeText(problem.message, readLanguage()) +
          (problem.request_id
            ? ` (${localizeText("参考编号", readLanguage())}: ${problem.request_id})`
            : "")
      : localizeText("无法连接系统，请稍后再试", readLanguage());
  }
  return localizeText("操作未能完成，请稍后再试", readLanguage());
}
