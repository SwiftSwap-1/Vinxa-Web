const DEFAULT_AI_WORKER_URL = "https://vinxa-ai.ayushgupt640.workers.dev";

let staticHostDetected = false;

export function isStaticBackendHost(): boolean {
  return typeof window !== "undefined" && staticHostDetected;
}

export function markStaticBackendHost(): void {
  if (typeof window !== "undefined") {
    staticHostDetected = true;
  }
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
      ? AbortSignal.timeout(45000)
      : undefined;

  let workerRes = await fetch(`${workerBaseUrl}${normalizedPath}`, {
    method: "POST",
    headers,
    body: serializedBody,
    ...(timeoutSignal ? { signal: timeoutSignal } : {}),
  });
  if (workerRes.status === 429 || workerRes.status === 502 || workerRes.status === 504) {
    await new Promise((r) => setTimeout(r, 900));
    const retrySignal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(45000)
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
