// Which layout the window takes (docs/specs/ui.md#narrow-windows,
// ADR-0027): Obsidian's phone layout below 600 CSS pixels of width, the
// width of notes' frame in a browser. The query and the hook are
// frostui's (@frostyard/frostui/theme and ./react).
import { useNarrow } from "@frostyard/frostui/react";
import { NARROW_QUERY } from "@frostyard/frostui/theme";

/** NARROW is the media query of a narrow window, from frostui. */
export const NARROW = NARROW_QUERY;

export { useNarrow };

/** isNarrow reports whether the window is narrow now, for code outside a component (a command's applies, a menu). */
export function isNarrow(): boolean {
  return window.matchMedia?.(NARROW).matches === true;
}
