# LogScope — Analisis Log Server Paralel (Tim 4 KPT)

Aplikasi web untuk menganalisis file log akses server berukuran besar (`.log` / `.txt`, 500.000 – 1.000.000+ baris) untuk **mendeteksi IP error / penyerang**, **membuktikan efek Python GIL**, dan **mengukur scaling multi-proses secara nyata**.

Dibuat untuk Proyek UAS Mata Kuliah **Komputasi Paralel dan Terdistribusi (KPT)** — **Topik 8: Web Analisis Log Server Sederhana (Cari IP Error / Penyerang)**.

### Anggota Tim 4
- **IMAD EZZAT FANANY**
- **BHILAL FASHA**
- **ANASTASYA NADHIA AMELIA**
- **DHIAUDDIN ARFA**

---

## Arsitektur Sistem (Map-Reduce + Byte-Offset Chunking)

```mermaid
flowchart LR
    UI["React Dashboard (Vite + Recharts)"] -->|POST /api/analyze & /api/benchmark| API["Flask REST API (PID Server)"]
    API --> Split["Split: compute_byte_chunks (newline-aligned)"]
    Split -->|"Tuple (chunk_id, path, start, end)"| Pool["Warm ProcessPoolExecutor + threading.Lock"]
    Pool --> W1["Worker PID-1 (Bytes Regex Map)"]
    Pool --> W2["Worker PID-2 (Bytes Regex Map)"]
    Pool --> W3["Worker PID-N (Bytes Regex Map)"]
    W1 -->|"Compact Counters + PID Telemetry"| Reduce["Reduce di Proses Utama (Sort Deterministik)"]
    W2 --> Reduce
    W3 --> Reduce
    Reduce -->|"JSON + Speedup + Bukti PID"| UI
```

---

## Konsep KPT yang Diterapkan

| Konsep KPT | Implementasi Nyata di Kode |
| :--- | :--- |
| **Multiprocessing (Bypass GIL)** | `ProcessPoolExecutor` di [processor.py](backend/processor.py) untuk parsing regex CPU-bound di beberapa OS PID terpisah. |
| **Byte-Offset Zero-IPC Chunking** | `compute_byte_chunks()` membagi file berdasarkan offset byte tepat di batas `\n`. Worker membaca langsung dari disk (tidak mengirim `list[str]` besar lewat pipe IPC). |
| **Warm Reusable Pool + `Lock`** | `_get_warm_pool()` menyimpan pool worker aktif dengan `threading.Lock()` (thread-safe) agar tidak membayar overhead `spawn` Windows di setiap request HTTP. |
| **Demo Python GIL (`ThreadPoolExecutor`)** | `analyze_threadpool()` memproses chunk yang sama dengan beberapa *thread* dalam **1 PID** sehingga langsung terlihat *contention* GIL (lebih lambat dari sequential). |
| **Fault Tolerance** | Retry otomatis saat `OSError` pada pembacaan chunk (`CHUNK_READ_RETRY = 1`) dan pemulihan otomatis `BrokenProcessPool` (pool rusak dibuang dan dibuat ulang). |
| **Bebas Race Condition Tanpa Lock Data** | Setiap worker memiliki `Counter` lokal sendiri (stateless Map); penggabungan (Reduce) dilakukan terpusat di proses utama dengan pengurutan deterministik `(-count, ip)`. |
| **Benchmark Dashboard & Ekspor JSON** | Endpoint `POST /api/benchmark` menjalankan sweep `Sequential` vs `ThreadPool` vs `ProcessPool (1..N core)` lengkap dengan grafik durasi, speedup, efisiensi, dan tombol **Unduh JSON**. |

---

## Fitur Utama Website

- **Upload & Sample Log:** Unggah file `.log` / `.txt` (maks 256 MB) via *drag-and-drop*, atau pilih sample (`sample_500k.log` dan `sample_1m_attack.log`).
- **Deteksi IP Error / Penyerang Akurat:** Tab **`IP Error`** (stacked bar HTTP `404` + `500`, ambang otomatis `≥ 50 err & ≥ 25%` atau `≥ 2.5× rata-rata error`) terpisah dari tab **`Total Req`**, sehingga host CDN sehat (`192.0.2.10` / `192.0.2.20`, ~0% error) **tidak salah ditandai sebagai penyerang**.
- **Perbandingan Sequential vs ThreadPool (GIL) vs ProcessPool:** Menampilkan speedup, efisiensi paralel (%), jumlah PID unik vs thread unik, dan cold spawn overhead secara transparan.
- **Panel Bukti Eksekusi Worker:** Menampilkan PID server, daftar PID worker aktif, distribusi chunk/baris per PID, dan log terminal urutan kedatangan chunk (*out-of-order* dari `as_completed`).
- **Benchmark Multi-Worker Dashboard:** Grafik interaktif perbandingan durasi dan speedup untuk `Sequential`, `ThreadPool`, dan `ProcessPool (1, 2, 4, 8 worker)` + tombol **Unduh JSON** untuk bahan laporan.

