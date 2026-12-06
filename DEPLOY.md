# Panduan Docker & Rekomendasi Deploy Gratis

## 1. Menjalankan Semua Layanan dengan Docker Compose (Lokal / VPS)

Salin `.env.example` menjadi `.env`, isi `GEMINI_API_KEY` (opsional), lalu jalankan:

```bash
cp .env.example .env
docker compose up --build -d
```

Layanan yang aktif:
- **Frontend (Next.js):** `http://localhost:3000`
- **Backend (FastAPI + OpenCV):** `http://localhost:8000` (`http://localhost:8000/docs`)
- **Database (PostgreSQL 16):** port internal `5432`

---

## 2. Rekomendasi Platform Deploy Gratis (*Free Tier*)

Karena backend memakai Python + OpenCV (butuh RAM yang cukup agar tidak *Out of Memory*), berikut kombinasi *free tier* yang paling direkomendasikan:

### Opsi A (Paling Direkomendasikan & Paling Lega RAM): Vercel + Hugging Face Spaces + Neon
1. **Frontend (`frontend/`) → Vercel (Hobby Free)**
   - Gratis selamanya untuk proyek personal/edukasi, auto-deploy dari GitHub, CDN global cepat.
   - Set environment variable: `NEXT_PUBLIC_API_BASE_URL=https://<url-backend-anda>/api/v1`.
2. **Backend Docker (`backend/`) → Hugging Face Spaces (Docker SDK - Free CPU Basic)**
   - Memberikan **2 vCPU & 16 GB RAM gratis** (jauh lebih lega dari 512 MB di PaaS lain untuk OpenCV & pemrosesan gambar!).
   - Atur `app_port: 7860` di metadata README Space atau biarkan `PORT` dibaca otomatis oleh `backend/Dockerfile` (`--port ${PORT:-8000}`).
   - Set Secrets di Space: `DATABASE_URL`, `CORS_ORIGINS`, dan `GEMINI_API_KEY` (opsional).
3. **Database PostgreSQL → Neon.tech / Supabase (Free Tier)**
   - Menyediakan PostgreSQL gratis yang persisten agar data ujian & skor tidak hilang saat container restart.

### Opsi B (Semua di PaaS Docker Sederhana): Render / Koyeb
- **Render (Free Web Service)** mendukung `backend/Dockerfile` langsung dari GitHub, namun memiliki batas **512 MB RAM** dan akan *sleep* setelah 15 menit tanpa trafik.
- **Koyeb (Free Starter)** menyediakan 1 service gratis (512 MB RAM) yang mendukung Docker tanpa *sleep* secepat Render, cocok untuk demo ringan.

### Opsi C (100% Fullstack Docker Compose dalam 1 Server): Oracle Cloud Always Free
- Jika ingin menjalankan `docker compose up -d` persis seperti di lokal (Backend + Frontend + PostgreSQL sekaligus), **Oracle Cloud Always Free (ARM Ampere)** memberi hingga **4 vCPU & 24 GB RAM gratis permanen** (memerlukan verifikasi kartu saat registrasi).
