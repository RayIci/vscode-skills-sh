import { restoreView, type Action, type HostMessage, type RequestName, type ViewState } from "../shared/protocol";

interface VSCodeApi {
  getState(): unknown;
  setState(state: ViewState): void;
  postMessage(action: Action): void;
}

declare const acquireVsCodeApi: (() => VSCodeApi) | undefined;

const host = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : undefined;
const waiting = new Map<number, {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}>();
let serial = 0;

export function initialView() {
  return restoreView(host?.getState());
}

export function persistView(view: ViewState) {
  host?.setState(view);
}

export function send(action: Action) {
  host?.postMessage(action);
}

export function onState(listener: (message: Extract<HostMessage, { type: "state" }>) => void) {
  function receive(event: MessageEvent<HostMessage>) {
    if (event.data?.type === "state") listener(event.data);
  }
  window.addEventListener("message", receive);
  send({ type: "ready" });
  return () => window.removeEventListener("message", receive);
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  if (message?.type !== "result") return;
  const request = waiting.get(message.id);
  if (!request) return;
  waiting.delete(message.id);
  if (message.ok) request.resolve(message.value);
  else request.reject(new Error(message.error));
});

export function request<T>(name: RequestName, payload?: unknown, signal?: AbortSignal): Promise<T> {
  if (!host) return Promise.reject(new Error("Open Skills Manager in VS Code to use this action."));
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  const id = ++serial;
  return new Promise<T>((resolve, reject) => {
    function abort() {
      waiting.delete(id);
      send({ type: "cancel", id });
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", abort, { once: true });
    waiting.set(id, {
      resolve(value) {
        signal?.removeEventListener("abort", abort);
        resolve(value as T);
      },
      reject(error) {
        signal?.removeEventListener("abort", abort);
        reject(error);
      },
    });
    send({ type: "request", id, name, payload });
  });
}
