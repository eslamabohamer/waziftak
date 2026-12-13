// Adapter between Next.js Route Handlers (Web Request/Response) and the
// platform's existing API handlers in server/handlers/*.js, which keep
// their proven (req, res) shape and full test coverage. Public URLs,
// methods, status codes and response bodies are unchanged by the
// Next.js migration — this file only translates the transport.
type LegacyHandler = (req: any, res: any) => Promise<unknown> | unknown;

export function toRouteHandler(handler: LegacyHandler) {
  return async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    let body: unknown = {};
    if (!['GET', 'HEAD'].includes(request.method)) {
      const text = await request.text();
      if (text) {
        try { body = JSON.parse(text); } catch { body = text; }
      }
    }
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    const req = {
      method: request.method,
      url: url.pathname + url.search,
      query: Object.fromEntries(url.searchParams.entries()),
      headers,
      body,
    };
    let status = 200;
    const resHeaders = new Headers();
    let payload = '';
    const res: any = {
      statusCode: 200,
      writableEnded: false,
      setHeader(name: string, value: string) { resHeaders.set(name, value); },
      status(code: number) { status = code; res.statusCode = code; return res; },
      json(value: unknown) { payload = JSON.stringify(value); res.writableEnded = true; return res; },
      end(value?: string) {
        if (value !== undefined) payload = String(value);
        status = res.statusCode || status;
        res.writableEnded = true;
        return res;
      },
    };
    await handler(req, res);
    if (!resHeaders.has('content-type')) resHeaders.set('content-type', 'application/json');
    return new Response(payload || null, { status, headers: resHeaders });
  };
}

export const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;
