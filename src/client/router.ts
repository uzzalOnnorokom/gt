import { useEffect, useState } from 'react';

// Hash routes such as #/, #/attempt/12 or #/bank/questions?topic=3&page=2.
export type Route = { path: string[]; query: URLSearchParams };
export type Query = Record<string, string | number | null | undefined>;

function readRoute(): Route {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: path.split('/').filter(Boolean), query: new URLSearchParams(query) };
}

export function useRoute() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const update = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return route;
}

/** Builds a hash link; empty query values are left out. */
export function href(path: string, query: Query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
  }
  const search = params.toString();
  return `#${path}${search ? `?${search}` : ''}`;
}

export const navigate = (path: string, query?: Query) => {
  location.hash = href(path, query);
};
