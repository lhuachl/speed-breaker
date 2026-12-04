import { type RefObject, useEffect, useLayoutEffect } from "react";

function fitHeight(node: HTMLTextAreaElement) {
	node.style.height = "auto";
	node.style.height = `${node.scrollHeight}px`;
}

/**
 * Un `<textarea>` que crece con su texto. Se mide al cambiar el texto, al
 * cambiar el ancho y cuando terminan de cargar las fuentes (Anton y Archivo
 * cambian la altura de cada línea).
 */
export function useAutosize(
	ref: RefObject<HTMLTextAreaElement | null>,
	value: string,
) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: se mide de nuevo cada vez que cambia el texto
	useLayoutEffect(() => {
		if (ref.current) fitHeight(ref.current);
	}, [ref, value]);

	useEffect(() => {
		const node = ref.current;
		if (!node) return;
		let alive = true;
		void document.fonts?.ready.then(() => {
			if (alive) fitHeight(node);
		});
		const onFonts = () => fitHeight(node);
		document.fonts?.addEventListener?.("loadingdone", onFonts);
		let observer: ResizeObserver | undefined;
		if (typeof ResizeObserver !== "undefined") {
			let width = node.clientWidth;
			observer = new ResizeObserver(() => {
				if (node.clientWidth === width) return;
				width = node.clientWidth;
				fitHeight(node);
			});
			observer.observe(node);
		}
		return () => {
			alive = false;
			document.fonts?.removeEventListener?.("loadingdone", onFonts);
			observer?.disconnect();
		};
	}, [ref]);
}
