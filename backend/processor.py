"""Sequential and process-parallel analysis for Apache/Nginx access logs."""

from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from itertools import islice
import re
import time
from typing import TextIO

LOG_PATTERN = re.compile(r'^(?P<ip>\S+)\s+\S+\s+\S+\s+\[[^]]+\]\s+"[^"\n]*"\s+(?P<status>\d{3})\b')


def process_chunk(lines: list[str]) -> tuple[Counter, int, int]:
    """Return IP counts and 404/500 totals for one independent chunk."""
    ips: Counter = Counter()
    count_404 = count_500 = 0
    for line in lines:
        match = LOG_PATTERN.match(line)
        if not match:
            continue
        ips[match.group("ip")] += 1
        status = match.group("status")
        count_404 += status == "404"
        count_500 += status == "500"
    return ips, count_404, count_500


def _process_chunk_with_size(lines: list[str]) -> tuple[Counter, int, int, int]:
    """Process one chunk and include its source line count for the reducer."""
    ips, count_404, count_500 = process_chunk(lines)
    return ips, count_404, count_500, len(lines)


def read_in_chunks(file_obj: TextIO, chunk_size: int = 50_000):
    """Yield successive lists containing at most chunk_size lines."""
    if chunk_size < 1:
        raise ValueError("chunk_size must be at least 1")
    while chunk := list(islice(file_obj, chunk_size)):
        yield chunk


def _empty_result() -> dict:
    """Create the shared result shape used by both analysis modes."""
    return {"top_10_ips": [], "count_404": 0, "count_500": 0,
            "total_lines": 0, "duration_sec": 0.0}


def _result(ips: Counter, count_404: int, count_500: int,
            total_lines: int, started: float) -> dict:
    """Build a stable JSON-serializable result and elapsed time."""
    return {"top_10_ips": [{"ip": ip, "count": count}
                           for ip, count in ips.most_common(10)],
            "count_404": count_404, "count_500": count_500,
            "total_lines": total_lines, "duration_sec": time.perf_counter() - started}


def analyze_sequential(file_path: str) -> dict:
    """Analyze a log file in the calling process as a performance baseline."""
    started = time.perf_counter()
    ips: Counter = Counter()
    count_404 = count_500 = total_lines = 0
    with open(file_path, "r", encoding="utf-8", errors="replace") as source:
        for chunk in read_in_chunks(source):
            chunk_ips, errors_404, errors_500 = process_chunk(chunk)
            ips.update(chunk_ips)
            count_404 += errors_404
            count_500 += errors_500
            total_lines += len(chunk)
    return _result(ips, count_404, count_500, total_lines, started)


def analyze_parallel(file_path: str, chunk_size: int = 50_000,
                     max_workers: int | None = None) -> dict:
    """Analyze chunks in separate processes and reduce their compact results."""
    if chunk_size < 1:
        raise ValueError("chunk_size must be at least 1")
    started = time.perf_counter()
    ips: Counter = Counter()
    count_404 = count_500 = total_lines = 0
    with open(file_path, "r", encoding="utf-8", errors="replace") as source:
        with ProcessPoolExecutor(max_workers=max_workers) as pool:
            for chunk_ips, errors_404, errors_500, chunk_lines in pool.map(
                    _process_chunk_with_size, read_in_chunks(source, chunk_size)):
                ips.update(chunk_ips)
                count_404 += errors_404
                count_500 += errors_500
                total_lines += chunk_lines
    return _result(ips, count_404, count_500, total_lines, started)
