import type { ReactElement } from "react";
import { Component, FileText, GitFork, LayoutTemplate, PenTool, PieChart, Table2, Upload, Workflow } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { NoteCreateKind } from "@edgeever/shared";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export const CreateMemoMenu = ({
  children,
  tooltip,
  side = "bottom",
  align = "start",
  onCreateMemo,
  onOpenTemplates,
  onOpenImport,
}: {
  children: ReactElement;
  tooltip?: string;
  side?: "bottom" | "top" | "right";
  align?: "start" | "center" | "end";
  onCreateMemo: (kind?: NoteCreateKind) => void;
  onOpenTemplates?: () => void;
  onOpenImport?: () => void;
}) => {
  const { t } = useTranslation();
  const trigger = <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>;

  return (
    <DropdownMenu>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent side={side}>{tooltip}</TooltipContent>
        </Tooltip>
      ) : trigger}
      {/* Keep every type reachable when the viewport is shorter than the menu. */}
      <DropdownMenuContent side={side} align={align} sideOffset={8} className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-60 overflow-y-auto">
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo()}>
          <FileText className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.normalNote")}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("whiteboard")}>
          <PenTool className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("whiteboard.menuLabel")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("table")}>
          <Table2 className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("structuredTable.name")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("mind-map")}>
          <GitFork className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.mindMap")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("flowchart")}>
          <Workflow className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.flowchart")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("architecture")}>
          <Component className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.architecture")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("infographic")}>
          <PieChart className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("infographic.name")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={() => onCreateMemo("poster")}>
          <FileText className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("poster.name")}</span>
        </DropdownMenuItem>
        {(onOpenTemplates || onOpenImport) && (
          <>
            <DropdownMenuSeparator />
            {onOpenTemplates && (
              <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={onOpenTemplates}>
                <LayoutTemplate className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t("templates.useTemplate")}</span>
              </DropdownMenuItem>
            )}
            {onOpenImport && (
              <DropdownMenuItem className="gap-2 text-xs leading-5" onSelect={onOpenImport}>
                <Upload className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t("noteImport.importNotes")}</span>
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
