# Koreksi Otomatos

Sistem koreksi ujian otomatis berbasis **OMR (OpenCV)** dan **Gemini AI Vision** untuk sekolah umum (SMP/SMA/SMK) maupun pesantren (*Nahwu*, *Shorof*, *Fiqih*, dll.). Mendukung Pilihan Ganda, Isian Singkat, dan Esai tulisan tangan (Latin & Arab) dengan penilaian **Skala 0–100 (Rubrik Paket A)**.

---

## Arsitektur Sistem

```text
koreksi_otomatos/
├── backend/                     # Python 3.12 + FastAPI + OpenCV + SQLAlchemy + Google GenAI
│   ├── app/
│   │   ├── api/routes/          # REST API (/api/v1/exams, /students, /subjects, /ai)
│   │   ├── core/                # Konfigurasi (.env) & koneksi PostgreSQL / SQLite
│   │   ├── models/              # ORM Models (Student, Subject, Exam, Question, Submission)
│   │   ├── schemas/             # Validasi Pydantic
│   │   └── services/
│   │       ├── ai_grader/       # Koreksi penuh & diagnostik via Gemini 4 (gemini-4-hydrogen)
│   │       ├── omr/             # Template LJK, pelurusan perspektif OpenCV, parser soal PDF & ekspor Excel
│   │       ├── scoring/         # Penilaian skala 0-100 & normalisasi Bahasa Arab (harakat/gundul)
│   │       └── students/        # Auto-seed 250 siswa, 43 mapel & fuzzy name/NIS matcher
│   ├── tests/                   # Unit & integration tests (pytest)
│   └── Dockerfile
├── frontend/                    # Next.js 15 + React 19 + TypeScript + Tailwind CSS v4
│   ├── src/
│   │   ├── app/                 # Dashboard utama guru/ustadz
│   │   ├── components/          # Modal DB Siswa, Mapel, Editor Kunci/Rubrik, Setup API Key AI
│   │   └── lib/                 # Klien API & smart parser kunci jawaban
│   └── Dockerfile
├── docs/                        # Cadangan master data siswa (.xlsx / .csv)
├── docker-compose.yml           # Stack Docker standar/produksi (PostgreSQL 16 + Backend + Frontend)
├── docker-compose.dev.yml       # Override Docker untuk pengembangan tim (Hot-Reload kode langsung)
├── CONTRIBUTING.md              # Panduan kolaborasi tim & aturan pembuatan branch Git
└── DEPLOY.md                    # Panduan deploy gratis ke cloud
```

---

## Cara Menjalankan dengan Docker (Direkomendasikan untuk Tim)

Pastikan **Docker Desktop** sudah menyala.

### 1. Siapkan File `.env`
Salin template konfigurasi (cukup dilakukan sekali saat pertama kali *clone*):

```bash
cp .env.example .env
```
*(Opsional: isi `GEMINI_API_KEY=` di dalam `.env`, atau pasang nanti lewat tombol **Setup API Key AI** di web `http://localhost:3000`).*

### 2A. Mode Pengembangan Tim (Hot-Reload Otomatis)
Gunakan perintah ini saat **mengoding fitur baru** — setiap perubahan di `backend/app` atau `frontend/src` langsung termuat ulang tanpa perlu *rebuild*:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

### 2B. Mode Standar / Produksi (Latar Belakang)
Menjalankan seluruh layanan (*PostgreSQL 16 + FastAPI + Next.js*) di latar belakang:

```bash
docker compose up --build -d
```

Akses layanan:
- **Aplikasi Web (Frontend):** http://localhost:3000
- **Dokumentasi Swagger API (Backend):** http://localhost:8000/docs
- **PostgreSQL Database:** `localhost:5432` (`user: koreksi`, `pass: koreksi_pass`, `db: koreksi_otomatos`)

Untuk menghentikan kontainer:
```bash
docker compose down
```

---

## Alur Kerja Git & Branch untuk Tim

Repositori ini menggunakan cabang utama **`main`** (stabil) dan **`develop`** (integrasi tim). Setiap anggota tim wajib membuat *branch* fitur sendiri:

```bash
# 1. Pindah ke branch develop dan ambil update terbaru tim
git checkout develop
git pull origin develop

# 2. Buat branch baru untuk fitur atau perbaikan yang dikerjakan
git checkout -b feat/nama-fitur-anda

# 3. Simpan perubahan kode
git add .
git commit -m "feat: deskripsi singkat perubahan"

# 4. Kirim branch ke GitHub lalu buat Pull Request (PR) ke develop
git push -u origin feat/nama-fitur-anda
```

Lihat panduan lengkap kolaborasi tim di [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Pengujian & Pemeriksaan Kualitas Kode

Lewat Docker (saat kontainer menyala):
```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml exec backend pytest -v
docker compose -f docker-compose.yml -f docker-compose.dev.yml exec backend ruff check app tests
```

Atau secara lokal (tanpa Docker):
```powershell
backend\.venv\Scripts\pytest.exe -c backend\pyproject.toml backend\tests -v
backend\.venv\Scripts\ruff.exe check backend\app backend\tests
frontend\node_modules\.bin\tsc.cmd --noEmit --project frontend\tsconfig.json
```
