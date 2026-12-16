"""Flask REST API for uploading and analyzing server access logs."""

from pathlib import Path
import os
import tempfile

from flask import Flask, jsonify, request
from flask_cors import CORS
from werkzeug.utils import secure_filename

try:
    from .processor import analyze_parallel, analyze_sequential
except ImportError:  # supports `python backend/app.py`
    from processor import analyze_parallel, analyze_sequential

BASE_DIR = Path(__file__).resolve().parent
SAMPLE_DIR = BASE_DIR / "sample_logs"
ALLOWED_EXTENSIONS = {".log", ".txt"}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": ["http://localhost:5173", "http://127.0.0.1:5173"]}})


@app.get("/api/health")
def health():
    """Report API availability and the host CPU count."""
    return jsonify({"status": "ok", "cpu_count": os.cpu_count() or 1})


@app.get("/api/sample-logs")
def sample_logs():
    """List available generated log files and their byte sizes."""
    SAMPLE_DIR.mkdir(parents=True, exist_ok=True)
    files = [{"filename": path.name, "size_bytes": path.stat().st_size}
             for path in sorted(SAMPLE_DIR.iterdir())
             if path.is_file() and path.suffix.lower() in ALLOWED_EXTENSIONS]
    return jsonify({"files": files})


@app.post("/api/analyze")
def analyze():
    """Analyze an uploaded or selected sample log and return metrics."""
    uploaded = request.files.get("file")
    sample_filename = request.form.get("sample_filename", "").strip()
    temporary_path = None
    try:
        if uploaded and uploaded.filename:
            filename = secure_filename(uploaded.filename)
            if Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
                return jsonify({"error": "Only .log and .txt files are accepted."}), 400
            with tempfile.NamedTemporaryFile(prefix="log-analyzer-", suffix=Path(filename).suffix,
                                             delete=False) as temporary:
                temporary_path = temporary.name
                uploaded.save(temporary)
        elif sample_filename:
            # Resolve and constrain the path to prevent traversal outside sample_logs.
            candidate = (SAMPLE_DIR / Path(sample_filename).name).resolve()
            if candidate.parent != SAMPLE_DIR.resolve() or candidate.suffix.lower() not in ALLOWED_EXTENSIONS or not candidate.is_file():
                return jsonify({"error": "Selected sample log was not found."}), 404
            temporary_path = str(candidate)
        else:
            return jsonify({"error": "Provide a log file or sample_filename."}), 400

        try:
            chunk_size = int(request.form.get("chunk_size", 50_000))
            workers = int(request.form.get("max_workers", os.cpu_count() or 1))
        except (TypeError, ValueError):
            return jsonify({"error": "chunk_size and max_workers must be integers."}), 400
        if chunk_size not in {10_000, 25_000, 50_000, 100_000}:
            return jsonify({"error": "Unsupported chunk_size."}), 400
        if workers < 1 or workers > (os.cpu_count() or 1):
            return jsonify({"error": "max_workers is outside the available CPU range."}), 400
        compare = request.form.get("compare_sequential", "false").lower() in {"true", "1", "yes"}
        parallel = analyze_parallel(temporary_path, chunk_size, workers)
        response = {"parallel": parallel, "sequential": None, "speedup": None}
        if compare:
            sequential = analyze_sequential(temporary_path)
            response["sequential"] = sequential
            response["speedup"] = (sequential["duration_sec"] / parallel["duration_sec"]
                                   if parallel["duration_sec"] else None)
        return jsonify(response)
    except OSError as exc:
        app.logger.exception("Could not read log file")
        return jsonify({"error": f"Could not read log file: {exc}"}), 400
    finally:
        if temporary_path and uploaded and os.path.exists(temporary_path):
            os.unlink(temporary_path)


@app.errorhandler(413)
def too_large(_error):
    """Return a readable error for uploads above the configured limit."""
    return jsonify({"error": "File exceeds the 256 MB upload limit."}), 413


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
