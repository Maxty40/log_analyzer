"""Flask REST API for uploading, analyzing, and benchmarking server access logs."""

from pathlib import Path
import os
import platform
import tempfile

from flask import Flask, jsonify, request
from flask_cors import CORS
from werkzeug.utils import secure_filename

try:
    from .processor import (
        analyze_parallel,
        analyze_sequential,
        analyze_threadpool,
        run_benchmark_suite,
    )
except ImportError:  # supports `python backend/app.py`
    from processor import (
        analyze_parallel,
        analyze_sequential,
        analyze_threadpool,
        run_benchmark_suite,
    )

BASE_DIR = Path(__file__).resolve().parent
SAMPLE_DIR = BASE_DIR / "sample_logs"
ALLOWED_EXTENSIONS = {".log", ".txt"}
SUPPORTED_CHUNKS = {10_000, 25_000, 50_000, 100_000}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": ["http://localhost:5173", "http://127.0.0.1:5173"]}})


def _parse_bool(value: str | None) -> bool:
    return (value or "false").strip().lower() in {"true", "1", "yes"}


def _resolve_log_source():
    """Return (path, display_name, is_temp, error_response) for the request."""
    uploaded = request.files.get("file")
    sample_filename = request.form.get("sample_filename", "").strip()

    if uploaded and uploaded.filename:
        filename = secure_filename(uploaded.filename)
        if Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
            return None, None, False, (jsonify({"error": "Hanya file .log dan .txt yang diterima."}), 400)
        with tempfile.NamedTemporaryFile(
            prefix="log-analyzer-", suffix=Path(filename).suffix, delete=False
        ) as temporary:
            uploaded.save(temporary)
            return temporary.name, filename, True, None

    if sample_filename:
        candidate = (SAMPLE_DIR / Path(sample_filename).name).resolve()
        if (
            candidate.parent != SAMPLE_DIR.resolve()
            or candidate.suffix.lower() not in ALLOWED_EXTENSIONS
            or not candidate.is_file()
        ):
            return None, None, False, (jsonify({"error": "File sample log tidak ditemukan."}), 404)
        return str(candidate), candidate.name, False, None

    return None, None, False, (jsonify({"error": "Unggah file log atau pilih sample_filename."}), 400)


@app.get("/api/health")
def health():
    """Report API availability, host CPU count, and main server PID."""
    return jsonify(
        {
            "status": "ok",
            "cpu_count": os.cpu_count() or 1,
            "server_pid": os.getpid(),
            "platform": platform.system(),
            "python_version": platform.python_version(),
            "chunk_strategy": "byte-offset",
        }
    )


@app.get("/api/sample-logs")
def sample_logs():
    """List available generated log files and their byte sizes."""
    SAMPLE_DIR.mkdir(parents=True, exist_ok=True)
    files = [
        {"filename": path.name, "size_bytes": path.stat().st_size}
        for path in sorted(SAMPLE_DIR.iterdir())
        if path.is_file() and path.suffix.lower() in ALLOWED_EXTENSIONS
    ]
    return jsonify({"files": files})


@app.post("/api/analyze")
def analyze():
    """Analyze an uploaded or selected sample log and return metrics & telemetry."""
    path, display_name, is_temp, err = _resolve_log_source()
    if err:
        return err

    try:
        try:
            chunk_size = int(request.form.get("chunk_size", 50_000))
            workers = int(request.form.get("max_workers", os.cpu_count() or 1))
        except (TypeError, ValueError):
            return jsonify({"error": "chunk_size dan max_workers harus berupa bilangan bulat."}), 400

        cpu_count = os.cpu_count() or 1
        if chunk_size not in SUPPORTED_CHUNKS:
            return jsonify({"error": "Ukuran chunk tidak didukung."}), 400
        if workers < 1 or workers > cpu_count:
            return jsonify({"error": f"max_workers harus antara 1 dan {cpu_count}."}), 400

        compare_seq = _parse_bool(request.form.get("compare_sequential"))
        compare_thr = _parse_bool(request.form.get("compare_threadpool"))
        file_size = os.path.getsize(path)

        print(
            f"\n=== [ANALYZE] file={display_name} ({file_size / 1024 / 1024:.2f} MB) | "
            f"server_pid={os.getpid()} | workers={workers} | chunk={chunk_size} ===",
            flush=True,
        )
        parallel = analyze_parallel(path, chunk_size, workers, log_progress=True)
        sequential = None
        threadpool = None
        speedup = None
        speedup_thread = None
        efficiency_pct = None

        if compare_seq:
            sequential = analyze_sequential(path, chunk_size, log_progress=True)
            if parallel["duration_sec"] > 0:
                speedup = sequential["duration_sec"] / parallel["duration_sec"]
                efficiency_pct = (speedup / workers) * 100.0

        if compare_thr:
            threadpool = analyze_threadpool(path, chunk_size, workers, log_progress=True)
            if sequential and threadpool["duration_sec"] > 0:
                speedup_thread = sequential["duration_sec"] / threadpool["duration_sec"]

        return jsonify(
            {
                "config": {
                    "filename": display_name,
                    "file_size_bytes": file_size,
                    "chunk_size": chunk_size,
                    "max_workers": workers,
                    "server_pid": os.getpid(),
                },
                "parallel": parallel,
                "sequential": sequential,
                "threadpool": threadpool,
                "speedup": speedup,
                "speedup_thread": speedup_thread,
                "efficiency_pct": efficiency_pct,
            }
        )
    except OSError as exc:
        app.logger.exception("Could not read log file")
        return jsonify({"error": f"Gagal membaca file log: {exc}"}), 400
    finally:
        if is_temp and path and os.path.exists(path):
            os.unlink(path)


@app.post("/api/benchmark")
def benchmark():
    """Run Sequential vs ThreadPool (GIL) vs ProcessPool scaling benchmark."""
    path, display_name, is_temp, err = _resolve_log_source()
    if err:
        return err

    try:
        try:
            chunk_size = int(request.form.get("chunk_size", 50_000))
            workers = int(request.form.get("max_workers", os.cpu_count() or 1))
        except (TypeError, ValueError):
            return jsonify({"error": "chunk_size dan max_workers harus berupa bilangan bulat."}), 400

        if chunk_size not in SUPPORTED_CHUNKS:
            return jsonify({"error": "Ukuran chunk tidak didukung."}), 400

        cpu_count = os.cpu_count() or 1
        thread_workers = max(1, min(cpu_count, workers))

        print(
            f"\n=== [BENCHMARK] file={display_name} | chunk={chunk_size} | cpu={cpu_count} ===",
            flush=True,
        )
        suite = run_benchmark_suite(
            path, chunk_size=chunk_size, max_cpu=cpu_count, thread_workers=thread_workers
        )
        suite["filename"] = display_name
        suite["server_pid"] = os.getpid()
        print(
            f"=== [BENCHMARK DONE] best={suite['best_mode']} ({suite['best_speedup']}x) ===",
            flush=True,
        )
        return jsonify(suite)
    except OSError as exc:
        app.logger.exception("Benchmark failed")
        return jsonify({"error": f"Benchmark gagal membaca file: {exc}"}), 400
    finally:
        if is_temp and path and os.path.exists(path):
            os.unlink(path)


@app.errorhandler(413)
def too_large(_error):
    """Return a readable error for uploads above the configured limit."""
    return jsonify({"error": "File melebihi batas unggahan 256 MB."}), 413


if __name__ == "__main__":
    debug_mode = _parse_bool(os.getenv("FLASK_DEBUG", "false"))
    app.run(host="127.0.0.1", port=5000, debug=debug_mode)
