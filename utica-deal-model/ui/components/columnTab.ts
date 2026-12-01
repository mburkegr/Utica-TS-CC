import type React from "react";

/**
 * Tab moves down a column instead of across a row, the way the slot tables and
 * NGL component tables are filled in: next row in the same column, then the
 * top of the next column; Shift+Tab goes back. From the last control (or the
 * first, with Shift) the browser's own Tab takes over and focus leaves the table.
 * Attach to the table's onKeyDown; controls are each cell's enabled input or select.
 */
export function columnTabKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = e.target as HTMLElement;
  const order: HTMLElement[] = [];
  const byColumn = new Map<number, HTMLElement[]>();
  for (const row of e.currentTarget.querySelectorAll("tbody tr")) {
    for (const cell of (row as HTMLTableRowElement).cells) {
      const control = cell.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled])");
      if (!control) continue;
      const col = byColumn.get(cell.cellIndex) ?? [];
      col.push(control); byColumn.set(cell.cellIndex, col);
    }
  }
  for (const col of [...byColumn.keys()].sort((a, b) => a - b)) order.push(...byColumn.get(col)!);
  const at = order.indexOf(target);
  if (at === -1) return;
  const next = order[e.shiftKey ? at - 1 : at + 1];
  if (!next) return;
  e.preventDefault();
  next.focus();
  if (next instanceof HTMLInputElement && next.type !== "checkbox") { try { next.select(); } catch { /* not selectable */ } }
}
