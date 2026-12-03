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
