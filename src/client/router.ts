import { useEffect, useState } from 'react';

// Hash routes: #/, #/new, #/attempt/12, #/history, #/topics.
const readRoute = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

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

export const navigate = (path: string) => {
  location.hash = path;
};
