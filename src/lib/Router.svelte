<script lang="ts">
  import {onMount, getContext, setContext, untrack} from 'svelte';
  import {writable} from 'svelte/store';
  import {createRouteResolver, createErrorHandler, initRouter, expandTranslations, pathLocale, localizeCurrentRoute, Config} from './router';
  import {resolvedRoute, erroneousRoute, currentRoute} from './store';
  import type {RouteDefinition, Routes, RouterContext, ResolvedRouteStore, ErroneousRouteStore} from './types';

  let {routes: routeDefinitions, fallback, children, locale = $bindable(), defaultLocale}: { routes: Routes, fallback: RouteDefinition, children: any, locale?: string | null, defaultLocale?: string } = $props()

  const routes = expandTranslations(routeDefinitions);

  const {
    resolveStore,
    errorStore,
    isRoot,
    parentRoute
  }: RouterContext = getContext('sly-router') || {
    resolveStore: resolvedRoute,
    errorStore: erroneousRoute,
    isRoot: true
  };

  if (isRoot) {
    Config.defaultLocale = defaultLocale;
    const initialLocale = pathLocale(window.location.pathname, routes);
    if (initialLocale) locale = initialLocale;
  }

  $effect(() => {
    if (isRoot && locale) localizeCurrentRoute(locale);
  });

  const unresolvedRoute = writable<ResolvedRouteStore | null>(null);
  const routeError = writable<ErroneousRouteStore>(null);

  const resolvedComponent = createRouteResolver(resolveStore, routes, unresolvedRoute);
  const fallbackComponent = createErrorHandler(errorStore, fallback);

  const myMatchedPath = $derived.by(() => {
    if (!$resolveStore || !$unresolvedRoute) return parentRoute || '';
    const fullPath = $resolvedRoute.path;
    const remainingPath = $unresolvedRoute.path;
    return fullPath.slice(0, fullPath.length - remainingPath.length) || '/';
  });

  setContext('sly-router', {
    resolveStore: unresolvedRoute,
    errorStore: routeError,
    isRoot: false,
    parentRoute: myMatchedPath
  });

  $effect(() => {
    if ($resolvedComponent.component && !$resolvedComponent.loading && !$resolvedComponent.hasRemaining) {
      const routeLocale = pathLocale($resolvedRoute.path);
      currentRoute.set({
        path: $resolvedRoute.path,
        params: $resolvedComponent.props?.route?.params || {},
        parentPath: parentRoute || '',
        locale: routeLocale
      });
      if (isRoot && routeLocale && routeLocale !== untrack(() => locale)) {
        locale = routeLocale;
        Config.locale = routeLocale;
      }
    }
  });


  onMount(() => {
    if (isRoot) {
      initRouter(parentRoute, routes);
      resolvedRoute.set({
        path: window.location.pathname,
        segments: window.location.pathname.split('/').filter(Boolean),
        search: window.location.search
      });
    }
  });

  const activeProps = $derived($fallbackComponent.props || $resolvedComponent.props);
  const isCompLoading = $derived($resolvedComponent.loading || $fallbackComponent.loading);
  const routeName = $derived.by(() => {
    return $fallbackComponent.name || $resolvedComponent.name || '';
  });
  let routeKey = $state('');
  let StableComp = $state<any>(null);
  let currentComponentConstructor = $state<any>(null);

  $effect(() => {
    const newComp = $fallbackComponent.component || $resolvedComponent.component;
    if (isCompLoading) return;
    const name = $fallbackComponent.name || $resolvedComponent.name || '';
    const search = $resolveStore?.search || '';
    if (newComp && newComp !== currentComponentConstructor) {
      currentComponentConstructor = newComp;
      StableComp = newComp;
    }
    routeKey = search ? `${name}-${search}` : name;
  });

  let debouncedLoading = $state(true);
  let showLoading = $state(true);
  let timeout: number | null | any = null;

  $effect(() => {
    if (timeout) clearTimeout(timeout);

    if (isCompLoading && !StableComp) {
      showLoading = true
      debouncedLoading = true
      return
    }
    
    if (StableComp && !isCompLoading) {
      debouncedLoading = false;
      showLoading = false
      return
    }

    timeout = setTimeout(() => {
      debouncedLoading = isCompLoading;
      showLoading = isCompLoading
    }, 1000);
  });
</script>

{#if debouncedLoading && showLoading && children}
    {@render children()}
{/if}
{#if StableComp}
    {#key routeKey}
        <StableComp {...activeProps}></StableComp>
    {/key}
{/if}