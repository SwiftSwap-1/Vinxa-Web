const DEFAULT_AI_WORKER_URL = "https://vinxa-ai.ayushgupt640.workers.dev";
const STATIC_HOST_STORAGE_PREFIX = "vinxa_backend_mode:";

let staticHostDetected = false;
let backendProbePromise: Promise<"fullstack" | "static"> | null = null;

function getStorageKey(): string {
  if (typeof window === "undefined") return "";
  return `${STATIC_HOST_STORAGE_PREFIX}${window.location.host}`;
}

export function isStaticBackendHost(): boolean {
  if (typeof window === "undefined") return false;
  if (staticHostDetected) return true;
  try {
    if (window.sessionStorage?.getItem(getStorageKey()) === "static") {
      staticHostDetected = true;
      return true;
    }
  } catch {}
  return false;
}

export function markStaticBackendHost(): void {
  if (typeof window !== "undefined") {
    staticHostDetected = true;
    try {
      window.sessionStorage?.setItem(getStorageKey(), "static");
    } catch {}
  }
}

export async function ensureBackendMode(): Promise<"fullstack" | "static"> {
  if (typeof window === "undefined") {
    return "fullstack";
  }
  if (isStaticBackendHost()) {
    return "static";
  }
  try {
    const cached = window.sessionStorage?.getItem(getStorageKey());
    if (cached === "fullstack") return "fullstack";
    if (cached === "static") {
      staticHostDetected = true;
      return "static";
    }
  } catch {}

  if (!backendProbePromise) {
    backendProbePromise = (async () => {
      try {
        const controller =
          typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller
          ? setTimeout(() => controller.abort(), 3500)
          : null;
        try {
          const res = await fetch("/api/health", {
            method: "GET",
            headers: { Accept: "application/json" },
            ...(controller ? { signal: controller.signal } : {}),
          });
          const rawText = await res.text();
          const trimmed = rawText.trim();
          const contentType = (res.headers.get("content-type") || "").toLowerCase();

          if (
            res.ok &&
            trimmed &&
            !trimmed.startsWith("<") &&
            (contentType.includes("json") || trimmed.startsWith("{"))
          ) {
            try {
              const data = JSON.parse(rawText);
              if (data?.status === "ok" && data?.service === "Vinxa Live Server") {
                try {
                  window.sessionStorage?.setItem(getStorageKey(), "fullstack");
                } catch {}
                return "fullstack";
              }
            } catch {}
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch {
        // Network error / abort during health check falls back to static mode for this host
      }
      markStaticBackendHost();
      return "static";
    })();
  }
  return backendProbePromise;
}

export function isStaticHostResponse(status: number, rawText: string): boolean {
  const trimmed = rawText.trim();
  if (status === 405 || status === 404 || status === 502 || status === 504) {
    return !trimmed || trimmed.startsWith("<") || status === 405;
  }
  return trimmed.startsWith("<");
}

export function getAiWorkerBaseUrl(): string {
  const envUrl =
    typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_AI_WORKER_URL
      ? String((import.meta as any).env.VITE_AI_WORKER_URL)
      : DEFAULT_AI_WORKER_URL;
  return envUrl.trim().replace(/\/+$/, "");
}

export async function parseJsonResponse<T = any>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new Error(
      `${fallbackError} Server returned an empty response (HTTP ${res.status}). Check that the backend server is running and GEMINI_API_KEY is configured.`
    );
  }

  if (trimmed.startsWith("<")) {
    throw new Error(
      `${fallbackError} Received HTML instead of JSON (HTTP ${res.status}). Verify the app is served by the full-stack Vinxa Live server rather than a static-only host.`
    );
  }

  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`${fallbackError} Invalid server response (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    throw new Error(data?.error || `${fallbackError} (HTTP ${res.status})`);
  }

  return data as T;
}

export async function postGeminiApi<T = any>(
  apiPath: string,
  headers: Record<string, string>,
  payload: unknown,
  fallbackError: string,
  workerBaseUrl: string = getAiWorkerBaseUrl()
): Promise<T> {
  const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const serializedBody = JSON.stringify(payload);

  if (typeof window !== "undefined" && workerBaseUrl && !isStaticBackendHost()) {
    await ensureBackendMode();
  }

  const shouldFallbackToWorker = (status: number, rawText: string, errMsg: string): boolean => {
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith("<")) return true;
    if (status === 404 || status === 405 || status === 502 || status === 504) return true;
    if (
      status === 503 &&
      /GEMINI_API_KEY|not configured|Settings > Secrets/i.test(errMsg)
    ) {
      return true;
    }
    return false;
  };

  let primaryError: Error | null = null;

  if (!isStaticBackendHost() || !workerBaseUrl) {
    try {
      const res = await fetch(normalizedPath, {
        method: "POST",
        headers,
        body: serializedBody,
      });
      const rawText = await res.text();
      const trimmed = rawText.trim();

      if (isStaticHostResponse(res.status, rawText)) {
        markStaticBackendHost();
      }

      if (trimmed && !trimmed.startsWith("<")) {
        let data: any = null;
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }

        if (res.ok && data !== null) {
          return data as T;
        }

        const msg = data?.error || `${fallbackError} (HTTP ${res.status})`;
        if (!workerBaseUrl || !shouldFallbackToWorker(res.status, rawText, msg)) {
          throw new Error(msg);
        }
        primaryError = new Error(msg);
      } else if (!workerBaseUrl) {
        return parseJsonResponse<T>(new Response(rawText, { status: res.status }), fallbackError);
      } else {
        primaryError = new Error(`${fallbackError} (HTTP ${res.status})`);
      }
    } catch (err: any) {
      if (!workerBaseUrl) {
        throw err;
      }
      const msg = String(err?.message || "");
      if (
        primaryError &&
        !/not configured|GEMINI_API_KEY|HTTP 404|HTTP 405|HTTP 502|HTTP 504/i.test(msg)
      ) {
        throw err;
      }
      primaryError = err instanceof Error ? err : new Error(msg || fallbackError);
    }
  }

  const timeoutSignal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(20000)
      : undefined;

  let workerRes = await fetch(`${workerBaseUrl}${normalizedPath}`, {
    method: "POST",
    headers,
    body: serializedBody,
    ...(timeoutSignal ? { signal: timeoutSignal } : {}),
  });
  if (workerRes.status === 429 || workerRes.status === 502 || workerRes.status === 504) {
    await new Promise((r) => setTimeout(r, 500));
    const retrySignal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(20000)
        : undefined;
    workerRes = await fetch(`${workerBaseUrl}${normalizedPath}`, {
      method: "POST",
      headers,
      body: serializedBody,
      ...(retrySignal ? { signal: retrySignal } : {}),
    });
  }
  return parseJsonResponse<T>(workerRes, primaryError?.message || fallbackError);
}
