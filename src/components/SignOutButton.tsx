"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Asks twice before signing out, so a stray tap never does it. The buttons
// swap sides on the second question, so a double tap can't get through.
export function SignOutButton({ className }: { className?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    const supabase = createClient();
    // This device only. Supabase's own default signs the person out everywhere.
    await supabase.auth.signOut({ scope: "local" });
    // Signed out on purpose - the sign-in page shouldn't say "you were signed out".
    document.cookie = "hub_sess=; Max-Age=0; path=/";
    router.push("/sign-in");
    router.refresh();
  }

  const stay = (
    <button key="stay" type="button" autoFocus disabled={busy} onClick={() => setStep(0)} className="min-h-11 flex-1 rounded-lg bg-[#111827] px-4 text-sm font-semibold text-white disabled:opacity-50">
      Stay signed in
    </button>
  );
  const go = (
    <button key="go" type="button" disabled={busy} onClick={() => (step === 1 ? setStep(2) : handleSignOut())} className="min-h-11 flex-1 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 disabled:opacity-50">
      {busy ? "Signing out…" : step === 1 ? "Sign out" : "Yes, sign me out"}
    </button>
  );

  return (
    <>
      <button type="button" onClick={() => setStep(1)} className={className}>
        Sign out
      </button>
      {step > 0 &&
        createPortal(
          <div
            className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4"
            onClick={(e) => e.target === e.currentTarget && !busy && setStep(0)}
            onKeyDown={(e) => e.key === "Escape" && !busy && setStep(0)}
          >
            <div role="alertdialog" aria-modal="true" aria-labelledby="sign-out-title" className="w-full max-w-sm rounded-xl bg-white p-5 text-left text-[#111827] shadow-xl">
              <h2 id="sign-out-title" className="text-lg font-semibold">
                {step === 1 ? "Sign out of the Hub?" : "Are you sure?"}
              </h2>
              <p className="mt-1 text-sm text-[#5B6472]">
                {step === 1 ? "This signs you out on this device only." : "You'll need your password to get back in on this device."}
              </p>
              <div key={step} className="mt-4 flex gap-3">
                {step === 1 ? [stay, go] : [go, stay]}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
