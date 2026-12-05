"use client";

/** Fired on window to reopen the privacy choices after one has been saved. */
export const PRIVACY_CHOICES_EVENT = "v19:privacy-choices";

// Once a visitor has saved a choice the floating button goes away, so this
// footer control is the standing way back to change it.
export function PrivacyChoicesLink({ className }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(PRIVACY_CHOICES_EVENT))}>
      Privacy choices
    </button>
  );
}
