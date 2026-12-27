/** `host` holds the fallback field: inside a dialog, or the focus trap would refuse it. */
export async function copyText(value: string, host: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Missing or refused, as in some in-app browsers. The old way needs a field inside the dialog.
  }
  if (!host) return false;
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = value;
  field.readOnly = true;
  // Inline, because sos.html does not load the app's style sheet.
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  host.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  return copied;
}
