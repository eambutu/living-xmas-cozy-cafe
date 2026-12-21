import { avatars, isAvatarId, type AvatarId } from "./catalog";

const key = "cozy-cafe:avatar";

export function saveAvatar(id: AvatarId) {
  try {
    localStorage.setItem(key, id);
  } catch {
    // Character switching still works when storage is unavailable.
  }
}

export function initialAvatar(snapshotId?: string): AvatarId {
  if (isAvatarId(snapshotId)) return snapshotId;
  try {
    const saved = localStorage.getItem(key);
    if (isAvatarId(saved)) return saved;
  } catch {
    // Private browsing may block storage.
  }
  // The guest profile persists the initial choice once the visitor enters.
  return avatars[Math.floor(Math.random() * avatars.length)].id;
}
