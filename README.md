# Koreksi Otomatos

Sistem koreksi soal otomatis berbasis **OMR (Optical Mark Recognition)** menggunakan **Python (FastAPI + OpenCV)** di backend dan **TypeScript (Next.js + Tailwind CSS)** di frontend.

## Struktur Proyek

```text
koreksi_otomatos/
├── backend/
│   ├── app/
│   │   ├── api/routes/      # Endpoint FastAPI (/api/v1/exams, /submissions)
│   │   ├── core/            # Konfigurasi & koneksi database SQLAlchemy
│   │   ├── models/          # Model ORM (Exam, Question, Submission, GradingResult)
│   │   ├── schemas/         # Validasi request/response Pydantic
│   │   └── services/
│   │       ├── omr/         # Generator LJK, pelurusan perspektif, pembacaan bulatan & overlay
│   │       └── scoring/     # Engine penilaian objektif (bobot, nilai minus, status review)
│   └── tests/               # Pengujian otomatis (pytest)
└── frontend/                # Dashboard pengajar Next.js
```

## Cara Menjalankan Backend

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

API docs tersedia di `http://127.0.0.1:8000/docs`.

## Cara Menjalankan Frontend

```powershell
cd frontend
npm.cmd run dev
```

Dashboard tersedia di `http://localhost:3000`.

## Menjalankan Pengujian Backend

```powershell
backend\.venv\Scripts\pytest.exe -c backend\pyproject.toml backend\tests -v
```
