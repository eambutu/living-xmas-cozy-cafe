import { useCallback, useEffect, useRef, useState } from "react";
import { canAttachScreenshot, captureCafeSnapshot, prepareIntakeScreenshot } from "@sdk";

type Props = {
  image?: Blob;
  uploaded: boolean;
  sending: boolean;
  preparing: boolean;
  setPreparing: (busy: boolean) => void;
  onChange: (image?: Blob) => void;
};

export function Screenshot({ image, uploaded, sending, preparing, setPreparing, onChange }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => { void canAttachScreenshot().then(setEnabled); }, []);
  useEffect(() => {
    if (!image) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const attach = useCallback(async (file?: File) => {
    setPreparing(true);
    setError("");
    const blob = await (file ? prepareIntakeScreenshot(file) : captureCafeSnapshot()).catch(() => null);
    if (blob) onChange(blob);
    else setError(file ? "Try a smaller PNG, JPEG or WebP (up to 16 MiB and 16 megapixels)." : "Couldn’t capture the café. Try attaching a file.");
    setPreparing(false);
  }, [onChange, setPreparing]);

  useEffect(() => {
    if (!enabled || sending || preparing || image) return;
    function paste(event: ClipboardEvent) {
      const data = event.clipboardData;
      if (!data || data.getData("text/plain")) return;
      const file = Array.from(data.files).find(file => ["image/png", "image/jpeg", "image/webp"].includes(file.type));
      if (!file) return;
      event.preventDefault();
      void attach(file);
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [attach, enabled, sending, preparing, image]);

  if (!enabled) return null;
  return (
    <div role="group" aria-label="Optional screenshot" className="mt-2">
      {image ? (
        <div className="flex items-center gap-3 rounded border border-[#b08a56] bg-[#fffaf0] p-2">
          <div role="img" aria-label="Screenshot preview" className="h-14 w-20 shrink-0 bg-contain bg-center bg-no-repeat"
            style={{ backgroundImage: `url(${preview})` }} />
          <div className="grow">
            <strong>Screenshot</strong>
            <p id="image-notice" className="menu-note">
              {uploaded ? "Already public. Removing only unlinks it." : "Public on send, even for drafts or failed posts."}
            </p>
          </div>
          <button type="button" className="menu-key" disabled={sending} aria-label="Remove screenshot"
            onClick={() => onChange()}>×</button>
        </div>
      ) : (
        <>
          <div className="flex gap-2">
            <button type="button" className="menu-key flex-1" disabled={sending || preparing}
              onClick={() => attach()}>Capture view</button>
            <button type="button" className="menu-key flex-1" disabled={sending || preparing}
              onClick={() => picker.current?.click()}>Attach image</button>
            <input hidden ref={picker} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Screenshot file"
              disabled={sending || preparing} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void attach(file);
              }} />
          </div>
          <p className="menu-note mt-1" aria-live="polite">
            {preparing ? "Preparing screenshot…" : "Optional · You can also paste a PNG, JPEG or WebP."}
          </p>
          {error && <p role="alert" className="text-sm text-[#912f27]">{error}</p>}
        </>
      )}
    </div>
  );
}
