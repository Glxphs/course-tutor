// Store a canonical URL so a saved key is scoped to a single destination.
export function completionEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { /* Report a consistent error without echoing the input. */ }
  if (!url || url.username || url.password || url.hash || url.search ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && localEndpoint(url)))) {
    throw Object.assign(new Error('Enter an HTTPS API endpoint without credentials, query or fragment. HTTP is allowed on localhost.'), { kind: 'bad_request' });
  }
  const base = url.pathname.replace(/\/+$/, '') || '/v1';
  url.pathname = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  return url.href;
}

export function localEndpoint(url) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}
