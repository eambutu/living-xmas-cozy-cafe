import { useState, type FormEvent } from "react";
import {
  appendGuestbookEntry, guestbookAuthorId, guestbookSigningError, MAX_MESSAGE_LENGTH,
  MAX_ENTRIES, MAX_NAME_LENGTH, MenuAction, MenuRule, MenuSheet, sanitizeEntries, useCozySfx, useWorld,
  type GuestbookEntry, type InteractableOverlayProps,
} from "@sdk";
import { drawBottle, plainText, readStamp, stamps, type Stamp } from "./paper";
import { Quill } from "../guestbook/Ornaments";
import { Branch, Seal } from "./Branch";
import styles from "./tree.module.css";
import { useSharedState } from "./useSharedState";

type Note = GuestbookEntry & { stamp?: Stamp };

function readNotes(value: unknown): Note[] {
  if (!Array.isArray(value)) return [];
  // Pair each optional stamp with its own entry, even when earlier entries are invalid.
  return value.slice(0, MAX_ENTRIES).flatMap(item => {
    const [note] = sanitizeEntries([item]);
    if (!note) return [];
    const { id, authorId, message, name, timestamp } = note;
    const text = plainText(message, MAX_MESSAGE_LENGTH);
    if (!text || !id || id.length > 128 || !authorId || authorId.length > 128) return [];
    return [{ id, authorId, message: text, name: plainText(name, MAX_NAME_LENGTH) || "Guest",
      timestamp, stamp: readStamp(item.stamp) }];
  });
}

export function Notes({ slug, onClose }: InteractableOverlayProps) {
  const beach = slug === "bottle-post";
  const { selfPlayer } = useWorld();
  const { playSoftChime, playWoodTap } = useCozySfx();
  const book = useSharedState<Note[]>(slug, "notes", []);
  const [writing, setWriting] = useState(false);
  const [stamp, setStamp] = useState<Stamp>("Snowflake");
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
    const entry = { id, authorId, name, message, timestamp, stamp: beach ? undefined : stamp };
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
    if (!beach) {
      setSelected(id);
      setWriting(false);
    }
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

  const feedback = book.error ? <p role="alert">Couldn’t sync. {writing ? "Your draft is here. Try again." : "Refresh to try again."}</p>
    : <p className="menu-aside" role="status">{status}</p>;

  if (!beach) {
    function browse(id?: string) {
      setSelected(id);
      setWriting(false);
      setStatus("");
    }

    return (
      <MenuSheet title="Wish Tree" eyebrow="Snowy Town Square" onClose={onClose} className={styles.tree}>
        <form onSubmit={submit}>
          <div className={styles.scene} aria-live={writing ? "off" : "polite"} aria-atomic="true">
            <Branch />
            <div className={styles.swing} key={writing ? "draft" : "wish-" + current?.id}>
              <div className={styles.tag}>
                {writing ? (
                  <textarea autoFocus rows={4} dir="auto" aria-label="Your wish"
                    placeholder="This winter, I wish…" maxLength={MAX_MESSAGE_LENGTH}
                    disabled={book.saving} value={draft}
                    onChange={event => { setDraft(event.target.value); setStatus(""); }} />
                ) : (
                  <p dir="auto">{current?.message ?? (book.loading ? "Reading…" :
                    "Be the first to tie a wish to the tree.")}</p>
                )}
                <div className={styles.signature}>
                  <Seal stamp={writing ? stamp : current?.stamp ?? "Snowflake"} />
                  {(writing || current) && <bdi>{writing ? name : current?.name}</bdi>}
                </div>
              </div>
            </div>
          </div>
          {writing ? (
            <>
              <div className={styles.row} role="group" aria-label="Choose a stamp">
                <span className="menu-caption">Stamp</span>
                {stamps.map(choice => (
                  <button key={choice} type="button" aria-label={choice} title={choice}
                    aria-pressed={choice === stamp} disabled={book.saving}
                    onClick={() => { setStamp(choice); playWoodTap(); }}>
                    <Seal stamp={choice} />
                  </button>
                ))}
              </div>
              <div className={styles.row}>
                <span className="menu-note">Public · Signed by <bdi>{name}</bdi></span>
                <span className="menu-note">{draft.length}/{MAX_MESSAGE_LENGTH}</span>
              </div>
              <div className={styles.row}>
                <button className="menu-key" type="button" disabled={book.saving}
                  onClick={() => browse(selected)}>Back</button>
                <MenuAction type="submit" disabled={!message || book.busy}>
                  {book.saving ? "Tying…" : "Hang a wish"}
                </MenuAction>
              </div>
            </>
          ) : (
            <>
              <nav aria-label="Wishes on the tree" className={styles.row}>
                <button type="button" disabled={index === 0} onClick={() => browse(notes[index - 1].id)}>
                  <span aria-hidden="true">‹</span> Newer
                </button>
                <button type="button" title="Refresh wishes"
                  disabled={book.busy} onClick={book.refresh}>
                  {current ? <><span className="sr-only">Refresh wishes · </span>Wish {index + 1} of {notes.length}</> : "Refresh"}
                  <svg width="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 4v7h-7M20 10a8.5 8.5 0 1 0 0 6" />
                  </svg>
                </button>
                <button type="button" disabled={index + 1 >= notes.length} onClick={() => browse(notes[index + 1].id)}>
                  Older <span aria-hidden="true">›</span>
                </button>
              </nav>
              <MenuAction className={styles.write} onClick={() => { setWriting(true); setStatus(""); }}>
                <Quill /> {draft ? "Keep writing" : "Write a wish"}
              </MenuAction>
            </>
          )}
          {feedback}
        </form>
      </MenuSheet>
    );
  }

  return (
    <MenuSheet title="Bottle Post" eyebrow="Seaside" onClose={onClose}>
      <MenuRule>Washed ashore</MenuRule>
      <div aria-live="polite">
        {current ? (
          <blockquote className="my-3 text-center">
            <p dir="auto" className="font-serif text-lg">“{current.message}”</p>
            <footer className="menu-aside mt-1">— <bdi>{current.name}</bdi></footer>
          </blockquote>
        ) : (
          <p className="menu-aside">{book.loading ? "Reading…" : "Fish a note from another guest out of the surf."}</p>
        )}
      </div>
      <div className="menu-row flex-wrap justify-between">
        <MenuAction disabled={book.busy} onClick={draw}>Draw a bottle</MenuAction>
        <button className="menu-key" disabled={book.busy} onClick={book.refresh}>Refresh</button>
      </div>
      <MenuRule>Send a message</MenuRule>
      <form onSubmit={submit}>
        <textarea rows={3} dir="auto" aria-label="Your message"
          placeholder="Dear stranger…"
          className="w-full resize-none border-b border-[var(--brass)] bg-[#fff8e6] p-2"
          maxLength={MAX_MESSAGE_LENGTH} disabled={book.saving} value={draft}
          onChange={event => { setDraft(event.target.value); setStatus(""); }} />
        <p className="menu-note">Public · Signed by <bdi>{name}</bdi></p>
        <div className="menu-row justify-between">
          <span className="menu-note">{draft.length}/{MAX_MESSAGE_LENGTH}</span>
          <MenuAction type="submit" disabled={!message || book.busy}>
            {book.saving ? "Saving…" : "Cork a note"}
          </MenuAction>
        </div>
      </form>
      {feedback}
    </MenuSheet>
  );
}
