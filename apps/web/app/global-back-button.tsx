"use client";

import { usePathname, useRouter } from "next/navigation";

export function GlobalBackButton() {
  const pathname = usePathname();
  const router = useRouter();

  if (pathname === "/") return null;

  return (
    <button
      className="global-back-button"
      type="button"
      aria-label="Go back"
      title="Go back"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push("/");
      }}
    >
      <span aria-hidden="true">←</span>
    </button>
  );
}
