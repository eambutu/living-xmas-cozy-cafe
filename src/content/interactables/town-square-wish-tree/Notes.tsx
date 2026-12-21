import { useState, type FormEvent } from "react";
import {
  appendGuestbookEntry, guestbookAuthorId, guestbookSigningError, MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH, MenuAction, MenuRule, MenuSheet, sanitizeEntries, useCozySfx, useWorld,
  type GuestbookEntry, type InteractableOverlayProps,
} from "@sdk";
import { drawBottle, plainText } from "./paper";
import { useSharedState } from "./useSharedState";

function readNotes(value: unknown) {
  return sanitizeEntries(value).flatMap(({ id, authorId, message, name, timestamp }) => {
    const text = plainText(message, MAX_MESSAGE_LENGTH);
    if (!text || !id || id.length > 128 || !authorId || authorId.length > 128) return [];
    return [{ id, authorId, message: text, name: plainText(name, MAX_NAME_LENGTH) || "Guest", timestamp }];
  });
}

export function Notes({ slug, onClose }: InteractableOverlayProps) {
  const beach = slug === "bottle-post";
  const { selfPlayer } = useWorld();
  const { playSoftChime, playWoodTap } = useCozySfx();
  const book = useSharedState<GuestbookEntry[]>(slug, "notes", []);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<string>();
  // Use the Guestbook's tab identity even online: socket IDs change on reconnect.
  const [authorId] = useState(() => guestbookAuthorId("local-guest"));
  const name = plainText(selfPlayer.name, MAX_NAME_LENGTH) || "Guest";
  const message = plainText(draft, MAX_MESSAGE_LENGTH);
  const notes = readNotes(book.value);
  const index = Math.max(0, notes.findIndex(note => note.id === selected));
  const current = beach
    ? notes.find(note => note.id === selected && note.authorId !== authorId)
    : notes[index];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!message || book.busy) return;
    const timestamp = Date.now();
    const id = timestamp + "-" + crypto.getRandomValues(new Uint32Array(2)).join("-");
    const entry = { id, authorId, name, message, timestamp };
    const error = guestbookSigningError(entry, notes);
    if (error) {
      setStatus(error.replace("in the guestbook", "here"));
      return;
    }
    setStatus("");
    const saved = await book.save(raw => {
      const pages = readNotes(raw);
      if (pages.some(page => page.id === id)) return pages;
      const conflict = guestbookSigningError(entry, pages);
      if (conflict) throw new Error(conflict);
      const next = appendGuestbookEntry(entry, pages, pages.length + 1);
      if (!next) throw new Error("Note too large");
      return next.entries;
    });
    if (!saved) return;
    setDraft("");
    if (!beach) setSelected(id);
    setStatus(beach ? "Your bottle is out at sea." : "Your wish is on the tree.");
    if (beach) playWoodTap();
    else playSoftChime();
  }

  function draw() {
    const bottle = drawBottle(notes, authorId);
    setSelected(bottle?.id);
    setStatus(bottle ? "" : "No bottles from other guests yet. Try again later.");
    if (bottle) playSoftChime();
  }

  return (
    <MenuSheet title={beach ? "Bottle Post" : "Wish Tree"}
      eyebrow={beach ? "Seaside" : "Snowy Town Square"} onClose={onClose}>
      <MenuRule>{beach ? "Washed ashore" : "On the branches"}</MenuRule>
      <div aria-live="polite">
        {current ? (
          <blockquote className="my-3 text-center">
            <p dir="auto" className="font-serif text-lg">“{current.message}”</p>
            <footer className="menu-aside mt-1">— <bdi>{current.name}</bdi></footer>
          </blockquote>
        ) : (
          <p className="menu-aside">{book.loading ? "Reading…" : beach
            ? "Fish a note from another guest out of the surf."
            : "Be the first to tie a wish to the tree."}</p>
        )}
      </div>
      <div className="menu-row flex-wrap justify-between">
        {beach ? (
          <MenuAction disabled={book.busy} onClick={draw}>Draw a bottle</MenuAction>
        ) : (
          <>
            <button className="menu-key" disabled={index === 0}
              onClick={() => setSelected(notes[index - 1].id)}>Newer</button>
            {notes.length > 0 && <span className="menu-note">{index + 1} / {notes.length}</span>}
            <button className="menu-key" disabled={index + 1 >= notes.length}
              onClick={() => setSelected(notes[index + 1].id)}>Older</button>
          </>
        )}
        <button className="menu-key" disabled={book.busy} onClick={book.refresh}>Refresh</button>
      </div>
      <MenuRule>{beach ? "Send a message" : "Make a winter wish"}</MenuRule>
      <form onSubmit={submit}>
        <textarea rows={3} dir="auto" aria-label={beach ? "Your message" : "Your wish"}
          placeholder={beach ? "Dear stranger…" : "This winter, I wish…"}
          className="w-full resize-none border-b border-[var(--brass)] bg-[#fff8e6] p-2"
          maxLength={MAX_MESSAGE_LENGTH} disabled={book.saving} value={draft}
          onChange={event => { setDraft(event.target.value); setStatus(""); }} />
        <p className="menu-note">Public · Signed by <bdi>{name}</bdi></p>
        <div className="menu-row justify-between">
          <span className="menu-note">{draft.length}/{MAX_MESSAGE_LENGTH}</span>
          <MenuAction type="submit" disabled={!message || book.busy}>
            {book.saving ? "Saving…" : beach ? "Cork a note" : "Hang a wish"}
          </MenuAction>
        </div>
      </form>
      {book.error ? <p role="alert">Couldn’t sync. Refresh to try again.</p>
        : <p className="menu-aside" role="status">{status}</p>}
    </MenuSheet>
  );
}
