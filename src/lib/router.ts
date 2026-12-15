import {match, compile} from "path-to-regexp";
import {derived, type Readable, type Writable} from 'svelte/store';
import type {
  MatchedRoute,
  RouteParams,
  Routes,
  RoutesImpl,
  ResolvedRouteComponent,
  RouteDefinition,
  RouteTranslations,
  ErroneousRouteStore, ResolvedRouteStore
} from "./types";
import {resolvedRoute} from "./store";

function setResolvedRoute(path: string, state?: any, search?: string): void {
  resolvedRoute.set({
    path,
    segments: path.split('/').filter(Boolean),
    state,
    search: search || window.location.search
  });
}

function setUnresolvedStore(store: Writable<ResolvedRouteStore | null> | undefined, remaining: string[], state?: any, search?: string): void {
  store?.set({
    path: remaining.length > 0 ? '/' + remaining.join('/') : '/',
    segments: remaining,
    state,
    search
  });
}

function createMatchedRoute(params: RouteParams, name: string, component: any, guard?: any, props?: any): MatchedRoute {
  return {
    params,
    name,
    component,
    guard,
    props
  };
}

async function loadComponent(component: () => Promise<any>, params: RouteParams, state: any, name: string, hasRemaining: boolean, set: any, cachedName: string | null, cachedComponent: any, search?: string, customProps?: () => any): Promise<{name: string, component: any}> {
  try {
    const module = await component();
    const searchParams = !hasRemaining ? Object.fromEntries(new URLSearchParams(search || '')) : undefined;
    const additionalProps = customProps ? (typeof customProps === 'function' ? customProps() : customProps) : null;
    const finalProps = additionalProps ? { 
      ...additionalProps,
      route: {
        params,
        state,
        search: searchParams
      }
    } : {
      route: {
        params,
        state,
        search: searchParams
      }
    };
    set({
      component: module.default,
      props: finalProps,
      name,
      loading: false,
      hasRemaining
    });
    return {name, component: module.default};
  } catch {
    set({
      component: null,
      props: null,
      name: '__error',
      loading: false,
      hasRemaining: false
    });
    return {name: '', component: null};
  }
}

export class Config {
  static routes: RoutesImpl
  static currentPath: string
  static isInitialized: boolean = false
  static translations: Record<string, RouteTranslations> = {}
  static canonicalPatterns: Record<string, string> = {}
  static defaultLocale?: string
  static locale?: string
}

function isValidRoutePattern(pattern: string): boolean {
  if (!pattern) return false;
  if (pattern === '/') return true;

  try {
    match(pattern, {decode: decodeURIComponent});
    return true;
  } catch {
    return false;
  }
}

function validateRoutes(routes: Routes): void {
  for (const [pattern] of Object.entries(routes)) {
    if (!isValidRoutePattern(pattern)) {
      throw new Error(`Invalid route pattern: ${pattern}`);
    }
  }
}

export function expandTranslations(routes: Routes): Routes {
  const result: Routes = {...routes};

  for (const [pattern, routeDefinition] of Object.entries(routes)) {
    if (typeof routeDefinition !== 'object' || !routeDefinition.translations) continue;

    Config.translations[pattern] = routeDefinition.translations;

    for (const translated of Object.values(routeDefinition.translations)) {
      if (translated in result) {
        throw new Error(`Route translation ${translated} of ${pattern} collides with an existing route`);
      }
      Config.canonicalPatterns[translated] = pattern;
      result[translated] = routeDefinition;
    }
  }

  return result;
}

function convertRoutesToRouteData(routes: Routes, parentRoute?: string): RoutesImpl {
  const result: RoutesImpl = {};
  let expressionCounter = 1;
  
  for (const [pattern, routeDefinition] of Object.entries(routes)) {
    if (typeof routeDefinition === 'string') {
      result[pattern] = routeDefinition;
    } else {
      const segments = pattern.split('/').filter(Boolean);
      let routeName: string;
      
      if (segments.length === 0) {
        routeName = 'index';
      } else {
        const firstSegment = segments[0];
        if (/^[a-zA-Z0-9_-]+$/.test(firstSegment)) {
          routeName = firstSegment;
        } else {
          routeName = `expression${expressionCounter++}`;
        }
      }
      
      if (typeof routeDefinition === 'function') {
        result[pattern] = {
          name: routeName,
          component: routeDefinition,
          parentRoute: parentRoute || ''
        };
      } else {
        result[pattern] = {
          ...routeDefinition,
          name: routeDefinition.name || routeName,
          parentRoute: parentRoute || ''
        };
      }
    }
  }
  
  return result;
}

