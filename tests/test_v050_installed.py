import importlib.util
import json
import logging
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _load(name):
    spec = importlib.util.spec_from_file_location(f"plugin_store_v050_{name}", ROOT / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


storelib = _load("storelib")
installed = _load("installed")

needs_git = pytest.mark.skipif(shutil.which("git") is None, reason="git is not installed")


def _git(folder, *args):
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", *args],
        cwd=folder, check=True, capture_output=True, text=True,
    ).stdout.strip()


def _write(folder, plugin_id, version="1.0.0", **extra):
    folder.mkdir(parents=True, exist_ok=True)
    manifest = {"id": plugin_id, "name": plugin_id.title(), "version": version, **extra}
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")


def _manager(tmp_path, monkeypatch, builtin=False, host="0.3.0"):
    monkeypatch.setenv("FEEDBACK_PLUGINS_DIR", str(tmp_path / "plugins"))
    monkeypatch.setenv("FEEDBACK_HOST_VERSION", host)
    # Never use the real Recycle Bin from a test.
    monkeypatch.setattr(installed, "recycle_windows", lambda path: False)
    store = storelib.PluginStore(
        config_dir=tmp_path / "config", plugin_dir=ROOT, log=logging.getLogger("test"),
        builtin_root=tmp_path / "builtin" if builtin else None,
    )
    monkeypatch.setattr(store, "catalog", lambda force_refresh=False: {"stores": []})
    return installed.InstalledPlugins(store, storelib)


def _publish(origin, version, **extra):
    _write(origin, "demo", version, **extra)
    _git(origin, "add", "-A")
    _git(origin, "commit", "-q", "-m", version)


def _clone(tmp_path, folder="feedBack-plugin-demo"):
    """An upstream repository, and a clone of it in the plugins folder."""
    origin = tmp_path / "origin"
    origin.mkdir()
    _git(origin, "init", "-q", "-b", "main")
    _git(origin, "config", "core.autocrlf", "false")
    (origin / "code.js").write_text("one\n", encoding="utf-8")
    _publish(origin, "1.0.0")
    clone = tmp_path / "plugins" / folder
    clone.parent.mkdir(exist_ok=True)
    _git(tmp_path, "clone", "-q", str(origin), str(clone))
    return origin, clone


def _demo(manager, check=True):
    return next(row for row in manager.list(check=check)["plugins"] if row["id"] == "demo")


@needs_git
def test_clone_updates_and_the_update_can_be_undone(tmp_path, monkeypatch):
    origin, clone = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    assert _demo(manager)["state"] == "current"

    _publish(origin, "1.1.0")
    assert _demo(manager, check=False)["state"] == "current"  # only a check goes online
    row = _demo(manager)
    assert (row["state"], row["version"], row["new_version"]) == ("update", "1.0.0", "1.1.0")

    manager.update("demo", acknowledge_third_party=True)
    row = _demo(manager)
    assert (row["state"], row["version"]) == ("current", "1.1.0")
    assert (row["can_undo"], row["undo_version"]) == (True, "1.0.0")

    manager.undo("demo")
    row = _demo(manager)
    assert (row["state"], row["version"], row["can_undo"]) == ("update", "1.0.0", False)


@needs_git
@pytest.mark.parametrize("change", ["commit", "edit", "staged"])
def test_own_changes_are_flagged_and_never_updated(tmp_path, monkeypatch, change):
    origin, clone = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    (clone / "code.js").write_text("mine\n", encoding="utf-8")
    if change != "edit":
        _git(clone, "add", "-A")
    if change == "commit":
        _git(clone, "commit", "-q", "-m", "mine")
    _publish(origin, "1.1.0")

    row = _demo(manager)
    assert row["state"] == "local_changes"
    assert row["can_update"] is False
    with pytest.raises(storelib.StoreError) as error:
        manager.update("demo", acknowledge_third_party=True)
    assert error.value.status_code == 409
    assert manager.update_all()["updated"] == []
    assert (clone / "code.js").read_text(encoding="utf-8") == "mine\n"


