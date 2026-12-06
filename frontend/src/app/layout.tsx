import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Koreksi Otomatos | Platform Koreksi LJK & Analisis AI",
  description:
    "Sistem koreksi soal otomatis berbasis OMR dan analisis AI dengan referensi lembar soal",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
