function routePath(href: string) {
  return href
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function isPasswordChangePath(href: string) {
  try {
    return decodeURI(routePath(href)).toLowerCase() === '/account/password';
  } catch {
    return false;
  }
}

export function safeReturnPath(value: unknown, fallback = '/') {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
    return fallback;
  }
  const containsControlCharacter = [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  });
  if (value.includes('\\') || containsControlCharacter) {
    return fallback;
  }
  try {
    const url = new URL(value, window.location.origin);
    if (
      url.origin !== window.location.origin ||
      url.pathname.startsWith('//') ||
      routePath(decodeURI(url.pathname)) === '/login'
    ) {
      return fallback;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export function passwordChangeSearch(value: unknown): { returnTo?: string } {
  const returnTo = safeReturnPath(value);
  return returnTo === '/' || isPasswordChangePath(returnTo) ? {} : { returnTo };
}

export function passwordChangeHref(value: unknown) {
  const query = new URLSearchParams(passwordChangeSearch(value)).toString();
  return query ? `/account/password?${query}` : '/account/password';
}
