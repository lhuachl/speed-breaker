import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { supportedTimeZones } from "@/lib/time";
import { cn } from "@/lib/utils";

interface TimeZoneFieldProps {
	id: string;
	value: string;
	onChange: (zone: string) => void;
	invalid?: boolean;
	describedBy?: string;
}

/**
 * Selector de zona IANA con búsqueda (hay ~400). Lo usan el registro y, más
 * adelante, Ajustes (perfil y workspace).
 */
export function TimeZoneField({
	id,
	value,
	onChange,
	invalid,
	describedBy,
}: TimeZoneFieldProps) {
	const [open, setOpen] = useState(false);
	const zones = useMemo(() => supportedTimeZones(), []);

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					id={id}
					type="button"
					variant="outline"
					role="combobox"
					aria-expanded={open}
					aria-invalid={invalid}
					aria-describedby={describedBy}
					className="h-9 w-full justify-between px-3 text-sm font-normal tracking-normal normal-case"
				>
					<span className="truncate">
						{value ? value.replaceAll("_", " ") : "Elige una zona"}
					</span>
					<ChevronsUpDownIcon aria-hidden="true" className="text-paper-4" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				className="w-[var(--radix-popover-trigger-width)] p-0"
			>
				<Command>
					<CommandInput placeholder="Busca una ciudad: Madrid, La Paz…" />
					<CommandList className="max-h-64">
						<CommandEmpty>Ninguna zona coincide.</CommandEmpty>
						<CommandGroup>
							{zones.map((zone) => (
								<CommandItem
									key={zone}
									value={zone}
									keywords={[zone.replaceAll("_", " ")]}
									onSelect={() => {
										onChange(zone);
										setOpen(false);
									}}
								>
									<CheckIcon
										aria-hidden="true"
										className={cn(
											"text-ink-amarillo",
											zone === value ? "opacity-100" : "opacity-0",
										)}
									/>
									{zone.replaceAll("_", " ")}
								</CommandItem>
							))}
						</CommandGroup>
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}
