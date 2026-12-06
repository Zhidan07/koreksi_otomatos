# Panduan Kolaborasi Tim & Branching — Koreksi Otomatos

Dokumen ini menjelaskan cara kerja bersama menggunakan **Docker** dan **Git Branch** agar kode antar anggota tim tidak saling bentrok.

---

## 1. Struktur Branch Git

| Branch | Fungsi | Aturan |
|---|---|---|
| `main` | Rilis stabil / siap dipakai ujian sekolah | Jangan *push* langsung; masuk hanya lewat *Merge / Pull Request* dari `develop` |
| `develop` | Tempat penggabungan hasil kerja tim sehari-hari | Selalu tarik (`git pull`) dari sini sebelum membuat branch baru |
| `feat/<fitur>` | Fitur baru (contoh: `feat/gabung-lembar-esai`, `feat/login-guru`) | Dibuat dari `develop`, di-*merge* kembali ke `develop` lewat PR |
| `fix/<masalah>` | Perbaikan bug (contoh: `fix/baca-harakat-arab`) | Dibuat dari `develop`, di-*merge* kembali ke `develop` lewat PR |

---

## 2. Langkah Pertama Bagi Anggota Tim Baru

1. **Clone repositori & masuk ke folder proyek:**
   ```bash
   git clone https://github.com/Zhidan07/koreksi_otomatos.git
   cd koreksi_otomatos
   ```
2. **Pindah ke branch `develop`:**
   ```bash
   git checkout develop
   ```
3. **Buat file `.env` lokal** (file `.env` otomatis diabaikan Git agar API key masing-masing aman):
   ```bash
   cp .env.example .env
   ```
4. **Nyalakan Docker Mode Pengembangan (Hot-Reload):**
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
   ```
   - Buka http://localhost:3000 (Frontend) dan http://localhost:8000/docs (API).
   - Database PostgreSQL otomatis terisi 250 data siswa dan 43 mata pelajaran saat pertama kali menyala.

---

## 3. Alur Membuat Fitur Baru di Branch Sendiri

```bash
# 1. Pastikan berada di develop terbaru
git checkout develop
git pull origin develop

# 2. Buat branch baru sesuai tugas masing-masing
git checkout -b feat/tambah-halaman-susulan

# 3. Kerjakan perubahan di backend/ atau frontend/
#    (Docker dev mode otomatis memuat ulang perubahan Anda)

# 4. Pastikan tes & linter bersih sebelum commit
docker compose -f docker-compose.yml -f docker-compose.dev.yml exec backend ruff check app tests
docker compose -f docker-compose.yml -f docker-compose.dev.yml exec backend pytest -q

# 5. Commit & push branch Anda ke GitHub
git status
git add .
git commit -m "feat: tambah tombol unggah halaman esai susulan"
git push -u origin feat/tambah-halaman-susulan
```

Setelah `git push`, buka GitHub → klik **Compare & pull request** ke branch **`develop`** agar rekan setim dapat me-review sebelum digabungkan.

---

## 4. Aturan Penting Keamanan Tim

- **Jangan pernah meng-commit file `.env`** atau menempelkan `GEMINI_API_KEY` langsung di dalam kode `.py` / `.tsx`.
- Jika menambah *library* Python baru, tambahkan ke `backend/requirements.txt` lalu jalankan `docker compose build backend`.
- Jika menambah paket NPM baru di `frontend/`, jalankan `npm install <nama-paket>` di folder `frontend/` agar `package-lock.json` ikut terbarui, lalu `docker compose build frontend`.
