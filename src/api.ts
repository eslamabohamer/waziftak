// Shared API client: JSON fetch with bearer token, throws Error with .status/.code.
export async function apiFetch(path: string, token: string | null, opts: { method?: string; body?: unknown } = {}): Promise<any> {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & { status?: number; code?: string };
    err.status = res.status; err.code = data.code;
    throw err;
  }
  return data;
}
