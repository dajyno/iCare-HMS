const LEGACY_GLOBAL_KEY = "staff_profile_picture";
const CACHE_PREFIX = "icare-profile-picture:";
const UPDATE_EVENT = "profile-picture-updated";

/** Stable per-account cache key. Empty string means no authenticated user. */
export function getUserPictureKey(user?: { id?: string | null; email?: string | null } | null): string {
  return user?.id || user?.email?.trim().toLowerCase() || "";
}

/** Removes the old single browser-wide picture key so it cannot leak between accounts. */
export function clearLegacyProfilePicture(): void {
  try {
    localStorage.removeItem(LEGACY_GLOBAL_KEY);
  } catch {
    // localStorage unavailable
  }
}

export function getCachedProfilePicture(userKey: string): string {
  clearLegacyProfilePicture();
  if (!userKey) return "";
  try {
    return localStorage.getItem(`${CACHE_PREFIX}${userKey}`) || "";
  } catch {
    return "";
  }
}

/** Updates the per-account cache without notifying listeners (used for DB hydration). */
export function writeCachedProfilePicture(userKey: string, picture: string): void {
  clearLegacyProfilePicture();
  if (!userKey) return;
  try {
    if (picture) localStorage.setItem(`${CACHE_PREFIX}${userKey}`, picture);
    else localStorage.removeItem(`${CACHE_PREFIX}${userKey}`);
  } catch {
    // localStorage unavailable
  }
}

/** Updates the per-account cache and notifies only listeners for the same account. */
export function setCachedProfilePicture(userKey: string, picture: string): void {
  writeCachedProfilePicture(userKey, picture);
  window.dispatchEvent(
    new CustomEvent(UPDATE_EVENT, { detail: { userKey, picture } })
  );
}

export function subscribeToProfilePictureChanges(
  userKey: string,
  handler: (picture: string) => void
): () => void {
  const listener = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (typeof detail === "string") return; // legacy global event; ignored
    if (detail?.userKey !== userKey) return;
    handler(detail?.picture || "");
  };
  window.addEventListener(UPDATE_EVENT, listener);
  return () => window.removeEventListener(UPDATE_EVENT, listener);
}

export function getUserInitials(name?: string | null): string {
  return (name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