function appendToConfigRoutes(processedRoutes: RoutesImpl, parentRoute?: string): void {
  if (!Config.routes) {
    Config.routes = processedRoutes;
  } else {
    for (const [pattern, routeData] of Object.entries(processedRoutes)) {
      if (typeof routeData !== 'string' && parentRoute) {
        routeData.parentRoute = parentRoute;
      }
      Config.routes[pattern] = routeData;
    }
  }
}

function compareRoutePatterns(a: string, b: string): number {
  if (a.length !== b.length) {
    return b.length - a.length;
  }

  const segmentsA = a.split('/').filter(Boolean);
  const segmentsB = b.split('/').filter(Boolean);
  if (segmentsA.length !== segmentsB.length) {
    return segmentsB.length - segmentsA.length;
  }

  for (let i = 0; i < Math.min(segmentsA.length, segmentsB.length); i++) {
    const isParamA = segmentsA[i].startsWith(':');
    const isParamB = segmentsB[i].startsWith(':');
    if (isParamA !== isParamB) {
      return isParamA ? 1 : -1;
    }
  }

  return 0;
}

function matchRoutePattern(path: string, routes: Routes | RoutesImpl = Config.routes || {}): {
  pattern: string;
  params: RouteParams;
  remaining: string[];
} | null {
  const segments = path.split('/').filter(Boolean);
  const sortedRouteKeys = Object.keys(routes)
    .filter(isValidRoutePattern)
    .sort(compareRoutePatterns);

  for (const pattern of sortedRouteKeys) {
    const routeSegments = pattern.split('/').filter(Boolean);
    if (routeSegments.length > segments.length) continue;

    const testPath = routeSegments.length === 0 ? '/' : '/' + segments.slice(0, routeSegments.length).join('/');
    const result = match(pattern, {decode: decodeURIComponent})(testPath);
    if (result) {
      return {pattern, params: result.params as RouteParams, remaining: segments.slice(routeSegments.length)};
    }
  }

  return null;
}

export function pathLocale(path: string, routes?: Routes | RoutesImpl): string | undefined {
  const matched = matchRoutePattern(new URL(path, window.location.origin).pathname, routes);
  if (!matched) return undefined;

  const canonical = Config.canonicalPatterns[matched.pattern];
  if (canonical) {
    return Object.entries(Config.translations[canonical]).find(([, translated]) => translated === matched.pattern)?.[0];
  }

  return Config.translations[matched.pattern] ? Config.defaultLocale : undefined;
}

export function localizePath(path: string, locale: string): string {
  const url = new URL(path, window.location.origin);
  const matched = matchRoutePattern(url.pathname);
  if (!matched) return path;

  const canonical = Config.canonicalPatterns[matched.pattern] || matched.pattern;
  const translations = Config.translations[canonical];
  if (!translations) return path;

  const target = translations[locale] || canonical;
  if (target === matched.pattern) return path;

  const base = compile(target)(matched.params);
  const remaining = matched.remaining.length ? '/' + matched.remaining.join('/') : '';
  return (base === '/' && remaining ? remaining : base + remaining) + url.search + url.hash;
}

export function matchPath(path: string, pattern: string, end: boolean = true): boolean {
  const pathname = new URL(path, window.location.origin).pathname;
  const canonical = Config.canonicalPatterns[pattern] || pattern;
  const patterns = [canonical, ...Object.values(Config.translations[canonical] || {})];
  return patterns.some((candidate) => !!match(candidate, {decode: decodeURIComponent, end})(pathname));
}

export function localizeCurrentRoute(locale: string): void {
  Config.locale = locale;
  if (!pathLocale(window.location.pathname)) return;

  const current = window.location.pathname + window.location.search + window.location.hash;
  const target = localizePath(current, locale);
  if (target === current) return;

  const url = new URL(target, window.location.origin);
  history.replaceState(history.state, "", target);
  Config.currentPath = url.pathname;
  setResolvedRoute(url.pathname, history.state, url.search);
}

