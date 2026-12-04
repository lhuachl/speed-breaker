import { MenuIcon, SearchIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { TimerStrip } from "@/components/timer/TimerStrip";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import { Toaster } from "@/components/ui/sonner";
import { usePathname } from "@/lib/navigation";
import { CommandPalette, usePaletteHotkey } from "./CommandPalette";
import { island } from "./Providers";
import { RailContent } from "./RailContent";

interface TopBarProps {
	ws: string;
	initialPath: string;
}

/**
 * Barra superior de 64 px: buscador ⌘K a la izquierda y la franja del
 * temporizador a la derecha (acción primaria). En pantallas < 1024 px abre el
 * riel como panel lateral; en < 640 px la franja baja a una barra fija
 * inferior para que siga a mano.
 */
function TopBar({ ws, initialPath }: TopBarProps) {
	const pathname = usePathname(initialPath);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const togglePalette = useCallback(() => setPaletteOpen((open) => !open), []);
	usePaletteHotkey(togglePalette);

	return (
		<>
			<div className="flex h-16 items-center gap-3 px-4 sm:gap-4 lg:px-7">
				<Button
					variant="ghost"
					size="icon"
					className="lg:hidden"
					aria-label="Abrir el menú"
					onClick={() => setMenuOpen(true)}
				>
					<MenuIcon aria-hidden="true" className="size-5" />
				</Button>
				<button
					type="button"
					onClick={() => setPaletteOpen(true)}
					className="flex h-10 min-w-0 flex-1 items-center gap-3 border border-field px-3.5 text-left text-paper-4 hover:border-paper-3 hover:text-paper-3 sm:max-w-[460px]"
					aria-label="Buscar o ejecutar (⌘K)"
					aria-keyshortcuts="Meta+K Control+K"
				>
					<SearchIcon aria-hidden="true" className="size-4 shrink-0" />
					<span className="truncate">Buscar o ejecutar…</span>
					<kbd className="ml-auto hidden border border-rule px-1.5 py-0.5 font-sans text-[11px] text-paper-3 sm:inline">
						⌘K
					</kbd>
				</button>
				<div className="ml-auto hidden min-w-0 sm:flex">
					<TimerStrip ws={ws} className="max-w-[min(560px,52vw)]" />
				</div>
			</div>

			<div className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-ground sm:hidden">
				<TimerStrip ws={ws} compact className="w-full" />
			</div>

			<Sheet open={menuOpen} onOpenChange={setMenuOpen}>
				<SheetContent
					side="left"
					className="w-[280px] border-r border-rule p-0"
				>
					<SheetTitle className="sr-only">Menú</SheetTitle>
					<SheetDescription className="sr-only">
						Workspace, secciones y proyectos activos.
					</SheetDescription>
					<RailContent
						ws={ws}
						pathname={pathname}
						onNavigate={() => setMenuOpen(false)}
					/>
				</SheetContent>
			</Sheet>

			<CommandPalette
				ws={ws}
				open={paletteOpen}
				onOpenChange={setPaletteOpen}
			/>
			<Toaster />
		</>
	);
}

export default island(TopBar);
