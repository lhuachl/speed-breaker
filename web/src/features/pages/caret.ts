/**
 * ¿El cursor de un `<textarea>` está en su primera o en su última línea
 * visual? Se mide con un espejo invisible con los mismos estilos: el
 * navegador no da la posición del cursor en un campo de texto.
 */
const COPIED = [
	"boxSizing",
	"width",
	"fontFamily",
	"fontSize",
	"fontWeight",
	"fontStyle",
	"fontStretch",
	"fontVariant",
	"letterSpacing",
	"lineHeight",
	"paddingTop",
	"paddingRight",
	"paddingBottom",
	"paddingLeft",
	"borderTopWidth",
	"borderRightWidth",
	"borderBottomWidth",
	"borderLeftWidth",
	"textTransform",
	"textIndent",
	"wordSpacing",
	"tabSize",
] as const;

function caretTop(field: HTMLTextAreaElement, position: number): number {
	const style = window.getComputedStyle(field);
	const mirror = document.createElement("div");
	for (const prop of COPIED) mirror.style[prop] = style[prop];
	mirror.style.position = "absolute";
	mirror.style.visibility = "hidden";
	mirror.style.top = "0";
	mirror.style.left = "-9999px";
	mirror.style.whiteSpace = "pre-wrap";
	mirror.style.overflowWrap = "break-word";
	mirror.textContent = field.value.slice(0, position);
	const marker = document.createElement("span");
	marker.textContent = field.value.slice(position) || ".";
	mirror.appendChild(marker);
	document.body.appendChild(mirror);
	const top = marker.offsetTop;
	mirror.remove();
	return top;
}

export function caretLine(field: HTMLTextAreaElement): {
	first: boolean;
	last: boolean;
} {
	const position = field.selectionStart;
	if (field.selectionStart !== field.selectionEnd)
		return { first: false, last: false };
	if (field.value.length === 0) return { first: true, last: true };
	const here = caretTop(field, position);
	return {
		first: Math.abs(here - caretTop(field, 0)) < 2,
		last: Math.abs(here - caretTop(field, field.value.length)) < 2,
	};
}
