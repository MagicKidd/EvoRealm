"""Cross-platform non-blocking advisory file locks (POSIX fcntl + Windows msvcrt fallback)."""

from __future__ import annotations

import os

try:
    import fcntl as _fcntl
except ImportError:  # pragma: no cover - Windows
    _fcntl = None

try:
    import msvcrt as _msvcrt
except ImportError:  # pragma: no cover - POSIX
    _msvcrt = None


def try_lock_exclusive(file_obj) -> bool:
    """Acquire a non-blocking exclusive lock on an open file descriptor."""
    if _fcntl is not None:
        try:
            _fcntl.flock(file_obj, _fcntl.LOCK_EX | _fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            return False
    if _msvcrt is not None:  # pragma: no cover
        try:
            file_obj.seek(0)
            if os.fstat(file_obj.fileno()).st_size == 0:
                file_obj.write(b"0")
                file_obj.flush()
                file_obj.seek(0)
            _msvcrt.locking(file_obj.fileno(), _msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False
    return True


def unlock(file_obj) -> None:
    """Release an advisory lock if held."""
    if _fcntl is not None:
        try:
            _fcntl.flock(file_obj, _fcntl.LOCK_UN)
        except OSError:
            pass
    elif _msvcrt is not None:  # pragma: no cover
        try:
            file_obj.seek(0)
            _msvcrt.locking(file_obj.fileno(), _msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