export function resolveRoute(segments: string[], routes: Routes): {
  matched: MatchedRoute | null;
  remaining: string[];
} {
  if (segments.length === 0) {
    if (routes['/']) {
      const routeData = routes['/'];
      if (typeof routeData === 'string') {
        const redirectSegments = routeData.split('/').filter(Boolean);
        return resolveRoute(redirectSegments, routes);
      } else if (typeof routeData === 'function') {
        return {
          matched: createMatchedRoute({}, '/', routeData, undefined, undefined),
          remaining: []
        };
      } else if ("name" in routeData && "component" in routeData) {
        return {
          matched: createMatchedRoute({}, routeData.name, routeData.component, routeData.guard, routeData.props),
          remaining: []
        };
      }
    }
    return {matched: null, remaining: []};
  }

  const sortedRouteKeys = Object.keys(routes)
    .filter(isValidRoutePattern)
    .sort(compareRoutePatterns);

  for (const routePath of sortedRouteKeys) {
    const routeSegments = routePath.split('/').filter(Boolean);

    if (routeSegments.length > segments.length) {
      continue;
    }

    const testPath = routeSegments.length === 0 ? '/' : '/' + segments.slice(0, routeSegments.length).join('/');

    try {
      const matchFn = match(routePath, {decode: decodeURIComponent});
      const result = matchFn(testPath);

      if (result) {
        const routeData = routes[routePath];
        const remaining = segments.slice(routeSegments.length);

        if (typeof routeData === 'string') {
          const redirectSegments = routeData.split('/').filter(Boolean);
          return resolveRoute([...redirectSegments, ...remaining], routes);
        } else if (typeof routeData === 'function') {
          return {
            matched: createMatchedRoute(result.params as RouteParams, routePath, routeData, undefined, undefined),
            remaining
          };
        } else if ("name" in routeData && "component" in routeData) {
          return {
            matched: createMatchedRoute(result.params as RouteParams, routeData.name, routeData.component, routeData.guard, routeData.props),
            remaining
          };
        }
      }
    } catch {
      continue;
    }
  }

  return {matched: null, remaining: segments};
}


export function initRouter(parentRoute: string | undefined, routes: Routes): void {
  if (typeof window === 'undefined') return;

  validateRoutes(routes);
  const processedRoutes = convertRoutesToRouteData(routes, parentRoute);
  appendToConfigRoutes(processedRoutes, parentRoute);

  if (Config.isInitialized) {
    return;
  }

  Config.isInitialized = true;
  
  window.addEventListener("popstate", (event) => {
    setResolvedRoute(window.location.pathname, event.state, window.location.search);
    if (event.state && typeof event.state.scrollX === 'number' && typeof event.state.scrollY === 'number') {
      requestAnimationFrame(() => window.scrollTo(event.state.scrollX, event.state.scrollY));
    }
  });

  document.body.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

    const anchor = (e.target as HTMLElement).closest('a');
    if (!anchor || !anchor.href || !anchor.href.startsWith(window.location.origin)) return;

    if (
      anchor.hasAttribute('download') ||
      anchor.hasAttribute('target') ||
      anchor.getAttribute('rel')?.includes('external') ||
      anchor.hasAttribute('data-no-routing')
    ) return;

    const href = Config.locale ? localizePath(anchor.href, Config.locale) : anchor.href;
    const url = new URL(href, window.location.origin);

    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      if (!url.hash) return;
      e.preventDefault();
      history.pushState(null, "", href);
      const id = decodeURIComponent(url.hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
      return;
    }

    e.preventDefault();

    history.replaceState(
      { ...history.state, scrollX: window.scrollX, scrollY: window.scrollY },
      ""
    );

    setResolvedRoute(url.pathname, null, url.search);
    history.pushState(null, "", href);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  });
}

