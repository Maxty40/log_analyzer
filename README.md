# LogScope — Analisis Log Server Paralel (KPT)

Aplikasi web untuk menganalisis file log akses server berukuran besar (`.log` / `.txt`, misalnya 500.000 baris) dengan menerapkan konsep **Parallel File / Chunk Processing (Map-Reduce)**. Dibuat untuk tugas mata kuliah **Komputasi Paralel dan Terdistribusi (KPT)**.

Aplikasi ini memecah file log menjadi beberapa *chunk*, menghitung statistik tiap *chunk* secara paralel menggunakan `ProcessPoolExecutor`, lalu menggabungkan hasilnya untuk menampilkan **Top 10 IP terbanyak**, jumlah error **HTTP 404 & 500**, **durasi proses**, serta perbandingan **speedup** terhadap eksekusi sekuensial.

---

## Tujuan Proyek

1. Menerapkan pola **Map-Reduce** pada pemrosesan file log berukuran besar:
   - **Split / Chunking:** File log dibaca bertahap per `chunk_size` baris (10.000 – 100.000 baris) agar hemat memori.
   - **Map (Paralel):** Tiap *chunk* diproses secara independen oleh worker `ProcessPoolExecutor` untuk mengekstrak frekuensi IP dan jumlah status `404` / `500`.
   - **Reduce:** Hasil agregasi (`Counter` IP dan total error) dari seluruh worker digabung di proses utama.
2. Mengukur performa komputasi paralel dibandingkan pemrosesan sekuensial (`Speedup = T_sekuensial / T_paralel`) sesuai jumlah *worker* dan ukuran *chunk* yang dipilih.

---

## Fitur Utama

- **Upload & Sample Log:** Unggah file `.log` / `.txt` (maksimal 256 MB) lewat *drag-and-drop*, atau pilih langsung file sample di `backend/sample_logs/`.
- **Generator Log Dummy:** Skrip Python untuk membuat log sintetis berformat *Combined Log Format* (Apache/Nginx) lengkap dengan simulasi IP dominan (*attacker*) dan proporsi error `404` / `500`.
- **Konfigurasi Parameter KPT:** Atur jumlah *worker* (`1` hingga jumlah CPU core host) dan ukuran *chunk* (`10.000`, `25.000`, `50.000`, atau `100.000` baris).
- **Perbandingan Sequential vs Paralel:** Toggle untuk menjalankan mode sekuensial sebagai *baseline* dan menghitung *speedup* secara langsung.
- **Dashboard Visualisasi:** Menampilkan total baris, jumlah HTTP 404, jumlah HTTP 500, durasi eksekusi, serta grafik batang Top 10 IP Address.

---

## Tech Stack

| Komponen | Teknologi |
| :--- | :--- |
| **Frontend** | React 18, Vite 6, Recharts, Lucide React |
| **Backend API** | Python 3.10+, Flask, Flask-CORS |
| **Pemrosesan Paralel** | `concurrent.futures.ProcessPoolExecutor` |
| **Parsing & Agregasi** | `re` (compiled regex), `collections.Counter`, `itertools.islice` |

---

## Struktur Proyek

```text
log_analyzer/
├── backend/
│   ├── app.py              # REST API Flask (/api/health, /api/sample-logs, /api/analyze)
│   ├── processor.py        # Parser log, chunking, mode sekuensial & paralel (Map-Reduce)
│   ├── generator.py        # Generator file .log dummy (default 500.000 baris)
│   ├── requirements.txt    # Dependensi Python (Flask, flask-cors)
│   └── sample_logs/        # Penyimpanan file log sample (termasuk sample_500k.log)
└── frontend/
    ├── package.json        # Dependensi React, Vite, Recharts, Lucide
    ├── vite.config.js      # Konfigurasi Vite + proxy /api ke Flask (port 5000)
    └── src/
        ├── App.jsx         # Dashboard utama, form konfigurasi, dan visualisasi hasil
        ├── main.jsx        # Entry point React
        └── styles.css      # Styling dashboard
```

---

## Cara Menjalankan

### 1. Setup Backend

Pastikan Python 3.10+ sudah terpasang, lalu buat virtual environment dan instal dependensi:

```bash
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
```

### 2. Generate File Log Dummy (Opsional)

File contoh `backend/sample_logs/sample_500k.log` (500.000 baris) sudah tersedia. Jika ingin membuat ulang atau mengatur jumlah baris lain:

```bash
python backend/generator.py --lines 500000
```

Opsi CLI yang tersedia: `--lines` (default `500000`), `--output` (default `backend/sample_logs/sample_500k.log`), dan `--seed` (default `42`).

### 3. Jalankan Server Flask

```bash
python backend/app.py
```

Backend berjalan di `http://127.0.0.1:5000`.

### 4. Jalankan Frontend React

Di terminal terpisah:

```bash
cd frontend
npm install
npm run dev
```

Buka URL yang tampil di terminal (umumnya `http://localhost:5173`). Request ke `/api/*` otomatis diteruskan ke server Flask melalui proxy di `frontend/vite.config.js`.

---

## Ringkasan API

- **`GET /api/health`** — Mengecek status server dan jumlah CPU core (`cpu_count`).
- **`GET /api/sample-logs`** — Mengambil daftar file `.log`/`.txt` di `backend/sample_logs/` beserta ukurannya.
- **`POST /api/analyze`** — Menerima `multipart/form-data` (`file` atau `sample_filename`, `chunk_size`, `max_workers`, `compare_sequential`), lalu mengembalikan hasil analisis paralel (`top_10_ips`, `count_404`, `count_500`, `total_lines`, `duration_sec`), hasil sekuensial (jika diaktifkan), dan `speedup`.
