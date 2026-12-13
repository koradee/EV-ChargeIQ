"""Benchmark the approved Argon2id parameters on this machine.

Run from backend/:
    ../.venv/Scripts/python.exe scripts/benchmark_password_hashing.py

Reports hash and verify latency, and peak process memory before and after
hashing. Uses only a random throwaway password; prints no secrets.
"""
import os
import secrets
import statistics
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.auth import passwords  # noqa: E402


def peak_memory_mib() -> float:
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                        ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
        counters = Counters()
        counters.cb = ctypes.sizeof(Counters)
        kernel32, psapi = ctypes.WinDLL("kernel32"), ctypes.WinDLL("psapi")
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
        psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
        if not psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
            raise OSError("GetProcessMemoryInfo failed")
        return counters.PeakWorkingSetSize / 2**20
    import resource
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / 2**20 if sys.platform == "darwin" else peak / 1024


def timed(function, *args, runs: int = 20) -> list[float]:
    samples = []
    for _ in range(runs):
        start = time.perf_counter()
        function(*args)
        samples.append((time.perf_counter() - start) * 1000)
    return samples


def main() -> None:
    password = secrets.token_urlsafe(24)
    print(f"Argon2id m={passwords.ARGON2_MEMORY_COST_KIB} KiB, t={passwords.ARGON2_TIME_COST}, "
          f"p={passwords.ARGON2_PARALLELISM}, concurrent slots={passwords.HASHING_SLOTS}")
    print(f"CPU threads available: {os.cpu_count()}")
    before = peak_memory_mib()
    stored = passwords.hash_password(password)
    hashes = timed(passwords.hash_password, password)
    verifies = timed(passwords.verify_password, password, stored)
    after_single = peak_memory_mib()
    threads = [threading.Thread(target=passwords.hash_password, args=(password,)) for _ in range(8)]
    start = time.perf_counter()
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    burst = (time.perf_counter() - start) * 1000
    after_burst = peak_memory_mib()
    for label, samples in (("hash", hashes), ("verify", verifies)):
        print(f"{label:>6}: median {statistics.median(samples):.1f} ms, "
              f"min {min(samples):.1f} ms, max {max(samples):.1f} ms ({len(samples)} runs)")
    print(f"8 concurrent hashes through {passwords.HASHING_SLOTS} slots: {burst:.0f} ms total")
    print(f"peak memory: {before:.0f} MiB before, {after_single:.0f} MiB after sequential, "
          f"{after_burst:.0f} MiB after concurrent burst")


if __name__ == "__main__":
    main()
