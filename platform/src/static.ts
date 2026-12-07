export interface StaticFile { readonly body: string; readonly contentType: string }
declare const __STATIC_ASSETS__: Readonly<Record<string, StaticFile>> | undefined;
export function serveStatic(path: string): Response {
  const files = typeof __STATIC_ASSETS__ === "undefined" ? {} : __STATIC_ASSETS__;
  const file = files[path] ?? (path === "/" || !path.split("/").pop()?.includes(".") ? files["/index.html"] : undefined);
  if (!file) return new Response("Build the web client with npm run build.", { status: 404 });
  return new Response(file.body, { headers: { "Content-Type": file.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'", "Referrer-Policy": "no-referrer" } });
}
