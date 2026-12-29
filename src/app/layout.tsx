import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "桜水産市場 – Hệ thống vận hành chợ (Prototype LAB-2)",
  description: "Product A prototype: hỗ trợ vận hành chợ bán buôn thủy sản (dữ liệu giả lập)",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi">
      <body>
        {/* Every screen is per-user and auth-gated, so the shell streams in at request time. */}
        <Suspense fallback={null}>
          <AppShell>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
