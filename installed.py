"""Every plugin on this machine in one list, however it was installed.

storelib.PluginStore manages plugins that came from a catalog as a ZIP. This
module adds the rest: git clones, folders copied in by hand, and the plugins
built into feedBack. Git clones are updated in place with a fast-forward, and
never when they hold changes the remote does not have.

Like storelib, importing this module performs no filesystem or network I/O.
"""

from __future__ import annotations

import errno
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any


SELF_ID = "plugin_store"
GIT_TIMEOUT = 20
FETCH_TIMEOUT = 45
MAX_LISTED_FILES = 5


def _is_bytecode(path: str) -> bool:
    return path.endswith((".pyc", ".pyo")) or "__pycache__/" in path


def web_url(remote: str) -> str | None:
    """A https:// link for a git remote, without any embedded credentials."""
    match = re.fullmatch(r"(?:https?://(?:[^@/]+@)?|ssh://git@|git@)([^/:]+)[/:](.+?)(?:\.git)?/?", remote.strip())
    return f"https://{match[1]}/{match[2]}" if match else None


def parse_status(text: str) -> dict[str, Any]:
    """Parse ``git status --porcelain=v2 --branch``."""
    info: dict[str, Any] = {
        "commit": None, "branch": None, "upstream": None,
        "ahead": 0, "behind": 0, "changed": [], "bytecode": [],
    }
    # Fields before the path, by entry type (see git-status, porcelain v2).
    path_field = {"1": 8, "2": 9, "u": 10}
    for line in text.splitlines():
        if line.startswith("# branch.oid "):
            info["commit"] = line.split(" ", 2)[2]
        elif line.startswith("# branch.head "):
            info["branch"] = line.split(" ", 2)[2]
        elif line.startswith("# branch.upstream "):
            info["upstream"] = line.split(" ", 2)[2]
        elif line.startswith("# branch.ab "):
            ahead, behind = line.split(" ")[2:4]
            info["ahead"], info["behind"] = int(ahead), -int(behind)
        elif line[:1] in path_field:
            index = path_field[line[0]]
            path = line.split(" ", index)[index].split("\t")[0]
            info["bytecode" if _is_bytecode(path) else "changed"].append(path)
    # No branch.ab line means the upstream branch is unknown locally.
    if "# branch.ab " not in text:
        info["upstream"] = None
    return info


def _recycle_bin_keeps(path: Path) -> bool:
    """False when Windows is set to delete instead, or the folder is too big.

    Windows would then delete the folder for good without a word.
    """
    import winreg

    size = sum(item.stat().st_size for item in path.rglob("*") if item.is_file())
    volumes = r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, volumes) as root:
            for index in range(winreg.QueryInfoKey(root)[0]):
                with winreg.OpenKey(root, winreg.EnumKey(root, index)) as volume:
                    if winreg.QueryValueEx(volume, "NukeOnDelete")[0]:
                        return False
                    if size > winreg.QueryValueEx(volume, "MaxCapacity")[0] * 1024 * 1024:
                        return False
    except OSError:
        return False
    return True


def recycle_windows(path: Path) -> bool:
    """Send a folder to the Windows Recycle Bin. False if that can't be done."""
    import ctypes
    from ctypes import wintypes

    drive_fixed = 3  # other drive types have no Recycle Bin and delete for good
    if ctypes.windll.kernel32.GetDriveTypeW(path.anchor) != drive_fixed or not _recycle_bin_keeps(path):
        return False

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT),
            ("pFrom", ctypes.c_void_p), ("pTo", ctypes.c_void_p),
            ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    fo_delete = 3
    # ALLOWUNDO | NOCONFIRMATION | SILENT | NOERRORUI
    flags = 0x0040 | 0x0010 | 0x0004 | 0x0400
    source = ctypes.create_unicode_buffer(str(path) + "\0")  # double-NUL list
    operation = SHFILEOPSTRUCTW(
        None, fo_delete, ctypes.addressof(source), None, flags, False, None, None
    )
    code = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation))
    return code == 0 and not operation.fAnyOperationsAborted and not path.exists()


