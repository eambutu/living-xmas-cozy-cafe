export function MenuSwitch({ label, note, shortcut, checked, disabled, title, toggle }: {
  label: string;
  note?: string;
  shortcut?: string;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  toggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-keyshortcuts={shortcut}
      title={title}
      disabled={disabled}
      onClick={toggle}
      className="menu-row group min-h-11! justify-between"
    >
      <span className="text-left">
        {label}
        {shortcut && (
          <span aria-hidden="true" className="menu-note ml-2 pointer-coarse:hidden">
            (<kbd>{shortcut}</kbd>)
          </span>
        )}
        {note && <span className="menu-note block">{note}</span>}
      </span>
      <span className="w-12 shrink-0 rounded-full bg-[#775342] p-[3px] shadow-inner group-aria-checked:bg-[var(--pine)] group-disabled:opacity-50">
        <span className="block size-5 rounded-full border border-[#edbb6c] bg-linear-to-br from-[#fff5c2] via-[#d59846] to-[#ffdf92] shadow-md transition-transform group-aria-checked:translate-x-[22px]" />
      </span>
    </button>
  );
}
