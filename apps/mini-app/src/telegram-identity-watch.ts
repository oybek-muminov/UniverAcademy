// Telegram can keep the same Mini App page alive in the background while a different account is
// opened from the bot. A cached "ready" cabinet must never be trusted across a real return to the
// app: this watches the bridge's raw proof for a genuine change (never parsed, only compared) and,
// only then, asks the server — quietly, read-only, never issuing or rotating anything — whether the
// signed-in session still belongs to it. An unchanged proof never triggers a network call at all.
export type IdentityWatchOutcome = 'none' | 'confirmed' | 'mismatch' | 'inconclusive';

export function createTelegramIdentityWatch(options: { verify(raw: string): Promise<boolean> }) {
  let verifiedRaw: string | null = null;
  let checking = false;
  return {
    // Call once a cabinet is freshly admitted (or re-admitted after a fresh sign-in), with the
    // exact raw proof that was just server-verified. Establishes the baseline to watch for changes.
    accept(raw: string) { verifiedRaw = raw; },
    // Call whenever the cabinet stops being shown (reset/logout/sign-out), so a later admission
    // starts its own fresh baseline instead of comparing against a retired one.
    reset() { verifiedRaw = null; },
    // Call with the CURRENT bridge raw whenever the app regains visibility, while a cabinet is
    // shown. 'none': nothing to check (no baseline yet, already checking, or the raw is unchanged —
    // no network call made in any of these). 'confirmed': the server quietly accepted the changed
    // raw as the same person; the baseline moves to it. 'mismatch': the server confirmed a
    // different person — the caller must stop trusting this cabinet. 'inconclusive': any other
    // outcome (no verify capability, a network/server error); never treated as a mismatch.
    async check(raw: string | null | undefined): Promise<IdentityWatchOutcome> {
      if (checking || verifiedRaw === null || !raw || raw === verifiedRaw) return 'none';
      checking = true;
      try {
        const match = await options.verify(raw);
        if (verifiedRaw === null) return 'none'; // reset happened while awaiting
        if (match) { verifiedRaw = raw; return 'confirmed'; }
        return 'mismatch';
      } catch { return 'inconclusive'; }
      finally { checking = false; }
    },
  };
}
export type TelegramIdentityWatch = ReturnType<typeof createTelegramIdentityWatch>;
