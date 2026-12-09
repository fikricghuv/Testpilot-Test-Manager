"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

export default function NyraProjectPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = String(params?.id ?? "");

  useEffect(() => {
    if (projectId) {
      router.replace(`/projects/${projectId}/agents`);
    }
  }, [projectId, router]);

  return (
    <div className="flex min-h-[40vh] items-center justify-center p-6 text-sm text-[var(--muted)]">
      Fitur eksplorasi otomatis telah dinonaktifkan. Mengalihkan ke halaman AI Agents…
    </div>
  );
}
