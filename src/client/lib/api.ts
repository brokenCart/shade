import type { ErrorResponse } from '../../shared/api';

let journeyId: string | null = null;

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(journeyId ? { 'x-devvit-journey-id': journeyId } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('network', 'Can’t reach Shade. Check your connection.', 0);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // fall through
  }
  if (!res.ok) {
    const err = data as Partial<ErrorResponse> | null;
    throw new ApiError(err?.code ?? 'server', err?.message ?? 'Something went wrong. Try again.', res.status);
  }
  return data as T;
}

export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);

/** Journeys: started when a live player opens the game from the Play button. Best-effort. */
export async function startJourney(): Promise<void> {
  try {
    const res = await post<{ journeyId: string | null }>('journey/start');
    journeyId = res.journeyId;
  } catch {
    journeyId = null;
  }
}

export function appReady(): void {
  void post('journey/ready').catch(() => undefined);
}
