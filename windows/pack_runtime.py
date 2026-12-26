"""Parts of a standard Windows CPython distribution needed by the viewer."""
import os
from pathlib import Path
import sys
import sysconfig

EXCLUDE = {
    "__pycache__", "site-packages", "dist-packages", "test", "tests", "testdata",
    "ensurepip", "venv", "idlelib", "tkinter", "turtledemo", "lib2to3", "unittest",
    "pydoc_data", "msilib", "curses", "dbm", "sqlite3", "distutils",
}
EXCLUDE_FILES = {"sitecustomize.py", "usercustomize.py", "_sysconfigdata.py"}
WIN_DLLS = {"libcrypto-3.dll", "libssl-3.dll", "libffi-8.dll", "zlib1.dll"}


def runtime_files():
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12):
        raise ValueError("Use the installed Windows Python 3.12 to build this app.")
    home = Path(sys.base_prefix).resolve()
    stdlib = Path(sysconfig.get_path("stdlib")).resolve()
    if stdlib != home / "Lib" or not (home / "python312.dll").is_file():
        raise ValueError("Build from a full local Python 3.12 installation, not an embedded archive.")
    for name in ("python.exe", "python3.dll", "python312.dll", "vcruntime140.dll",
                 "vcruntime140_1.dll", "LICENSE.txt"):
        yield "Runtime/" + name, home / name
    # Only package-relative imports: no workplace PATH, roaming site, .pth
    # hooks or PYTHONPATH can shadow the runtime or its app modules.
    yield "Runtime/python312._pth", b".\nLib\nDLLs\n../Studio\n"
    for here, folders, files in os.walk(stdlib):
        folders[:] = sorted(d for d in folders if d.lower() not in EXCLUDE
                            and not (Path(here) / d).is_symlink()
                            and not (Path(here) / d).is_junction())
        for name in sorted(files):
            src = Path(here) / name
            if (src.suffix in (".py", ".txt") and name.lower() not in EXCLUDE_FILES
                    and not name.startswith(("test_", "_test", "xxlimited")) and not src.is_symlink()):
                yield "Runtime/Lib/" + src.relative_to(stdlib).as_posix(), src
    for src in sorted((home / "DLLs").iterdir()):
        if src.name in WIN_DLLS or (
                src.suffix == ".pyd" and not src.name.startswith(("_test", "_ctypes_test", "_tkinter",
                                                                 "_msi", "_sqlite3", "xxlimited"))):
            yield "Runtime/DLLs/" + src.name, src