export function createRouteResolver(resolveStore: Readable<ResolvedRouteStore | null>, routes: Routes, unresolvedStore?: Writable<ResolvedRouteStore | null>): Readable<ResolvedRouteComponent> {
  let cachedName: string | null = null;
  let cachedComponent: any = null;
  
  return derived(resolveStore, (store, set) => {
    if (!store) {
      set({ component: null, props: null, name: '', loading: false, hasRemaining: false });
      return;
    }
    
    const result = resolveRoute(store.segments, routes);
    
    if (result.matched) {
      const {component, params, name, guard, props: customProps} = result.matched;
      
      const hasCachedComponent = cachedName === name && cachedComponent;
      
      if (guard) {
        (async () => {
          try {
            const guardResult = await guard();
            
            if (guardResult) {
              cachedName = null;
              cachedComponent = null;
              
              if (typeof guardResult === 'string') {
                history.replaceState(null, "", guardResult);
                setResolvedRoute(guardResult);
              } else if (guardResult && typeof guardResult === 'object' && 'path' in guardResult) {
                history.replaceState(guardResult.state || null, "", guardResult.path);
                setResolvedRoute(guardResult.path, guardResult.state);
              }
              return;
            }
            
            if (hasCachedComponent) {
              setUnresolvedStore(unresolvedStore, result.remaining, store.state, store.search);
              
              const additionalProps = customProps ? (typeof customProps === 'function' ? customProps() : customProps) : null;
              const finalProps = additionalProps ? { 
                ...additionalProps,
                route: {
                  params,
                  state: store.state,
                  search: !result.remaining.length ? Object.fromEntries(new URLSearchParams(store.search || '')) : undefined
                }
              } : {
                route: {
                  params,
                  state: store.state,
                  search: !result.remaining.length ? Object.fromEntries(new URLSearchParams(store.search || '')) : undefined
                }
              };
              
              set({
                component: cachedComponent,
                props: finalProps,
                name,
                loading: false,
                hasRemaining: result.remaining.length > 0
              });
            } else {
              set({ component: null, props: null, name: '', loading: true, hasRemaining: result.remaining.length > 0 });
              
              setUnresolvedStore(unresolvedStore, result.remaining, store.state, store.search);
              
              const loaded = await loadComponent(component, params, store.state, name, result.remaining.length > 0, set, cachedName, cachedComponent, store.search, customProps);
              cachedName = loaded.name;
              cachedComponent = loaded.component;
            }
          } catch {
            cachedName = null;
            cachedComponent = null;
            set({
              component: null,
              props: null,
              name: '__error',
              loading: false,
              hasRemaining: false
            });
          }
        })();
      } else if (hasCachedComponent) {
        setUnresolvedStore(unresolvedStore, result.remaining, store.state, store.search);
        
        const additionalProps = customProps ? (typeof customProps === 'function' ? customProps() : customProps) : null;
        const props = {
          route: {
            params,
            state: store.state,
            search: !result.remaining.length ? Object.fromEntries(new URLSearchParams(store.search || '')) : undefined
          }
        };
        const finalProps = additionalProps ? { ...additionalProps, ...props } : props;
        
        set({
          component: cachedComponent,
          props: finalProps,
          name,
          loading: false,
          hasRemaining: result.remaining.length > 0
        });
      } else {
        set({ component: null, props: null, name: '', loading: true, hasRemaining: result.remaining.length > 0 });
        
        (async () => {
          setUnresolvedStore(unresolvedStore, result.remaining, store.state, store.search);
          
          const loaded = await loadComponent(component, params, store.state, name, result.remaining.length > 0, set, cachedName, cachedComponent, store.search, customProps);
          cachedName = loaded.name;
          cachedComponent = loaded.component;
        })();
      }
    } else {
      cachedName = null;
      cachedComponent = null;
      set({
        component: null,
        props: null,
        name: '__not_found',
        loading: false,
        hasRemaining: false
      });
    }
  }, { component: null, props: null, name: '', loading: true, hasRemaining: false } as ResolvedRouteComponent);
}

export function createErrorHandler(errorStore: Readable<ErroneousRouteStore>, fallback?: RouteDefinition): Readable<ResolvedRouteComponent> {
  return derived(errorStore, (store, set) => {
    if (!store || !fallback) {
      set({ component: null, props: null, name: '', loading: false, hasRemaining: false } as ResolvedRouteComponent);
      return;
    }

    set({ component: null, props: null, name: '__fallback', loading: true, hasRemaining: false } as ResolvedRouteComponent);

    if (typeof fallback === 'function') {
      fallback().then((module: any) => {
        set({
          component: module.default,
          props: {
            route: {
              error: store,
            }
          },
          name: '__fallback',
          loading: false,
          hasRemaining: false
        });
      });
    } else if (typeof fallback === 'string') {
      set({ component: null, props: null, name: '__redirect', loading: false, hasRemaining: false } as ResolvedRouteComponent);
    } else if ("component" in fallback) {
      fallback.component().then((module: any) => {
        set({
          component: module.default,
          props: {
            route: {
              error: store,
            }
          },
          name: '__fallback',
          loading: false,
          hasRemaining: false
        });
      });
    }
  }, { component: null, props: null, name: '', loading: false, hasRemaining: false } as ResolvedRouteComponent);
}

export function navigate(target: string, state?: any) {
  const path = Config.locale ? localizePath(target, Config.locale) : target;
  history.replaceState(
    { ...history.state, scrollX: window.scrollX, scrollY: window.scrollY },
    ""
  );

  const url = new URL(path, window.location.origin);
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    history.pushState(state || null, "", path);
    if (url.hash) {
      const id = decodeURIComponent(url.hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
    return;
  }
  Config.currentPath = url.pathname;
  setResolvedRoute(url.pathname, state, url.search);
  history.pushState(state || null, "", path);
  requestAnimationFrame(() => window.scrollTo(0, 0));
}