class InstalledPlugins:
    """`store` is a storelib.PluginStore and `lib` is the storelib module."""

    def __init__(self, store: Any, lib: Any):
        self.store = store
        self.lib = lib
        self.undo_path = store.state_dir / "git-undo.json"
        self.removed_dir = store.state_dir / "removed"
        self._lock = threading.Lock()
        self._checked = False
        self._fetch_errors: dict[str, str] = {}  # from the last check, by plugin id

    # ---------- git ----------

    def _git(self, folder: Path, *args: str, timeout: int = GIT_TIMEOUT) -> str:
        env = {
            **os.environ,
            "GIT_TERMINAL_PROMPT": "0",
            "GCM_INTERACTIVE": "never",
            "GIT_OPTIONAL_LOCKS": "0",
            "LC_ALL": "C",
        }
        try:
            result = subprocess.run(
                ["git", "-c", "core.quotepath=off", *args],
                cwd=str(folder), env=env, stdin=subprocess.DEVNULL,
                capture_output=True, encoding="utf-8", errors="replace", timeout=timeout,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except FileNotFoundError as exc:
            raise self.lib.StoreError("Git is not installed, so this clone can't be updated here.", 409) from exc
        except subprocess.TimeoutExpired as exc:
            raise self.lib.StoreError("Git took too long to answer. Try again.", 504) from exc
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip().splitlines()
            if args[0] == "fetch" and any("not found" in line.lower() for line in detail):
                raise self.lib.StoreError("Its GitHub page is gone or private, so it can't be checked for updates.", 502)
            raise self.lib.StoreError(f"Git: {detail[-1] if detail else 'command failed'}", 502)
        return result.stdout

    def _status(self, folder: Path) -> dict[str, Any]:
        return parse_status(
            self._git(folder, "status", "--porcelain=v2", "--branch", "--untracked-files=no")
        )

    def _incoming(self, folder: Path, plugin_id: str) -> tuple[str | None, str | None]:
        """(version, problem) of the plugin.json an update would bring in."""
        try:
            manifest = json.loads(self._git(folder, "show", "@{u}:plugin.json"))
        except (self.lib.StoreError, ValueError):
            return None, "The new version has no readable plugin.json."
        if not isinstance(manifest, dict) or manifest.get("id") != plugin_id:
            return None, "The new version is a different plugin."
        version = str(manifest.get("version") or "") or None
        minimum, host = manifest.get("minHost"), self.store.host_version
        semver = self.lib.SEMVER_RE.fullmatch
        if host and isinstance(minimum, str) and semver(minimum) and self.lib.compare_versions(host, minimum) < 0:
            return version, f"The new version needs feedBack {minimum} or newer; this is {host}."
        return version, None

    def _undo_records(self) -> dict[str, Any]:
        data = self.lib.read_json(self.undo_path, {})
        return data if isinstance(data, dict) else {}

    def _set_undo(self, plugin_id: str, record: dict[str, Any] | None) -> None:
        records = self._undo_records()
        if record is None:
            records.pop(plugin_id, None)
        else:
            records[plugin_id] = record
        self.lib.atomic_write_json(self.undo_path, records)

    def _describe_git(self, row: dict[str, Any], folder: Path, *, check: bool) -> None:
        row["origin"] = "git"
        try:
            row["repository"] = web_url(self._git(folder, "remote", "get-url", "origin"))
        except self.lib.StoreError:
            pass  # no remote called origin; the status below says the rest
        try:
            if check:
                self._fetch_errors.pop(row["id"], None)
                try:
                    self._git(folder, "fetch", "--quiet", timeout=FETCH_TIMEOUT)
                except self.lib.StoreError as exc:
                    self._fetch_errors[row["id"]] = exc.message
            status = self._status(folder)
        except self.lib.StoreError as exc:
            row.update(state="error", reason=exc.message)
            return

        row["commits_behind"] = status["behind"]
        if status["ahead"] or status["changed"]:
            row["state"] = "local_changes"
            row["local_commits"] = status["ahead"]
            row["changed_files"] = status["changed"][:MAX_LISTED_FILES]
            row["changed_count"] = len(status["changed"])
            return
        undo = self._undo_records().get(row["id"])
        if isinstance(undo, dict) and undo.get("to") == status["commit"]:
            row.update(can_undo=True, undo_version=undo.get("version"))
        if row["id"] in self._fetch_errors:
            row.update(state="error", reason=self._fetch_errors[row["id"]])
        elif not status["upstream"]:
            row.update(state="no_source", reason="This clone isn't following a branch, so there is nothing to update from.")
        elif status["behind"]:
            version, problem = self._incoming(folder, row["id"])
            row.update(new_version=version)
            if problem:
                row.update(state="blocked", reason=problem)
            else:
                row.update(state="update", can_update=True)
        else:
            row["state"] = "current"

    # ---------- listing ----------

    def _catalog_states(self, *, check: bool) -> dict[str, dict[str, Any]]:
        """Catalog entry for each ZIP or built-in plugin, by plugin id."""
        managed = self.store._managed()
        states: dict[str, dict[str, Any]] = {}
        try:
            stores = self.store.catalog(force_refresh=check)["stores"]
        except self.lib.StoreError:
            return states
        for source in stores:
            for plugin in source["plugins"]:
                owner = managed.get(plugin["id"])
                expected = owner.get("store_id") if isinstance(owner, dict) else self.lib.OFFICIAL_STORE_ID
                if source["id"] == expected and plugin.get("install_source") in {"store", "builtin"}:
                    states[plugin["id"]] = plugin
        return states

    def _row(self, plugin_id: str, folder: Path, *, builtin: bool, check: bool,
             catalog: dict[str, dict[str, Any]], excluded: set[str]) -> dict[str, Any]:
        row: dict[str, Any] = {
            "id": plugin_id, "name": plugin_id, "description": "", "version": None,
            "folder": folder.name, "origin": "builtin" if builtin else "manual",
            "repository": None, "state": "current" if builtin else "no_source", "reason": None,
            "new_version": None, "can_update": False, "can_undo": False, "undo_version": None,
            "can_remove": not builtin and plugin_id != SELF_ID,
            "excluded": plugin_id in excluded, "third_party": False,
            "has_settings": False, "has_screen": False, "nav_screen": None,
        }
        try:
            manifest = self.lib.read_plugin_manifest(folder)
        except (self.lib.StoreError, OSError, ValueError):
            row.update(state="error", reason="plugin.json can't be read.")
            return row
        settings, nav, screen = manifest.get("settings"), manifest.get("nav"), manifest.get("screen")
        row.update(
            name=str(manifest.get("name") or plugin_id),
            description=str(manifest.get("description") or ""),
            version=str(manifest.get("version") or "") or None,
            has_settings=isinstance(settings, dict) and bool(settings.get("html")),
            nav_screen=nav.get("screen") if isinstance(nav, dict) else None,
        )
        row["has_screen"] = bool(row["nav_screen"] or screen)

        if not builtin and (folder / ".git").exists():
            row["third_party"] = True
            self._describe_git(row, folder, check=check)
        elif plugin_id == SELF_ID:
            row["reason"] = "Updates itself from the Plugin Store page."
        elif plugin_id in catalog:
            entry = catalog[plugin_id]
            row.update(
                origin="builtin" if builtin else "store",
                repository=entry.get("repository"),
                third_party=entry.get("third_party") is True,
                can_undo=entry.get("rollback_available") is True,
                undo_version=entry.get("rollback_version"),
                state="current",
            )
            if entry.get("status") == "update_available" and entry.get("can_update"):
                row.update(state="update", can_update=True, new_version=entry["version"])
            elif entry.get("status") in {"incompatible", "broken"}:
                row.update(state="blocked", reason=entry.get("compatibility_reason") or entry.get("error"))
        elif not builtin:
            row["reason"] = "Copied in by hand, so there is nothing to update from."
        return row

    def _folders(self) -> dict[str, tuple[Path, bool]]:
        """Plugin id -> (folder, is built in), choosing the copy feedBack loads."""
        user = self.store._folder_index(self.store.plugin_root)
        builtin = self.store._folder_index(self.store.builtin_root)
        found = {plugin_id: (folder, True) for plugin_id, folder in builtin.items()}
        for plugin_id, folder in user.items():
            if not self.store._builtin_locked(plugin_id):
                found[plugin_id] = (folder, False)
        return found

    def list(self, *, check: bool = False) -> dict[str, Any]:
        folders = self._folders()
        catalog = self._catalog_states(check=check)
        excluded = self.store._exclusions()
        with ThreadPoolExecutor(max_workers=8) as pool:
            rows = list(pool.map(
                lambda item: self._row(
                    item[0], item[1][0], builtin=item[1][1],
                    check=check, catalog=catalog, excluded=excluded,
                ),
                folders.items(),
            ))
        rows.sort(key=lambda row: row["name"].casefold())
        self._checked = self._checked or check
        return {"plugins": rows, "checked": self._checked, "plugin_root": str(self.store.plugin_root)}

    def _find(self, plugin_id: str, *, check: bool = False) -> tuple[dict[str, Any], Path]:
        found = self._folders().get(plugin_id)
        if found is None:
            raise self.lib.StoreError("Plugin is not installed.", 404)
        folder, builtin = found
        is_git = not builtin and (folder / ".git").exists()
        row = self._row(
            plugin_id, folder, builtin=builtin, check=check,
            catalog={} if is_git else self._catalog_states(check=False),
            excluded=self.store._exclusions(),
        )
        return row, folder

    # ---------- changes ----------

    def _move_git(self, folder: Path, *command: str) -> None:
        """Move the checkout, first dropping tracked bytecode Python rewrote."""
        bytecode = self._status(folder)["bytecode"]
        if bytecode:
            self._git(folder, "checkout", "--quiet", "HEAD", "--", *bytecode)
        self._git(folder, *command)

    def _refuse(self, row: dict[str, Any]) -> None:
        if row["state"] == "local_changes":
            raise self.lib.StoreError(
                f"{row['name']} has changes of your own that an update could lose, so it was left alone.", 409
            )
        raise self.lib.StoreError(row["reason"] or f"{row['name']} has no update to install.", 409)

    def _update(self, plugin_id: str, *, acknowledge_third_party: bool) -> dict[str, Any]:
        row, folder = self._find(plugin_id, check=True)
        if not row["can_update"]:
            self._refuse(row)
        if row["third_party"] and not acknowledge_third_party:
            raise self.lib.StoreError(
                "Third-party plugins execute code inside feedBack. Explicit risk acknowledgement is required.", 400
            )
        if row["origin"] != "git":
            owner = self.store._managed().get(plugin_id)
            return self.store.install(
                plugin_id, replace=True,
                store_id=owner["store_id"] if isinstance(owner, dict) else self.lib.OFFICIAL_STORE_ID,
                acknowledge_third_party=acknowledge_third_party,
            )
        before = self._status(folder)["commit"]
        self._move_git(folder, "merge", "--quiet", "--ff-only", "@{u}")
        self._set_undo(plugin_id, {
            "commit": before, "version": row["version"],
            "to": self._status(folder)["commit"], "at": time.time(),
        })
        return {
            "ok": True, "plugin_id": plugin_id, "operation": "update",
            "version": row["new_version"], "restart_required": True,
        }

    def update(self, plugin_id: str, *, acknowledge_third_party: bool = False) -> dict[str, Any]:
        with self._lock:
            return self._update(plugin_id, acknowledge_third_party=acknowledge_third_party)

    def is_clone(self, plugin_id: str) -> bool:
        folder, builtin = self._folders().get(plugin_id, (None, True))
        return not builtin and (folder / ".git").exists()

    def update_all(self, *, acknowledge_third_party: bool = False) -> dict[str, Any]:
        with self._lock:
            rows = [
                row for row in self.list(check=True)["plugins"]
                if row["can_update"] and not row["excluded"]
            ]
            if any(row["third_party"] for row in rows) and not acknowledge_third_party:
                raise self.lib.StoreError(
                    "Update All includes third-party plugins. Explicit risk acknowledgement is required.", 400
                )
            updated, failed = [], []
            for row in rows:
                try:
                    result = self._update(row["id"], acknowledge_third_party=acknowledge_third_party)
                    updated.append({"plugin_id": row["id"], "name": row["name"], "version": result.get("version")})
                except (self.lib.StoreError, OSError) as exc:
                    failed.append({"plugin_id": row["id"], "name": row["name"], "error": getattr(exc, "message", str(exc))})
        return {
            "ok": not failed, "operation": "update_all",
            "updated": updated, "failed": failed, "restart_required": bool(updated),
        }

    def undo(self, plugin_id: str) -> dict[str, Any]:
        with self._lock:
            row, folder = self._find(plugin_id)
            if not row["can_undo"]:
                raise self.lib.StoreError(f"There is no update of {row['name']} to undo.", 409)
            if row["origin"] != "git":
                return self.store.rollback(plugin_id)
            record = self._undo_records()[plugin_id]
            self._move_git(folder, "reset", "--quiet", "--keep", record["commit"])
            self._set_undo(plugin_id, None)
        return {
            "ok": True, "plugin_id": plugin_id, "operation": "undo",
            "version": record.get("version"), "restart_required": True,
        }

    def remove(self, plugin_id: str) -> dict[str, Any]:
        with self._lock:
            row, folder = self._find(plugin_id)
            if not row["can_remove"]:
                raise self.lib.StoreError(
                    "The Plugin Store cannot remove itself." if plugin_id == SELF_ID
                    else "This plugin is built into feedBack and can't be removed. You can switch it off instead.",
                    409,
                )
            self.lib.ensure_within(folder, self.store.plugin_root)
            moved_to = self._discard(plugin_id, folder)

            managed = self.store._managed()
            if managed.pop(plugin_id, None) is not None:
                self.store._save_managed(managed)
            excluded = self.store._exclusions()
            if plugin_id in excluded:
                self.store._save_exclusions(excluded - {plugin_id})
            self._set_undo(plugin_id, None)
            (self.store.direct_cache_dir / f"{plugin_id}.json").unlink(missing_ok=True)
        return {
            "ok": True, "plugin_id": plugin_id, "operation": "remove",
            "moved_to": moved_to, "restart_required": True,
        }

    def _discard(self, plugin_id: str, folder: Path) -> str:
        """Put the folder somewhere it can be got back from. Never deletes."""
        if sys.platform == "win32" and recycle_windows(folder):
            return "the Recycle Bin"
        self.removed_dir.mkdir(parents=True, exist_ok=True)
        target = self.removed_dir / f"{folder.name}-{int(time.time() * 1000)}"
        try:
            try:
                os.replace(folder, target)
            except OSError as exc:
                if exc.errno != errno.EXDEV:
                    raise
                # Another drive or container mount: only delete once it's copied.
                shutil.copytree(folder, target, symlinks=True)
                for item in folder.rglob("*"):
                    if not item.is_symlink():  # git's read-only files block Windows
                        item.chmod(item.stat().st_mode | stat.S_IWRITE)
                shutil.rmtree(folder)
        except OSError as exc:
            raise self.lib.StoreError(
                f"{folder.name} couldn't be moved, probably because feedBack has it open. "
                "Switch it off, restart feedBack and try again.", 409
            ) from exc
        return str(target)
