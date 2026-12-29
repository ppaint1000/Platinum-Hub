"use client";

import { useState } from "react";

export function CopyLink({ path }: { path: string }) {
  const [text, setText] = useState("Copy link");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + path);
      setText("Copied");
    } catch {
      setText("Couldn’t copy. Open it instead");
    }
  };
  return (
    <button onClick={copy} className="min-h-11 rounded border border-line bg-paper-raised px-4 font-semibold">
      {text}
    </button>
  );
}
