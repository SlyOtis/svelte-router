import type {SvelteComponent} from "svelte";
import type {RouteDefinition, Routes} from "./types";

export interface RouterProps {
    routes: Routes
    fallback?: RouteDefinition
    locale?: string | null
    defaultLocale?: string
}

export default class Router extends SvelteComponent<RouterProps> {}