@needs_git
def test_own_changes_block_undo(tmp_path, monkeypatch):
    origin, clone = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    _publish(origin, "1.1.0")
    manager.update("demo", acknowledge_third_party=True)
    (clone / "code.js").write_text("mine\n", encoding="utf-8")
    with pytest.raises(storelib.StoreError):
        manager.undo("demo")
    assert (clone / "code.js").read_text(encoding="utf-8") == "mine\n"


@needs_git
def test_untracked_file_is_not_overwritten(tmp_path, monkeypatch):
    origin, clone = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    (clone / "notes.txt").write_text("mine", encoding="utf-8")
    (origin / "notes.txt").write_text("theirs", encoding="utf-8")
    _publish(origin, "1.1.0")
    with pytest.raises(storelib.StoreError):
        manager.update("demo", acknowledge_third_party=True)
    assert (clone / "notes.txt").read_text(encoding="utf-8") == "mine"
    assert _demo(manager)["version"] == "1.0.0"


@needs_git
def test_committed_bytecode_is_not_mistaken_for_own_changes(tmp_path, monkeypatch):
    origin, clone = _clone(tmp_path)
    (origin / "__pycache__").mkdir()
    (origin / "__pycache__" / "routes.cpython-312.pyc").write_bytes(b"\0one")
    _publish(origin, "1.0.1")
    _git(clone, "pull", "-q")
    (clone / "__pycache__" / "routes.cpython-312.pyc").write_bytes(b"\0rewritten")
    (origin / "__pycache__" / "routes.cpython-312.pyc").write_bytes(b"\0two")
    _publish(origin, "1.1.0")

    manager = _manager(tmp_path, monkeypatch)
    assert _demo(manager)["state"] == "update"
    manager.update("demo", acknowledge_third_party=True)
    assert _demo(manager)["version"] == "1.1.0"


