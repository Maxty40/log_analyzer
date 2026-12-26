"""Sequential, ThreadPool (GIL demo), and ProcessPool byte-offset log analyzer.

Implements a true Map-Reduce pipeline for Apache/Nginx Combined Log Format:
  1. Split: compute newline-aligned byte ranges (zero string pickling over IPC).
  2. Map:   each worker opens the file directly, seeks to its byte range, parses
            lines using a compiled bytes regex, and builds local Counters
            (no shared mutable state -> no Lock needed).
  3. Reduce: main process merges compact IP/error Counters and records real
            worker PID / Thread ID telemetry.
"""

import atexit
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool
import os
import re
import threading
import time
from typing import Any

LOG_PATTERN = re.compile(
    rb'^(?P<ip>\S+)\s+\S+\s+\S+\s+\[[^\]]+\]\s+"[^"\r\n]*"\s+(?P<status>\d{3})\b'
)
CHUNK_READ_RETRY = 1
MAX_CHUNK_LOGS = 24

# Reusable process pools (like production Gunicorn/Celery worker pools) to avoid
# paying Windows `spawn` startup overhead on every HTTP request.
_POOL_LOCK = threading.Lock()
_WARM_POOLS: dict[int, ProcessPoolExecutor] = {}


def _warmup_worker(_: int) -> int:
    """No-op task executed once to eagerly spawn OS worker processes."""
    return os.getpid()


def _get_warm_pool(workers: int) -> tuple[ProcessPoolExecutor, float]:
    """Return a warmed ProcessPoolExecutor for `workers` and any spawn cost in ms."""
    with _POOL_LOCK:
        pool = _WARM_POOLS.get(workers)
        if pool is not None:
            return pool, 0.0
        spawn_start = time.perf_counter()
        pool = ProcessPoolExecutor(max_workers=workers)
        list(pool.map(_warmup_worker, range(workers)))
        spawn_ms = (time.perf_counter() - spawn_start) * 1000.0
        _WARM_POOLS[workers] = pool
        return pool, spawn_ms


def _reset_warm_pool(workers: int) -> None:
    """Discard a broken pool so the next request recreates healthy workers."""
    with _POOL_LOCK:
        pool = _WARM_POOLS.pop(workers, None)
        if pool is not None:
            pool.shutdown(wait=False, cancel_futures=True)


def _shutdown_pools() -> None:
    with _POOL_LOCK:
        for pool in _WARM_POOLS.values():
            pool.shutdown(wait=False, cancel_futures=True)
        _WARM_POOLS.clear()


atexit.register(_shutdown_pools)


