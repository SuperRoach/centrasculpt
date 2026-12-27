/** Resolve a required control at mount time. Optional controls use querySelector directly. */
export function requiredElement<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required editor control: ${selector}`);
  return element;
}
