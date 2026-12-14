import { DEV_MODE_HEADER } from "../shared/constants";
import type {
  ApiErrorResponse,
  DeleteMyDataResponse,
  SubmitBenchmarkRequest,
  SubmitBenchmarkResponse,
} from "../shared/types";
import { DEV_MODE } from "./env";

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details: string[] = [],
  ) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (DEV_MODE) headers[DEV_MODE_HEADER] = "1";

  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiClientError("Network error — check your connection and try again.", 0);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    const hint = import.meta.env.DEV ? " Is the Functions emulator running (npm run dev)?" : "";
    throw new ApiClientError(`The API returned an unexpected response (${res.status}).${hint}`, res.status);
  }
  if (!res.ok || (json as { ok?: boolean }).ok !== true) {
    const err = json as ApiErrorResponse;
    throw new ApiClientError(err.error ?? `Request failed (${res.status}).`, res.status, err.details);
  }
  return json as T;
}

export const submitBenchmark = (req: SubmitBenchmarkRequest) =>
  post<SubmitBenchmarkResponse>("/api/submitBenchmark", req);

export const deleteMyData = (deviceToken: string) =>
  post<DeleteMyDataResponse>("/api/deleteMyData", { device_token: deviceToken });
