// Details and Fact: Settings' disclosure for technical words, shared with
// cards that must not depend on the app store (the relay storage card).
import { Collapsible } from "@base-ui/react/collapsible";
import { IconChevronDown } from "@tabler/icons-react";
import type { ReactNode } from "react";

/** Details: technical words (addresses, keys, paths, commands) behind one toggle. */
export function Details({ label = "Details", children, className = "", onOpen }: { label?: string; children: ReactNode; className?: string; onOpen?: () => void }) {
  return (
    <Collapsible.Root className={className} onOpenChange={(open) => { if (open) onOpen?.(); }}>
      <Collapsible.Trigger className="group -mx-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[14px] font-semibold text-muted hover:text-ink">
        {label}
        <IconChevronDown size={16} className="transition-transform duration-200 group-data-[panel-open]:rotate-180 motion-reduce:transition-none" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="mt-1 space-y-1.5 text-[14px] text-text-2">{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** Fact: one technical line inside Details, wrapped and selectable. */
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(84px,auto)_1fr] gap-x-3">
      <span className="font-semibold text-muted">{name}</span>
      <span className="min-w-0 select-text break-all [font-family:monospace] text-[14px] leading-5 text-ink">{children}</span>
    </div>
  );
}