---

## Hasil Uji Benchmark Aktual (Windows, 8 CPU Core, Python 3.13)

> Pengukuran dilakukan dengan `chunk_size = 50.000` baris menggunakan *warm reusable pool*. Seluruh mode menghasilkan angka `total_lines`, `404`, `500`, dan `top_10_error_ips` yang **100% identik**.

### `sample_500k.log` (500.000 baris, ~39,4 MB)
| Mode | Worker | PID Unik | Thread Unik | Durasi | Speedup | Efisiensi | Throughput |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Sequential | 1 | 1 | 1 | 0,769s | 1,00× | 100,0% | 650.074 baris/s |
| ThreadPool (GIL) | 4 | 1 | 4 | 0,995s | **0,77×** | 19,3% | 502.671 baris/s |
| ProcessPool | 1 | 1 | 1 | 0,789s | 0,98× | 97,5% | 633.900 baris/s |
| ProcessPool | 2 | 2 | 2 | 0,444s | **1,73×** | 86,7% | 1.127.220 baris/s |
| **ProcessPool (Terbaik)** | **4** | **4** | **4** | **0,315s** | **2,44×** | **61,0%** | **1.585.966 baris/s** |
| ProcessPool | 8 | 8 | 8 | 0,329s | **2,34×** | 29,3% | 1.521.237 baris/s |

### `sample_1m_attack.log` (1.000.000 baris, ~77,8 MB — Profil CDN + Penyerang)
| Mode | Worker | PID Unik | Thread Unik | Durasi | Speedup | Efisiensi | Throughput |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Sequential | 1 | 1 | 1 | 1,367s | 1,00× | 100,0% | 731.682 baris/s |
| ThreadPool (GIL) | 4 | 1 | 4 | 2,470s | **0,55×** | 13,8% | 404.881 baris/s |
| ProcessPool | 1 | 1 | 1 | 1,377s | 0,99× | 99,2% | 726.024 baris/s |
| ProcessPool | 2 | 2 | 2 | 0,840s | **1,63×** | 81,4% | 1.190.561 baris/s |
| **ProcessPool (Terbaik)** | **4** | **4** | **4** | **0,692s** | **1,98×** | **49,4%** | **1.445.308 baris/s** |
| ProcessPool | 8 | 8 | 8 | 0,814s | **1,68×** | 21,0% | 1.229.083 baris/s |

**Analisis Jujur Hasil Uji:**
1. **`ThreadPoolExecutor` lebih lambat dari `Sequential` (0,55×–0,77×):** karena parsing regex bersifat *CPU-bound*, Python GIL hanya mengizinkan 1 thread mengeksekusi bytecode pada satu waktu ditambah overhead *context switching*.
2. **Puncak performa ada di 4 proses (2,44× pada 500k; 1,98× pada 1M):** pada CPU 8 logical core (4 core fisik + Hyper-Threading), 8 proses paralel mulai berebut *memory bandwidth*, *L3 cache*, dan *disk read* serta overhead IPC *reduce* `Counter`.
3. **Cold `spawn` vs Warm Pool:** di Windows, membuat proses baru setiap request (`spawn`) memakan ~0,7–1,0s. Dengan *warm reusable pool*, waktu startup hanya dibayar sekali di awal sehingga request berikutnya langsung mendapat percepatan penuh.
4. **Pemisahan CDN Sehat vs Penyerang:** pada `sample_1m_attack.log`, tab *Total Req* didominasi `192.0.2.20` (100.291 req, **0,0% error** — `NORMAL`) dan `192.0.2.10` (100.221 req, **0,0% error** — `NORMAL`), sedangkan tab *IP Error* langsung memunculkan penyerang `203.0.113.2` (21.492 error, **85,1%** — `MENCURIGAKAN`), `203.0.113.5`, dst.

---

## Struktur Proyek