def compute_byte_chunks(
    file_path: str, chunk_size_lines: int = 50_000
) -> list[tuple[int, str, int, int]]:
    """Partition a file into newline-aligned (chunk_id, path, start, end) slices."""
    if chunk_size_lines < 1:
        raise ValueError("chunk_size_lines must be at least 1")
    file_size = os.path.getsize(file_path)
    if file_size == 0:
        return []

    with open(file_path, "rb") as stream:
        sample_lines = 0
        sample_bytes = 0
        for _ in range(2_000):
            line = stream.readline()
            if not line:
                break
            sample_lines += 1
            sample_bytes += len(line)
        avg_bytes = max(16, sample_bytes // sample_lines) if sample_lines else 90
        target_bytes = max(64 * 1024, chunk_size_lines * avg_bytes)

        chunks: list[tuple[int, str, int, int]] = []
        start = 0
        chunk_id = 0
        while start < file_size:
            end = min(start + target_bytes, file_size)
            if end < file_size:
                stream.seek(end)
                stream.readline()
                end = stream.tell()
            chunks.append((chunk_id, file_path, start, end))
            start = end
            chunk_id += 1
        return chunks


def _process_byte_chunk(
    task: tuple[int, str, int, int],
) -> tuple[Any, ...]:
    """Process one newline-aligned byte slice inside a worker process or thread."""
    chunk_id, file_path, start, end = task
    pid = os.getpid()
    thread_id = threading.get_ident()
    started = time.perf_counter()

    attempts = 0
    while True:
        try:
            ip_total: Counter[bytes] = Counter()
            ip_404: Counter[bytes] = Counter()
            ip_500: Counter[bytes] = Counter()
            count_404 = 0
            count_500 = 0
            lines = 0
            malformed = 0

            with open(file_path, "rb") as stream:
                stream.seek(start)
                data = stream.read(end - start)

            match_fn = LOG_PATTERN.match
            for line in data.splitlines():
                lines += 1
                match = match_fn(line)
                if match is None:
                    malformed += 1
                    continue
                ip = match.group("ip")
                status = match.group("status")
                ip_total[ip] += 1
                if status == b"404":
                    count_404 += 1
                    ip_404[ip] += 1
                elif status == b"500":
                    count_500 += 1
                    ip_500[ip] += 1

            duration_ms = (time.perf_counter() - started) * 1000.0
            return (
                chunk_id,
                pid,
                thread_id,
                lines,
                malformed,
                end - start,
                duration_ms,
                count_404,
                count_500,
                ip_total,
                ip_404,
                ip_500,
                attempts,
                None,
            )
        except OSError as exc:
            if attempts < CHUNK_READ_RETRY:
                attempts += 1
                continue
            duration_ms = (time.perf_counter() - started) * 1000.0
            return (
                chunk_id,
                pid,
                thread_id,
                0,
                0,
                end - start,
                duration_ms,
                0,
                0,
                Counter(),
                Counter(),
                Counter(),
                attempts,
                str(exc),
            )


def _format_ip_entry(
    ip_bytes: bytes,
    ip_total: Counter[bytes],
    ip_404: Counter[bytes],
    ip_500: Counter[bytes],
    suspicious_error_threshold: int,
) -> dict[str, Any]:
    total = ip_total[ip_bytes]
    err_404 = ip_404[ip_bytes]
    err_500 = ip_500[ip_bytes]
    err_total = err_404 + err_500
    err_rate = round((err_total / total) * 100.0, 1) if total else 0.0
    is_suspicious = (
        (err_total >= 50 and err_rate >= 25.0)
        or err_total >= suspicious_error_threshold
    )
    return {
        "ip": ip_bytes.decode("ascii", errors="replace"),
        "count": total,
        "error_404": err_404,
        "error_500": err_500,
        "error_total": err_total,
        "error_rate": err_rate,
        "is_suspicious": is_suspicious,
    }


def _build_result(
    mode: str,
    ip_total: Counter[bytes],
    ip_404: Counter[bytes],
    ip_500: Counter[bytes],
    count_404: int,
    count_500: int,
    total_lines: int,
    malformed_lines: int,
    started: float,
    worker_stats: dict[str, dict[str, Any]],
    chunk_logs: list[dict[str, Any]],
    total_chunks: int,
    failed_chunks: int,
    total_retries: int,
    unique_pids: set[int],
    unique_threads: set[int],
    workers_configured: int,
) -> dict[str, Any]:
    duration_sec = time.perf_counter() - started
    ip_errors = ip_404 + ip_500
    active_ips = max(1, len(ip_total))
    avg_err = (count_404 + count_500) / active_ips
    suspicious_threshold = max(100, int(avg_err * 2.5))

    top_10_ips = [
        _format_ip_entry(ip, ip_total, ip_404, ip_500, suspicious_threshold)
        for ip, _ in sorted(ip_total.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    ]
    top_10_error_ips = [
        _format_ip_entry(ip, ip_total, ip_404, ip_500, suspicious_threshold)
        for ip, _ in sorted(ip_errors.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    ]
    suspicious_count = sum(
        1
        for ip, err_total in ip_errors.items()
        if (err_total >= 50 and (err_total / max(1, ip_total[ip])) * 100.0 >= 25.0)
        or err_total >= suspicious_threshold
    )

    workers_summary = sorted(
        (
            {
                "worker_id": entry["worker_id"],
                "pid": entry["pid"],
                "thread_id": entry["thread_id"],
                "chunks": entry["chunks"],
                "lines": entry["lines"],
                "bytes": entry["bytes"],
                "duration_ms": round(entry["duration_ms"], 1),
            }
            for entry in worker_stats.values()
        ),
        key=lambda item: (-item["lines"], str(item["worker_id"])),
    )

    throughput = int(total_lines / duration_sec) if duration_sec > 0 else 0
    return {
        "mode": mode,
        "top_10_ips": top_10_ips,
        "top_10_error_ips": top_10_error_ips,
        "suspicious_ip_count": suspicious_count,
        "suspicious_threshold": suspicious_threshold,
        "count_404": count_404,
        "count_500": count_500,
        "total_errors": count_404 + count_500,
        "total_lines": total_lines,
        "malformed_lines": malformed_lines,
        "duration_sec": duration_sec,
        "throughput_lines_per_sec": throughput,
        "workers_configured": workers_configured,
        "unique_pids": len(unique_pids),
        "unique_threads": len(unique_threads),
        "pid_list": sorted(unique_pids),
        "total_chunks": total_chunks,
        "failed_chunks": failed_chunks,
        "total_retries": total_retries,
        "workers_summary": workers_summary,
        "chunk_logs": sorted(chunk_logs, key=lambda c: c["chunk_id"])[:MAX_CHUNK_LOGS],
    }


def _reduce_results(
    mode: str,
    raw_results: list[tuple[Any, ...]],
    started: float,
    total_chunks: int,
    workers_configured: int,
    group_by_thread: bool = False,
    log_progress: bool = False,
) -> dict[str, Any]:
    ip_total: Counter[bytes] = Counter()
    ip_404: Counter[bytes] = Counter()
    ip_500: Counter[bytes] = Counter()
    count_404 = 0
    count_500 = 0
    total_lines = 0
    malformed_lines = 0
    failed_chunks = 0
    total_retries = 0
    unique_pids: set[int] = set()
    unique_threads: set[int] = set()
    worker_stats: dict[str, dict[str, Any]] = defaultdict(dict)
    chunk_logs: list[dict[str, Any]] = []

    for res in raw_results:
        (
            chunk_id,
            pid,
            thread_id,
            lines,
            malformed,
            chunk_bytes,
            duration_ms,
            err_404,
            err_500,
            c_ip_total,
            c_ip_404,
            c_ip_500,
            retries,
            error_msg,
        ) = res
        unique_pids.add(pid)
        unique_threads.add(thread_id)
        total_retries += retries

        if error_msg:
            failed_chunks += 1
        else:
            ip_total.update(c_ip_total)
            ip_404.update(c_ip_404)
            ip_500.update(c_ip_500)
            count_404 += err_404
            count_500 += err_500
            total_lines += lines
            malformed_lines += malformed

        worker_key = f"TID-{thread_id}" if group_by_thread else f"PID-{pid}"
        if worker_key not in worker_stats:
            worker_stats[worker_key] = {
                "worker_id": worker_key,
                "pid": pid,
                "thread_id": thread_id,
                "chunks": 0,
                "lines": 0,
                "bytes": 0,
                "duration_ms": 0.0,
            }
        entry = worker_stats[worker_key]
        entry["chunks"] += 1
        entry["lines"] += lines
        entry["bytes"] += chunk_bytes
        entry["duration_ms"] += duration_ms

        chunk_logs.append(
            {
                "chunk_id": chunk_id,
                "worker_id": worker_key,
                "pid": pid,
                "thread_id": thread_id,
                "lines": lines,
                "bytes": chunk_bytes,
                "duration_ms": round(duration_ms, 1),
                "count_404": err_404,
                "count_500": err_500,
                "error": error_msg,
            }
        )

        if log_progress:
            status_tag = f"ERR={error_msg}" if error_msg else f"{lines:,} baris"
            print(
                f"[{mode.upper()}] {worker_key} | chunk #{chunk_id} | {status_tag} | {duration_ms:.1f} ms",
                flush=True,
            )

    return _build_result(
        mode=mode,
        ip_total=ip_total,
        ip_404=ip_404,
        ip_500=ip_500,
        count_404=count_404,
        count_500=count_500,
        total_lines=total_lines,
        malformed_lines=malformed_lines,
        started=started,
        worker_stats=worker_stats,
        chunk_logs=chunk_logs,
        total_chunks=total_chunks,
        failed_chunks=failed_chunks,
        total_retries=total_retries,
        unique_pids=unique_pids,
        unique_threads=unique_threads,
        workers_configured=workers_configured,
    )


def analyze_sequential(
    file_path: str, chunk_size: int = 50_000, log_progress: bool = False
) -> dict[str, Any]:
    """Analyze a log file sequentially in the calling process (baseline)."""
    started = time.perf_counter()
    chunks = compute_byte_chunks(file_path, chunk_size)
    raw = [_process_byte_chunk(task) for task in chunks]
    return _reduce_results(
        mode="sequential",
        raw_results=raw,
        started=started,
        total_chunks=len(chunks),
        workers_configured=1,
        group_by_thread=False,
        log_progress=log_progress,
    )


def analyze_threadpool(
    file_path: str,
    chunk_size: int = 50_000,
    max_workers: int | None = None,
    log_progress: bool = False,
) -> dict[str, Any]:
    """Analyze byte chunks with ThreadPoolExecutor (demonstrates Python GIL)."""
    workers = max_workers or (os.cpu_count() or 1)
    started = time.perf_counter()
    chunks = compute_byte_chunks(file_path, chunk_size)
    raw: list[tuple[Any, ...]] = []
    if chunks:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(_process_byte_chunk, task) for task in chunks]
            for future in as_completed(futures):
                raw.append(future.result())
    return _reduce_results(
        mode="threadpool",
        raw_results=raw,
        started=started,
        total_chunks=len(chunks),
        workers_configured=workers,
        group_by_thread=True,
        log_progress=log_progress,
    )


def analyze_parallel(
    file_path: str,
    chunk_size: int = 50_000,
    max_workers: int | None = None,
    log_progress: bool = False,
) -> dict[str, Any]:
    """Analyze byte chunks across a warm ProcessPoolExecutor (bypasses GIL)."""
    workers = max_workers or (os.cpu_count() or 1)
    chunks = compute_byte_chunks(file_path, chunk_size)
    raw: list[tuple[Any, ...]] = []
    spawn_overhead_ms = 0.0
    if chunks:
        pool, spawn_overhead_ms = _get_warm_pool(workers)
        started = time.perf_counter()
        try:
            futures = [pool.submit(_process_byte_chunk, task) for task in chunks]
            for future in as_completed(futures):
                raw.append(future.result())
        except BrokenProcessPool:
            # Fault tolerance: recycle broken worker pool and retry once.
            _reset_warm_pool(workers)
            pool, extra_spawn = _get_warm_pool(workers)
            spawn_overhead_ms += extra_spawn
            raw = []
            started = time.perf_counter()
            futures = [pool.submit(_process_byte_chunk, task) for task in chunks]
            for future in as_completed(futures):
                raw.append(future.result())
    else:
        started = time.perf_counter()

    result = _reduce_results(
        mode="processpool",
        raw_results=raw,
        started=started,
        total_chunks=len(chunks),
        workers_configured=workers,
        group_by_thread=False,
        log_progress=log_progress,
    )
    result["spawn_overhead_ms"] = round(spawn_overhead_ms, 1)
    result["pool_strategy"] = "warm-reusable"
    return result


def run_benchmark_suite(
    file_path: str,
    chunk_size: int = 50_000,
    max_cpu: int | None = None,
    thread_workers: int | None = None,
) -> dict[str, Any]:
    """Benchmark Sequential vs ThreadPool (GIL) vs ProcessPool scaling."""
    cpu_limit = max(1, max_cpu or (os.cpu_count() or 1))
    thr_workers = max(1, min(cpu_limit, thread_workers or min(4, cpu_limit)))

    worker_steps = sorted({w for w in (1, 2, 4, 8, cpu_limit) if 1 <= w <= cpu_limit})
    entries: list[dict[str, Any]] = []

    seq = analyze_sequential(file_path, chunk_size, log_progress=False)
    baseline = seq["duration_sec"]
    entries.append(
        {
            "key": "sequential",
            "label": "Sequential",
            "mode": "sequential",
            "workers": 1,
            "duration_sec": round(baseline, 4),
            "speedup": 1.0,
            "efficiency_pct": 100.0,
            "unique_pids": seq["unique_pids"],
            "unique_threads": seq["unique_threads"],
            "throughput_lines_per_sec": seq["throughput_lines_per_sec"],
            "total_lines": seq["total_lines"],
            "count_404": seq["count_404"],
            "count_500": seq["count_500"],
        }
    )

    thr = analyze_threadpool(file_path, chunk_size, thr_workers, log_progress=False)
    thr_speedup = baseline / thr["duration_sec"] if thr["duration_sec"] > 0 else 0.0
    entries.append(
        {
            "key": f"threadpool-{thr_workers}",
            "label": f"ThreadPool ({thr_workers}T)",
            "mode": "threadpool",
            "workers": thr_workers,
            "duration_sec": round(thr["duration_sec"], 4),
            "speedup": round(thr_speedup, 2),
            "efficiency_pct": round((thr_speedup / thr_workers) * 100.0, 1),
            "unique_pids": thr["unique_pids"],
            "unique_threads": thr["unique_threads"],
            "throughput_lines_per_sec": thr["throughput_lines_per_sec"],
            "total_lines": thr["total_lines"],
            "count_404": thr["count_404"],
            "count_500": thr["count_500"],
        }
    )

    for w in worker_steps:
        par = analyze_parallel(file_path, chunk_size, w, log_progress=False)
        par_speedup = baseline / par["duration_sec"] if par["duration_sec"] > 0 else 0.0
        entries.append(
            {
                "key": f"processpool-{w}",
                "label": f"ProcessPool ({w}P)",
                "mode": "processpool",
                "workers": w,
                "duration_sec": round(par["duration_sec"], 4),
                "speedup": round(par_speedup, 2),
                "efficiency_pct": round((par_speedup / w) * 100.0, 1),
                "spawn_overhead_ms": par.get("spawn_overhead_ms", 0.0),
                "unique_pids": par["unique_pids"],
                "unique_threads": par["unique_threads"],
                "throughput_lines_per_sec": par["throughput_lines_per_sec"],
                "total_lines": par["total_lines"],
                "count_404": par["count_404"],
                "count_500": par["count_500"],
            }
        )

    best = max(entries, key=lambda item: item["speedup"])
    return {
        "entries": entries,
        "best_mode": best["label"],
        "best_speedup": best["speedup"],
        "chunk_size": chunk_size,
        "cpu_count": cpu_limit,
        "total_lines": seq["total_lines"],
        "file_size_bytes": os.path.getsize(file_path),
    }
