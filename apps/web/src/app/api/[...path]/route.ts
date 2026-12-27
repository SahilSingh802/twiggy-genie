const allowedPaths = new Set([
  '/api/session/bootstrap',
  '/api/session/logout',
  '/api/agent/messages',
]);

export async function POST(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (!allowedPaths.has(path)) {
    return Response.json(
      { data: null, error: { code: 'NOT_FOUND', message: 'API endpoint not found.' } },
      { status: 404 },
    );
  }

  const serverUrl = process.env['API_SERVER_URL'];
  if (!serverUrl) {
    return Response.json(
      { data: null, error: { code: 'API_CONFIG_ERROR', message: 'The API server is not configured.' } },
      { status: 503 },
    );
  }

  try {
    const headers = new Headers();
    for (const header of ['accept', 'content-type', 'cookie', 'origin']) {
      const value = request.headers.get(header);
      if (value !== null) headers.set(header, value);
    }

    const upstream = await fetch(new URL(path, serverUrl), {
      method: 'POST',
      headers,
      body: await request.arrayBuffer(),
      cache: 'no-store',
      signal: AbortSignal.any([
        request.signal,
        AbortSignal.timeout(150_000),
      ]),
    });
    const responseHeaders = new Headers();
    for (const header of [
      'cache-control',
      'content-type',
      'set-cookie',
      'x-accel-buffering',
    ]) {
      const value = upstream.headers.get(header);
      if (value !== null) responseHeaders.set(header, value);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return Response.json(
      { data: null, error: { code: 'API_UNAVAILABLE', message: 'The API server is unavailable.' } },
      { status: 502 },
    );
  }
}
