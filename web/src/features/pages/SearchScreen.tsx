import { SearchIcon } from "lucide-react";
import {
	Fragment,
	type KeyboardEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspace } from "@/hooks/use-workspaces";
import { routes } from "@/lib/routes";
import { type SearchHit, useSearch } from "./hooks";
import { PageIcon } from "./PageIcon";
import { PagePath } from "./PagePath";
import { snippetParts } from "./snippet";

const MAX_QUERY = 200;

function useDebounced<T>(value: T, ms: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const id = window.setTimeout(() => setDebounced(value), ms);
		return () => window.clearTimeout(id);
	}, [value, ms]);
	return debounced;
}

/**
 * Búsqueda en todas las páginas (`GET /search`): sin tildes y por prefijo.
 * La consulta vive en la URL (`?q=`). ↓ desde el campo baja a los
 * resultados; ↑/↓ los recorren; Intro abre.
 */
export function SearchScreen({
	ws,
	initialQuery,
}: {
	ws: string;
	initialQuery: string;
}) {
	const { notFound } = useWorkspace(ws);
	const [query, setQuery] = useState(initialQuery.slice(0, MAX_QUERY));
	const term = useDebounced(query.trim(), 250);
	const search = useSearch(ws, term, 30);
	const input = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLOListElement>(null);

	useEffect(() => {
		const url = new URL(window.location.href);
		if (term) url.searchParams.set("q", term);
		else url.searchParams.delete("q");
		window.history.replaceState(window.history.state, "", url);
	}, [term]);

	if (notFound) return <WorkspaceMissing />;

	const results = search.data?.data ?? [];
	const links = () =>
		Array.from(
			list.current?.querySelectorAll<HTMLAnchorElement>("a[data-result]") ?? [],
		);

	const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			const first = links()[0];
			if (first) {
				event.preventDefault();
				first.focus();
			}
		}
	};
	const onListKey = (event: KeyboardEvent<HTMLOListElement>) => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const all = links();
		const at = all.indexOf(document.activeElement as HTMLAnchorElement);
		if (at < 0) return;
		event.preventDefault();
		if (event.key === "ArrowUp" && at === 0) {
			input.current?.focus();
			return;
		}
		all[
			Math.min(
				all.length - 1,
				Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)),
			)
		]?.focus();
	};

	return (
		<div className="flex flex-col gap-8 p-4 sm:p-7">
			<h1 className="display text-[72px] leading-[0.82] sm:text-[104px] xl:text-[132px]">
				Buscar
			</h1>
			<search className="max-w-[46rem]">
				<form
					onSubmit={(event) => {
						event.preventDefault();
						links()[0]?.focus();
					}}
				>
					<label htmlFor="page-search" className="sr-only">
						Buscar en las páginas
					</label>
					<div className="flex h-14 items-center gap-3 border-2 border-field px-4 focus-within:border-ink-amarillo">
						<SearchIcon
							aria-hidden="true"
							className="size-5 shrink-0 text-paper-3"
						/>
						<input
							ref={input}
							id="page-search"
							type="search"
							// biome-ignore lint/a11y/noAutofocus: es la única tarea de la pantalla
							autoFocus
							value={query}
							maxLength={MAX_QUERY}
							autoComplete="off"
							placeholder="Palabras de un título o de un bloque…"
							onChange={(event) => setQuery(event.target.value)}
							onKeyDown={onInputKey}
							aria-describedby="search-help"
							className="h-full min-w-0 flex-1 bg-transparent text-[18px] text-paper outline-none placeholder:text-paper-4"
						/>
					</div>
					<p id="search-help" className="mt-2 text-xs text-paper-4">
						Sin tildes y por el principio de cada palabra: «cred» encuentra
						«Crédito». Usa comillas para una frase exacta y «-palabra» para
						excluir.
					</p>
				</form>
			</search>

			<section
				aria-labelledby="results-title"
				className="flex max-w-[46rem] flex-col gap-2"
			>
				<h2 id="results-title" className="sr-only">
					Resultados
				</h2>
				{!term ? (
					<p className="text-paper-3">
						Escribe para buscar en todas las páginas activas de este workspace.
					</p>
				) : search.isError ? (
					<ErrorNotice
						error={search.error}
						scope="pages.search"
						onRetry={() => search.refetch()}
					/>
				) : search.isLoading ? (
					<div
						className="flex flex-col gap-5"
						role="status"
						aria-label="Buscando"
					>
						{[0, 1, 2].map((i) => (
							<div key={i} className="flex flex-col gap-2">
								<Skeleton className="h-5 w-64" />
								<Skeleton className="h-4 w-full max-w-[560px]" />
							</div>
						))}
					</div>
				) : (
					<>
						<p className="text-sm text-paper-3" aria-live="polite">
							{results.length === 0
								? `Nada coincide con «${term}». Prueba con el principio de otra palabra.`
								: `${results.length} ${results.length === 1 ? "página" : "páginas"} con «${term}»`}
						</p>
						<ol ref={list} onKeyDown={onListKey} className="flex flex-col">
							{results.map((hit) => (
								<Result key={hit.page_id} ws={ws} hit={hit} />
							))}
						</ol>
					</>
				)}
			</section>
		</div>
	);
}

export function Snippet({ snippet }: { snippet: string | null | undefined }) {
	const parts = snippetParts(snippet);
	if (parts.length === 0) return null;
	return (
		<span className="text-[15px] leading-[1.6] text-paper-2">
			{parts.map((part, i) =>
				part.highlight ? (
					<mark
						// biome-ignore lint/suspicious/noArrayIndexKey: trozos de un fragmento, en orden fijo
						key={i}
						className="bg-ink-amarillo px-0.5 font-bold text-ground"
					>
						{part.text}
					</mark>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: trozos de un fragmento, en orden fijo
					<Fragment key={i}>{part.text}</Fragment>
				),
			)}
		</span>
	);
}

function Result({ ws, hit }: { ws: string; hit: SearchHit }) {
	const title = hit.title || "Sin título";
	return (
		<li className="flex flex-col gap-1 border-b border-rule-soft py-4">
			{hit.parent_id ? (
				<PagePath
					ws={ws}
					parentId={hit.parent_id}
					linked={false}
					className="text-paper-4"
				/>
			) : null}
			<a
				href={routes.page(ws, hit.page_id)}
				data-result
				className="flex w-fit items-center gap-2 text-[19px] font-extrabold text-paper hover:text-ink-amarillo hover:underline focus-visible:text-ink-amarillo"
			>
				<PageIcon icon={hit.icon} className="size-[18px] text-paper-3" />
				{title}
			</a>
			<Snippet snippet={hit.snippet} />
		</li>
	);
}

export default island(SearchScreen);
