// Small helpers for answering requests.

export const pathOf = (req) => new URL(req.url, 'http://localhost').pathname;

/** Always returns true, meaning "this request has been answered". */
export function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
  return true;
}

export function sendImage(res, image, cacheControl) {
  if (image) res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': cacheControl });
  else res.writeHead(404);
  res.end(image ?? undefined);
  return true;
}

/** The text of a request, or null if it's longer than allowed. */
export async function readBody(req, longest) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > longest) return null;
  }
  return body;
}
