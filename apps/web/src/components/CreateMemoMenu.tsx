import type { ReactElement } from "react";
import type { NoteCreateKind } from "@edgeever/shared";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CreateMemoTypeItems } from "./CreateMemoTypeItems";

export function CreateMemoMenu({ children, onCreateMemo, onOpenTemplates, onOpenImport }: {
  children: ReactElement;
  onCreateMemo: (kind?: NoteCreateKind) => void;
  onOpenTemplates?: () => void;
  onOpenImport?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-60 overflow-y-auto">
        <CreateMemoTypeItems onCreateMemo={onCreateMemo} onOpenTemplates={onOpenTemplates} onOpenImport={onOpenImport} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
