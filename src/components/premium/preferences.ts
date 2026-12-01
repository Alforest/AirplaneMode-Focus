export function readPreference<T>(owner: string, name: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(`focusflight-preview:${owner}:${name}`);
    return saved ? JSON.parse(saved) as T : fallback;
  } catch {
    return fallback;
  }
}

export function savePreference<T>(owner: string, name: string, value: T): boolean {
  try {
    localStorage.setItem(`focusflight-preview:${owner}:${name}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
