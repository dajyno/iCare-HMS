import type { KeyboardEvent, MouseEvent } from "react";
import { cn } from "@/lib/utils";

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="menuitem"], [data-row-ignore]';

/**
 * Makes a table row behave as a single click target while leaving
 * interactive controls inside the row to handle their own events.
 */
export function getRowActivationProps(
  onActivate: () => void,
  className?: string
) {
  return {
    tabIndex: 0,
    className: cn(
      "cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/70",
      className
    ),
    onClick: (event: MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(INTERACTIVE_SELECTOR)) return;
      if (typeof window !== "undefined" && window.getSelection()?.toString()) return;
      onActivate();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onActivate();
      }
    },
  };
}
