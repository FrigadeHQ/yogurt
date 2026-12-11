/** The same flat keycaps in command search and shortcut settings. */
export function ShortcutKeys({ value }: { value: string }) {
  return <span className="search-shortcut">
    <span className="sr-only">{value}</span>
    <span className="search-keys" aria-hidden="true">{value.match(/[⌃⇧⌥⌘]|[^⌃⇧⌥⌘+]+/g)?.map((key, i) => <kbd className="search-key" key={i}>{key}</kbd>)}</span>
  </span>
}
