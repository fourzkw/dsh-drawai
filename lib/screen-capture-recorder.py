#!/usr/bin/env python3
"""Record a visible Windows desktop region while replaying JSON UI actions.

Coordinates are absolute screen pixels. Take a snapshot first, inspect it, then
measure every click against that exact image. FFmpeg records a desktop region,
not an HWND, so a minimized window produces black frames.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from ctypes import wintypes


if sys.platform != "win32":
    raise SystemExit("this recorder only supports Windows")

user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.SetProcessDPIAware()
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
user32.keybd_event.argtypes = (wintypes.BYTE, wintypes.BYTE, wintypes.DWORD, ctypes.c_size_t)
user32.mouse_event.argtypes = (wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_size_t)
user32.VkKeyScanW.argtypes = (wintypes.WCHAR,)
user32.VkKeyScanW.restype = ctypes.c_short
user32.OpenClipboard.argtypes = (wintypes.HWND,)
user32.OpenClipboard.restype = wintypes.BOOL
user32.GetClipboardData.argtypes = (wintypes.UINT,)
user32.GetClipboardData.restype = wintypes.HANDLE
user32.SetClipboardData.argtypes = (wintypes.UINT, wintypes.HANDLE)
user32.SetClipboardData.restype = wintypes.HANDLE
user32.EmptyClipboard.restype = wintypes.BOOL
user32.CloseClipboard.restype = wintypes.BOOL
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.GlobalAlloc.argtypes = (wintypes.UINT, ctypes.c_size_t)
kernel32.GlobalAlloc.restype = wintypes.HANDLE
kernel32.GlobalLock.argtypes = (wintypes.HANDLE,)
kernel32.GlobalLock.restype = ctypes.c_void_p
kernel32.GlobalUnlock.argtypes = (wintypes.HANDLE,)
kernel32.GlobalUnlock.restype = wintypes.BOOL
kernel32.GlobalFree.argtypes = (wintypes.HANDLE,)
kernel32.GlobalFree.restype = wintypes.HANDLE

VK_SHIFT = 0x10
VK_CONTROL = 0x11
VK_MENU = 0x12
KEYEVENTF_KEYUP = 0x0002
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_WHEEL = 0x0800
CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def foreground_title() -> str:
    title = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(user32.GetForegroundWindow(), title, len(title))
    return title.value


def require_foreground(expected: list[str], dialogs: list[str]) -> str:
    current = foreground_title()
    if any(text in current for text in expected):
        return current
    if any(text in current for text in dialogs):
        return current
    raise RuntimeError(
        "refusing synthetic input: foreground window is "
        + repr(current)
        + "; expected one of "
        + repr(expected)
    )


def key_down(vk: int) -> None:
    user32.keybd_event(vk, 0, 0, 0)


def key_up(vk: int) -> None:
    user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)


def tap(vk: int) -> None:
    key_down(vk)
    key_up(vk)


def move(x: int, y: int) -> None:
    if not user32.SetCursorPos(x, y):
        raise ctypes.WinError(ctypes.get_last_error())


def mouse(flag: int) -> None:
    user32.mouse_event(flag, 0, 0, 0, 0)


def click(x: int, y: int, count: int = 1, right: bool = False) -> None:
    move(x, y)
    down = MOUSEEVENTF_RIGHTDOWN if right else MOUSEEVENTF_LEFTDOWN
    up = MOUSEEVENTF_RIGHTUP if right else MOUSEEVENTF_LEFTUP
    for index in range(count):
        if index:
            time.sleep(0.08)
        mouse(down)
        mouse(up)


def with_modifier(modifier: str | None, operation) -> None:
    code = {"shift": VK_SHIFT, "ctrl": VK_CONTROL, "alt": VK_MENU}.get(modifier)
    if code:
        key_down(code)
    try:
        operation()
    finally:
        if code:
            key_up(code)


def drag(x: int, y: int, to_x: int, to_y: int, steps: int, duration_ms: int) -> None:
    steps = max(2, steps)
    move(x, y)
    mouse(MOUSEEVENTF_LEFTDOWN)
    try:
        for index in range(1, steps + 1):
            ratio = index / steps
            move(round(x + (to_x - x) * ratio), round(y + (to_y - y) * ratio))
            time.sleep(max(0.0, duration_ms / 1000) / steps)
    finally:
        mouse(MOUSEEVENTF_LEFTUP)


def type_ascii(value: str) -> None:
    for character in value:
        if character == "\n":
            tap(0x0D)
            continue
        if character == "\t":
            tap(0x09)
            continue
        scan = user32.VkKeyScanW(character)
        if scan == -1:
            raise ValueError("type only supports characters on the current keyboard layout: " + repr(character))
        vk = scan & 0xFF
        shift = bool(scan & 0x0100)
        ctrl = bool(scan & 0x0200)
        alt = bool(scan & 0x0400)
        if ctrl or alt:
            raise ValueError("type refuses characters that require Ctrl or Alt: " + repr(character))
        if shift:
            key_down(VK_SHIFT)
        try:
            tap(vk)
        finally:
            if shift:
                key_up(VK_SHIFT)
        time.sleep(0.02)


def open_clipboard() -> None:
    for _ in range(10):
        if user32.OpenClipboard(None):
            return
        time.sleep(0.05)
    raise ctypes.WinError(ctypes.get_last_error())


def read_clipboard_text() -> str | None:
    open_clipboard()
    try:
        handle = user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return None
        pointer = kernel32.GlobalLock(handle)
        if not pointer:
            return None
        try:
            return ctypes.wstring_at(pointer)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def write_clipboard_text(value: str) -> None:
    data = ctypes.create_unicode_buffer(value)
    size = ctypes.sizeof(data)
    open_clipboard()
    handle = None
    try:
        if not user32.EmptyClipboard():
            raise ctypes.WinError(ctypes.get_last_error())
        handle = kernel32.GlobalAlloc(GMEM_MOVEABLE, size)
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        pointer = kernel32.GlobalLock(handle)
        if not pointer:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            ctypes.memmove(pointer, data, size)
        finally:
            kernel32.GlobalUnlock(handle)
        if not user32.SetClipboardData(CF_UNICODETEXT, handle):
            raise ctypes.WinError(ctypes.get_last_error())
        handle = None
    finally:
        user32.CloseClipboard()
        if handle:
            kernel32.GlobalFree(handle)


def paste_text(value: str, restore: bool = True) -> None:
    previous = None
    if restore:
        try:
            previous = read_clipboard_text()
        except OSError:
            previous = None
    write_clipboard_text(value)
    try:
        with_modifier("ctrl", lambda: tap(0x56))
        time.sleep(0.2)
    finally:
        if previous is not None:
            try:
                write_clipboard_text(previous)
            except OSError:
                pass


def point(action: dict, key_x: str = "x", key_y: str = "y") -> tuple[int, int]:
    try:
        x = int(action[key_x])
        y = int(action[key_y])
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError("action needs integer " + key_x + " and " + key_y) from error
    return x, y


def validate_point(x: int, y: int, args: argparse.Namespace, label: str) -> None:
    if not (args.x <= x < args.x + args.width and args.y <= y < args.y + args.height):
        raise ValueError(
            label
            + " is outside the captured region: "
            + str((x, y))
            + " not inside "
            + str((args.x, args.y, args.width, args.height))
        )


def validate_actions(actions: list[dict], args: argparse.Namespace) -> float:
    estimate = 0.5
    allowed = {"wait", "move", "click", "double", "right", "wheel", "drag", "key", "hotkey", "type", "paste"}
    for index, action in enumerate(actions, 1):
        if not isinstance(action, dict):
            raise ValueError("action " + str(index) + " must be an object")
        kind = action.get("type")
        if kind not in allowed:
            raise ValueError("action " + str(index) + " has unknown type " + repr(kind))
        if kind in {"move", "click", "double", "right", "wheel"}:
            x, y = point(action)
            validate_point(x, y, args, "action " + str(index))
        elif kind == "drag":
            x, y = point(action)
            to_x, to_y = point(action, "toX", "toY")
            validate_point(x, y, args, "action " + str(index) + " start")
            validate_point(to_x, to_y, args, "action " + str(index) + " end")
            estimate += max(0.0, float(action.get("durationMs", 300)) / 1000)
            continue
        elif kind == "wait":
            try:
                ms = int(action["ms"])
            except (KeyError, TypeError, ValueError) as error:
                raise ValueError("wait action needs integer ms") from error
            if ms < 0 or ms > 30000:
                raise ValueError("wait ms must be between 0 and 30000")
            estimate += ms / 1000
            continue
        elif kind == "key":
            try:
                code = int(action["code"])
            except (KeyError, TypeError, ValueError) as error:
                raise ValueError("key action needs integer code") from error
            if code <= 0 or code > 255:
                raise ValueError("key code must be 1..255")
            estimate += 0.08
            continue
        elif kind == "hotkey":
            keys = action.get("keys")
            if not isinstance(keys, list) or not keys or any(not isinstance(code, int) or code <= 0 or code > 255 for code in keys):
                raise ValueError("hotkey action needs keys: [1..255, ...]")
            estimate += 0.08
            continue
        elif kind in {"type", "paste"}:
            if not isinstance(action.get("value"), str):
                raise ValueError(kind + " action needs a string value")
            estimate += len(action["value"]) * 0.04 if kind == "type" else 0.35
            continue
        estimate += {"move": 0.02, "click": 0.08, "double": 0.18, "right": 0.08, "wheel": 0.03}[kind]
    return estimate


def execute(action: dict, args: argparse.Namespace) -> None:
    kind = action["type"]
    if kind == "wait":
        time.sleep(int(action["ms"]) / 1000)
    elif kind == "move":
        move(*point(action))
    elif kind == "click":
        x, y = point(action)
        modifier = "shift" if action.get("shift") else "ctrl" if action.get("ctrl") else None
        with_modifier(modifier, lambda: click(x, y, 1, False))
    elif kind == "double":
        click(*point(action), 2, False)
    elif kind == "right":
        click(*point(action), 1, True)
    elif kind == "wheel":
        x, y = point(action)
        move(x, y)
        user32.mouse_event(MOUSEEVENTF_WHEEL, 0, 0, int(action.get("delta", -480)), 0)
    elif kind == "drag":
        x, y = point(action)
        to_x, to_y = point(action, "toX", "toY")
        drag(x, y, to_x, to_y, int(action.get("steps", 12)), int(action.get("durationMs", 300)))
    elif kind == "key":
        modifier = "shift" if action.get("shift") else "ctrl" if action.get("ctrl") else "alt" if action.get("alt") else None
        with_modifier(modifier, lambda: tap(int(action["code"])))
    elif kind == "hotkey":
        keys = [int(code) for code in action["keys"]]
        try:
            for code in keys:
                key_down(code)
                time.sleep(0.02)
        finally:
            for code in reversed(keys):
                key_up(code)
    elif kind == "type":
        type_ascii(action["value"])
    elif kind == "paste":
        paste_text(action["value"], action.get("restore", True) is not False)
    else:
        raise ValueError("unknown action " + repr(kind))


def ffmpeg_input(args: argparse.Namespace) -> list[str]:
    return [
        args.ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "gdigrab",
        "-framerate",
        str(args.fps),
        "-draw_mouse",
        "1" if args.draw_mouse else "0",
        "-offset_x",
        str(args.x),
        "-offset_y",
        str(args.y),
        "-video_size",
        str(args.width) + "x" + str(args.height),
        "-i",
        "desktop",
    ]


def run_snapshot(args: argparse.Namespace) -> None:
    require_foreground(args.expect_title, args.allow_dialog)
    output = Path(args.snapshot)
    output.parent.mkdir(parents=True, exist_ok=True)
    command = ffmpeg_input(args) + ["-frames:v", "1", "-update", "1", "-y", str(output)]
    result = subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, creationflags=CREATE_NO_WINDOW)
    if result.returncode != 0:
        raise RuntimeError("ffmpeg snapshot failed:\n" + (result.stderr or "").strip()[-2000:])
    print(str(output))


def start_recording(args: argparse.Namespace) -> subprocess.Popen:
    output = Path(args.record)
    output.parent.mkdir(parents=True, exist_ok=True)
    command = ffmpeg_input(args) + [
        "-t",
        str(args.duration),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        args.preset,
        "-crf",
        str(args.crf),
        "-pix_fmt",
        "yuv420p",
        "-y",
        str(output),
    ]
    return subprocess.Popen(
        command,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        creationflags=CREATE_NO_WINDOW,
    )


def stop_recorder(recorder: subprocess.Popen, remaining_seconds: float) -> str:
    try:
        _, stderr = recorder.communicate(timeout=max(0.0, remaining_seconds) + 5)
    except subprocess.TimeoutExpired:
        recorder.kill()
        _, stderr = recorder.communicate()
    if recorder.returncode != 0:
        raise RuntimeError("ffmpeg recording failed:\n" + (stderr or "").strip()[-2000:])
    return stderr or ""


def abort_recorder(recorder: subprocess.Popen) -> None:
    if recorder.poll() is None:
        recorder.terminate()
    try:
        recorder.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        recorder.kill()
        recorder.communicate()


def run_recording(args: argparse.Namespace, actions: list[dict]) -> None:
    text = require_foreground(args.expect_title, args.allow_dialog)
    print("recording foreground window: " + text)
    recorder = start_recording(args)
    started = time.monotonic()
    try:
        time.sleep(0.5)
        for index, action in enumerate(actions, 1):
            require_foreground(args.expect_title, args.allow_dialog)
            if time.monotonic() - started > args.duration - 0.12:
                raise RuntimeError("actions exceed recording duration before action " + str(index))
            execute(action, args)
        remaining_seconds = args.duration - (time.monotonic() - started)
        stop_recorder(recorder, remaining_seconds)
    except BaseException:
        abort_recorder(recorder)
        raise
    print(str(Path(args.record)))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Record a Windows desktop region while replaying JSON UI actions.")
    parser.add_argument("--expect-title", action="append", required=True, help="required foreground title substring; repeatable")
    parser.add_argument("--allow-dialog", action="append", default=[], help="allowed foreground dialog title substring; repeatable")
    parser.add_argument("--x", type=int, required=True, help="capture region left in absolute screen pixels")
    parser.add_argument("--y", type=int, required=True, help="capture region top in absolute screen pixels")
    parser.add_argument("--width", type=int, required=True, help="capture region width")
    parser.add_argument("--height", type=int, required=True, help="capture region height")
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--crf", type=int, default=16)
    parser.add_argument("--preset", default="ultrafast")
    parser.add_argument("--no-cursor", dest="draw_mouse", action="store_false")
    parser.add_argument("--ffmpeg", default=os.environ.get("FFMPEG_BIN", "ffmpeg"))
    parser.add_argument("--snapshot", help="write one PNG of the capture region and exit")
    parser.add_argument("--record", help="write an MP4 of the capture region")
    parser.add_argument("--duration", type=float, help="recording duration in seconds")
    parser.add_argument("--actions", help="JSON list of UI actions")
    parser.add_argument("--dry-run", action="store_true", help="validate the action file without recording")
    args = parser.parse_args()
    if any(not title.strip() for title in args.expect_title + args.allow_dialog):
        parser.error("window title substrings must not be empty")
    if args.width <= 0 or args.height <= 0:
        parser.error("--width and --height must be positive")
    if args.fps <= 0 or args.crf < 0:
        parser.error("--fps must be positive and --crf cannot be negative")
    if args.snapshot is None and args.record is None and not args.dry_run:
        parser.error("choose --snapshot, --record, or --dry-run")
    if args.snapshot is not None and args.record is not None:
        parser.error("--snapshot and --record are mutually exclusive")
    if args.record is not None and (args.duration is None or args.duration <= 0):
        parser.error("--record requires a positive --duration")
    return args


def main() -> None:
    args = parse_args()
    actions = []
    if args.actions:
        with open(args.actions, "r", encoding="utf-8") as stream:
            actions = json.load(stream)
        if not isinstance(actions, list):
            raise SystemExit("action file must contain a JSON list")
    estimate = validate_actions(actions, args)
    if args.dry_run:
        print(json.dumps({"actions": len(actions), "estimatedSeconds": round(estimate, 3)}, ensure_ascii=False))
        return
    if args.snapshot is not None:
        if actions:
            raise SystemExit("--actions only apply to --record")
        run_snapshot(args)
        return
    if args.duration is not None and estimate > args.duration:
        raise SystemExit(
            "actions need about "
            + str(round(estimate, 2))
            + "s but --duration is "
            + str(args.duration)
            + "s"
        )
    run_recording(args, actions)


if __name__ == "__main__":
    main()
