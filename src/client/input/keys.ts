// The keyboard as the world reads it: held codes feed movement and flight; explicit text entry owns typing.

/** Only explicit text entry takes typing; selects, sliders and buttons are pointer-only. */
export function typingInto(target: EventTarget | null): boolean {
  return target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement && !["radio", "checkbox", "button", "submit", "range"].includes(target.type) ||
    target instanceof HTMLElement && target.isContentEditable;
}

/**
 * Run after gameplay routing: keys never navigate, activate or edit pointer-only menu controls. Text entry owns its keys,
 * Tab with them: it steps to the next text field of the same form (Shift: the previous), wrapping, never onto a control.
 */
export function preventMenuKeyboard(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey || event.code === "Escape") return;
  if (event.code === "Tab" || !typingInto(event.target)) event.preventDefault();
  if (event.code !== "Tab" || !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) || !typingInto(event.target)) return;
  const form = event.target.form;
  if (!form) return;
  const fields = [...form.elements].filter((field): field is HTMLInputElement | HTMLTextAreaElement =>
    typingInto(field) && !(field as HTMLInputElement).disabled && (field as HTMLElement).getClientRects().length > 0);
  const at = fields.indexOf(event.target);
  if (fields.length > 1 && at >= 0) fields[(at + (event.shiftKey ? -1 : 1) + fields.length) % fields.length]!.focus();
}

/** The codes held now. Cleared when the window loses focus, so no key sticks down. */
export class HeldKeys extends Set<string> {
  constructor() {
    super();
    window.addEventListener("keyup", (event) => this.delete(event.code));
    window.addEventListener("blur", () => this.clear());
    document.addEventListener("visibilitychange", () => this.clear());
  }
}
