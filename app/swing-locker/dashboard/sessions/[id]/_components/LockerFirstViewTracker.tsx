"use client";

import { useEffect } from "react";

export default function LockerFirstViewTracker({
  sessionId,
}: {
  sessionId: number;
}) {
  useEffect(() => {
    void fetch(`/api/swing-locker/sessions/${sessionId}/view`, {
      method: "POST",
      cache: "no-store",
    })
      .then((response) => {
        if (!response.ok) {
          console.error(
            `[locker-view] Failed to record fitting ${sessionId}: HTTP ${response.status}`,
          );
        }
      })
      .catch((error: unknown) => {
        console.error(`[locker-view] Failed to record fitting ${sessionId}:`, error);
      });
  }, [sessionId]);

  return null;
}
