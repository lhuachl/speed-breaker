/**
 * Lectura de los correos del stack de pruebas (web/e2e/compose.yml publica
 * Mailpit en 58026). Contra `make up`: `E2E_MAILPIT_URL=http://localhost:8025`.
 */
const MAILPIT = (
	process.env.E2E_MAILPIT_URL ?? "http://localhost:58026"
).replace(/\/+$/, "");

/** Texto de los correos enviados a `email`, del más reciente al más antiguo. */
export async function mailsTo(email: string): Promise<string[]> {
	const search = await fetch(
		`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
	);
	const found = (await search.json()) as { messages?: { ID: string }[] };
	return Promise.all(
		(found.messages ?? []).map(async ({ ID }) => {
			const message = await fetch(`${MAILPIT}/api/v1/message/${ID}`);
			return ((await message.json()) as { Text?: string }).Text ?? "";
		}),
	);
}

/**
 * Espera hasta que `email` tenga al menos `count` correos que contengan `needle`
 * y devuelve el más reciente.
 */
export async function waitForMail(
	email: string,
	needle: string,
	count = 1,
): Promise<string> {
	const deadline = Date.now() + 30_000;
	while (Date.now() < deadline) {
		const matching = (await mailsTo(email)).filter((t) => t.includes(needle));
		if (matching.length >= count && matching[0]) return matching[0];
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`No mail with ${needle} for ${email} in ${MAILPIT}`);
}

/**
 * Ruta (con su query) del último enlace de verificación enviado a `email`. Se
 * devuelve sin origen: las pruebas la abren contra su propio `baseURL`.
 */
export async function verificationPath(
	email: string,
	count = 1,
): Promise<string> {
	const text = await waitForMail(email, "/verificar?", count);
	const link = /https?:\/\/\S+\/verificar\?\S+/.exec(text)?.[0];
	if (!link) throw new Error(`No verification link in the mail to ${email}`);
	const url = new URL(link);
	return `${url.pathname}${url.search}`;
}