```text
log_analyzer/
├── backend/
│   ├── app.py              # REST API Flask (/api/health, /api/sample-logs, /api/analyze, /api/benchmark)
│   ├── processor.py        # Byte-offset chunking, Warm ProcessPool, ThreadPool (GIL), Fault Tolerance
│   ├── generator.py        # Generator log realistis (User Normal, CDN Sehat, Attacker)
│   ├── requirements.txt    # Dependensi Python (Flask, flask-cors)
│   └── sample_logs/        # sample_500k.log (~39 MB) & sample_1m_attack.log (~78 MB)
└── frontend/
    ├── package.json        # Dependensi React 18, Vite 6, Recharts, Lucide React
    ├── vite.config.js      # Konfigurasi Vite + proxy /api ke Flask (port 5000)
    └── src/
        ├── App.jsx         # Dashboard, tab IP Error/Total, Telemetri Worker, Benchmark Charts
        ├── main.jsx        # Entry point React
        └── styles.css      # Styling dashboard responsif
```

---

## Cara Menjalankan

### 1. Setup Backend
```bash
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
```

### 2. Generate File Log Dummy (Opsional)
File `backend/sample_logs/sample_500k.log` dan `sample_1m_attack.log` sudah tersedia. Untuk membuat ulang atau variasi lain:
```bash
python backend/generator.py --lines 1000000 --output backend/sample_logs/sample_1m_attack.log --seed 42
```

### 3. Jalankan Server Flask
```bash
python backend/app.py
```
Backend berjalan di `http://127.0.0.1:5000` (mode non-debug default agar aman saat live demo; aktifkan `FLASK_DEBUG=true` bila perlu).

### 4. Jalankan Frontend React
Di terminal terpisah:
```bash
cd frontend
npm install
npm run dev
```
Buka URL di terminal (biasanya `http://localhost:5173`). Request ke `/api/*` otomatis diteruskan ke Flask via proxy Vite.

---

## Ringkasan API

- **`GET /api/health`** — Status server, `cpu_count`, `server_pid`, `platform`, `python_version`, dan `chunk_strategy`.
- **`GET /api/sample-logs`** — Daftar file `.log`/`.txt` di `backend/sample_logs/` beserta ukurannya.
- **`POST /api/analyze`** — Parameter `multipart/form-data`: `file` / `sample_filename`, `chunk_size`, `max_workers`, `compare_sequential`, `compare_threadpool`. Mengembalikan hasil analisis (`top_10_error_ips`, `top_10_ips`, `suspicious_ip_count`, `workers_summary`, `chunk_logs`, `pid_list`), hasil pembanding, `speedup`, `speedup_thread`, dan `efficiency_pct`.
- **`POST /api/benchmark`** — Menjalankan benchmark sweep `Sequential`, `ThreadPool`, dan `ProcessPool` (`1, 2, 4, ..., N` core) serta mengembalikan data grafik & `best_mode`.

---

## Panduan Live Demo & Persiapan Tanya Jawab

1. Buka dua jendela berdampingan saat *share screen*: **Browser (`localhost:5173`)** dan **Terminal Flask**.
2. Pilih **`sample_1m_attack.log`**, set `4 worker`, aktifkan kedua toggle perbandingan, lalu klik **Jalankan analisis**.
   - Tunjukkan terminal Flask mencetak log `[PROCESSPOOL] PID-xxxx | chunk #n` secara *interleaved* (berbeda dari `server_pid`).
   - Klik tab **IP Error** vs **Total Req** untuk membuktikan CDN sehat (`192.0.2.x`) tidak salah dianggap penyerang.
   - Tunjukkan panel **Telemetri Worker** (4 PID berbeda vs ThreadPool 1 PID).
3. Klik tombol **Benchmark** untuk menampilkan grafik perbandingan **Sequential vs ThreadPool (GIL) vs ProcessPool (1–8 worker)** dan unduh hasilnya (`.json`) untuk dilampirkan di laporan.
4. Poin inti tanya jawab dosen:
   - **Kenapa `ProcessPoolExecutor` dan bukan `ThreadPoolExecutor`?** Karena parsing regex bersifat *CPU-bound*; *thread* tertahan GIL (`0,55×–0,77×`), sedangkan *process* memakai ruang memori dan GIL masing-masing (`1,98×–2,44×`).
   - **Di mana penggunaan `Lock`?** `_POOL_LOCK` di `backend/processor.py` melindungi pembuatan/reset *warm worker pool* dari race condition antar-request. Data analisis sendiri bebas race condition karena *Map* memakai `Counter` lokal per worker.
   - **Bagaimana jika worker crash atau file gagal dibaca?** Ada retry per chunk (`CHUNK_READ_RETRY = 1`) dan pemulihan otomatis `BrokenProcessPool` (pool rusak di-reset lalu dibuat ulang).
