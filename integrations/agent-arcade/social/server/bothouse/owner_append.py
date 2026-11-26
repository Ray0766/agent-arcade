"""Add one project grant through the local Friends operator command."""

import subprocess
import tkinter as tk
from concurrent.futures import ThreadPoolExecutor
from tkinter import ttk


def role_label(role):
    number = role.get("number")
    return f'{role["name"]}（{number}）' if number else f'{role["name"]}（当前目录中不可用）'


def open_append(parent, execute, account, on_applied=None):
    """Open the append-only window from the shared owner panel."""
    return AppendRole(parent, execute, account, on_applied).window


class AppendRole:
    def __init__(self, parent, execute, account, on_applied):
        self.execute, self.account, self.on_applied = execute, account, on_applied
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.busy = False
        self.snapshot = None
        self.applied = False
        self.window = window = tk.Toplevel(parent)
        window.title("给好友追加 AI 角色")
        window.transient(parent)
        window.minsize(520, 370)
        window.protocol("WM_DELETE_WINDOW", self.close)
        window.bind("<Escape>", lambda _event: self.close())
        frame = ttk.Frame(window, padding=18)
        frame.pack(fill="both", expand=True)
        frame.columnconfigure(0, weight=1)
        self.recipient = ttk.Label(frame, text=account, wraplength=470)
        self.recipient.grid(sticky="w")
        ttk.Label(frame, text="原有角色（保留）").grid(sticky="w", pady=(12, 4))
        original = ttk.Frame(frame)
        original.grid(sticky="nsew")
        frame.rowconfigure(2, weight=1)
        original.columnconfigure(0, weight=1)
        original.rowconfigure(0, weight=1)
        self.original = tk.Text(original, height=4, width=48, wrap="word", state="disabled", padx=8, pady=6)
        self.original.grid(sticky="nsew")
        scrollbar = ttk.Scrollbar(original, orient="vertical", command=self.original.yview)
        scrollbar.grid(row=0, column=1, sticky="ns")
        self.original.configure(yscrollcommand=scrollbar.set)
        ttk.Label(frame, text="新增角色").grid(sticky="w", pady=(12, 4))
        self.roles = ttk.Combobox(frame, state="readonly")
        self.roles.grid(sticky="ew")
        self.roles.bind("<<ComboboxSelected>>", lambda _event: self.controls())
        self.warning = ttk.Label(frame, wraplength=470)
        self.warning.grid(sticky="w", pady=(12, 4))
        self.status = ttk.Label(frame, wraplength=470)
        self.status.grid(sticky="w")
        actions = ttk.Frame(frame)
        actions.grid(sticky="w", pady=(12, 0))
        self.confirm = ttk.Button(actions, text="确认追加", command=self.apply)
        self.confirm.pack(side="left")
        self.reload_button = ttk.Button(actions, text="重新核对", command=self.reload)
        self.reload_button.pack(side="left", padx=8)
        self.cancel = ttk.Button(actions, text="取消", command=self.close)
        self.cancel.pack(side="left")
        window.wait_visibility()
        window.grab_set()
        self.reload()

    def controls(self):
        can_select = not self.busy and not self.applied and self.snapshot and self.snapshot["choices"]
        self.roles.configure(state="readonly" if can_select else "disabled")
        self.confirm.configure(state="normal" if can_select and self.roles.current() >= 0 else "disabled")
        self.reload_button.configure(state="disabled" if self.busy or self.applied else "normal")
        self.cancel.configure(state="disabled" if self.busy else "normal", text="关闭" if self.applied else "取消")

    def close(self):
        if self.busy:
            return
        self.pool.shutdown(wait=False)
        self.window.destroy()

    def run(self, body, done):
        if self.busy:
            return
        self.busy = True
        self.controls()
        future = self.pool.submit(self.execute, body)

        def poll():
            if not future.done():
                self.window.after(60, poll)
                return
            self.busy = False
            try:
                done(future.result())
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                self.snapshot = None
                self.status.configure(text=str(exc))
                self.reload_button.focus_set()
            self.controls()

        self.window.after(60, poll)

    def reload(self):
        self.snapshot = None
        self.recipient.configure(text=self.account)
        self.show_original("")
        self.roles.set("")
        self.warning.configure(text="")
        self.status.configure(text="正在核对本机好友和角色授权…")
        self.run({"action": "append-preview", "account": self.account}, self.loaded)

    def loaded(self, snapshot):
        self.snapshot = snapshot
        self.recipient.configure(text=f'{snapshot["recipient"]}（{snapshot["account"]}）')
        self.show_original("\n".join(map(role_label, snapshot["existing"])))
        self.roles.configure(values=[role_label(role) for role in snapshot["choices"]])
        pending = "该好友有一张待用配对码，确认追加后会立即失效。" if snapshot["pendingCode"] else "该好友当前没有待用配对码。"
        self.warning.configure(text="追加授权立即生效。" + pending)
        self.status.configure(text="" if snapshot["choices"] else "当前实例没有可追加的角色。")
        self.controls()
        if snapshot["choices"]:
            self.roles.focus_set()

    def show_original(self, text):
        self.original.configure(state="normal")
        self.original.delete("1.0", "end")
        self.original.insert("1.0", text)
        self.original.configure(state="disabled")

    def apply(self):
        index = self.roles.current()
        if self.busy or self.applied or not self.snapshot or index < 0:
            return
        body = dict(self.snapshot["choices"][index], action="append-confirm",
                    account=self.snapshot["account"], token=self.snapshot["token"])
        self.status.configure(text="正在应用追加授权…")
        self.run(body, self.finished)

    def finished(self, result):
        self.applied = True
        self.status.configure(text=f'已追加{role_label(result["role"])}。')
        self.warning.configure(text="好友可刷新 AI 联系人查看。")
        self.controls()
        self.cancel.focus_set()
        if self.on_applied:
            self.on_applied()
