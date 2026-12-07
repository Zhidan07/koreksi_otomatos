/** @type {import('next').NextConfig} */
const apiProxyTarget = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8000";

const nextConfig = {
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),
  experimental: {
    // Perpanjang batas waktu proxy bawaan Next.js (default 30 detik -> 300 detik)
    // agar koreksi AI Vision multi-halaman (25-45 detik) tidak diputus ECONNRESET.
    proxyTimeout: 300_000,
  },
  async rewrites() {
    return [
      {
        // Dipakai saat NEXT_PUBLIC_API_BASE_URL tidak diisi (dev & Docker):
        // browser memanggil origin yang sama, jadi cookie sesi HttpOnly tetap terkirim.
        source: "/api/v1/:path*",
        destination: `${apiProxyTarget}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