@needs_git
@pytest.mark.parametrize("extra, word", [({"minHost": "9.0.0"}, "9.0.0"), ({"id": "other"}, "different")])
def test_unusable_new_version_is_blocked(tmp_path, monkeypatch, extra, word):
    origin, clone = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    manifest = {"id": "demo", "name": "Demo", "version": "2.0.0", **extra}
    (origin / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    _git(origin, "commit", "-aqm", "2")
    row = _demo(manager)
    assert row["state"] == "blocked" and word in row["reason"]
    with pytest.raises(storelib.StoreError):
        manager.update("demo", acknowledge_third_party=True)


@needs_git
def test_third_party_update_needs_acknowledgement(tmp_path, monkeypatch):
    origin, _clone_dir = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    _publish(origin, "1.1.0")
    for attempt in (lambda: manager.update("demo"), manager.update_all):
        with pytest.raises(storelib.StoreError) as error:
            attempt()
        assert error.value.status_code == 400
    assert _demo(manager)["version"] == "1.0.0"


@needs_git
def test_update_all_skips_excluded_plugins(tmp_path, monkeypatch):
    origin, _clone_dir = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    _publish(origin, "1.1.0")
    manager.store.set_excluded("demo", True)
    assert manager.update_all()["updated"] == []
    manager.store.set_excluded("demo", False)
    assert [item["plugin_id"] for item in manager.update_all(acknowledge_third_party=True)["updated"]] == ["demo"]


@needs_git
def test_catalog_never_replaces_or_deletes_a_clone_named_after_its_id(tmp_path, monkeypatch):
    _origin, clone = _clone(tmp_path, folder="demo")
    store = _manager(tmp_path, monkeypatch).store
    entry = {"id": "demo", "version": "9.0.0", "repository": "https://github.com/got-feedBack/demo", "ref": "main"}
    monkeypatch.setattr(store, "_entry", lambda *args: (entry, {}, False))
    assert store._locate_installed("demo")[1] == "manual"
    with pytest.raises(storelib.StoreError):
        store.install("demo", replace=True)
    with pytest.raises(storelib.StoreError):
        store.remove("demo")
    assert (clone / ".git").exists()


@needs_git
def test_unreachable_source_is_reported(tmp_path, monkeypatch):
    origin, _clone_dir = _clone(tmp_path)
    manager = _manager(tmp_path, monkeypatch)
    origin.rename(tmp_path / "gone")
    row = _demo(manager)
    assert row["state"] == "error" and row["reason"].startswith("Git:")
    # Listing again without going online must not turn that into "up to date".
    assert _demo(manager, check=False)["state"] == "error"


def test_hand_copied_plugin_is_listed_and_removed_without_deleting(tmp_path, monkeypatch):
    _write(tmp_path / "plugins" / "copied", "demo")
    manager = _manager(tmp_path, monkeypatch)
    row = _demo(manager)
    assert (row["origin"], row["state"], row["can_remove"]) == ("manual", "no_source", True)
    kept = Path(manager.remove("demo")["moved_to"])
    assert (kept / "plugin.json").is_file()
    assert not (tmp_path / "plugins" / "copied").exists()
    assert manager.list()["plugins"] == []


def test_removal_to_another_drive_keeps_a_full_copy(tmp_path, monkeypatch):
    plugin = tmp_path / "plugins" / "copied"
    _write(plugin, "demo")
    (plugin / "pack").write_text("git", encoding="utf-8")
    (plugin / "pack").chmod(0o444)
    manager = _manager(tmp_path, monkeypatch)

    real_replace = installed.os.replace

    def other_drive(source, target):
        if Path(source) == plugin:
            raise OSError(installed.errno.EXDEV, "cross-device link")
        real_replace(source, target)

    monkeypatch.setattr(installed.os, "replace", other_drive)
    kept = Path(manager.remove("demo")["moved_to"])
    assert (kept / "pack").read_text(encoding="utf-8") == "git"
    assert not plugin.exists()


def test_builtin_plugin_cannot_be_removed(tmp_path, monkeypatch):
    _write(tmp_path / "builtin" / "demo", "demo", bundled=True)
    _write(tmp_path / "plugins" / "copy", "demo", "9.0.0")
    manager = _manager(tmp_path, monkeypatch, builtin=True)
    row = _demo(manager)
    # The host always loads a locked built-in copy, so that is the one listed.
    assert (row["origin"], row["version"], row["can_remove"]) == ("builtin", "1.0.0", False)
    with pytest.raises(storelib.StoreError):
        manager.remove("demo")
    assert (tmp_path / "builtin" / "demo").is_dir()


def test_store_cannot_remove_itself(tmp_path, monkeypatch):
    _write(tmp_path / "plugins" / "store", "plugin_store")
    with pytest.raises(storelib.StoreError):
        _manager(tmp_path, monkeypatch).remove("plugin_store")


def test_unreadable_manifest_does_not_break_the_list(tmp_path, monkeypatch):
    _write(tmp_path / "plugins" / "good", "demo")
    bad = tmp_path / "plugins" / "bad"
    bad.mkdir()
    (bad / "plugin.json").write_text("{", encoding="utf-8")
    assert _demo(_manager(tmp_path, monkeypatch))["id"] == "demo"


def test_remote_links_never_show_credentials():
    assert installed.web_url("https://user:token@github.com/a/b.git") == "https://github.com/a/b"
    assert installed.web_url("git@github.com:a/b.git") == "https://github.com/a/b"
    assert installed.web_url("C:/somewhere/local") is None


def test_status_parser_reads_paths_with_spaces_and_renames():
    info = installed.parse_status(
        "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -3\n"
        "1 .M N... 100644 100644 100644 h1 h2 my file.js\n"
        "2 R. N... 100644 100644 100644 h1 h2 R100 new.js\told.js\n"
        "1 .M N... 100644 100644 100644 h1 h2 __pycache__/x.pyc\n"
    )
    assert (info["ahead"], info["behind"]) == (2, 3)
    assert info["changed"] == ["my file.js", "new.js"]
    assert info["bytecode"] == ["__pycache__/x.pyc"]
