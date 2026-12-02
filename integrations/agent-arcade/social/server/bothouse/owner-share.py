"""Private desktop tool for the operator of the local Friends service."""
import json
import os
import runpy
import subprocess
import tkinter as tk
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tkinter import messagebox, ttk


def command(body):
    proc = subprocess.run([os.environ.get("SOCIAL_OPERATOR_NODE", "node"), str(Path(__file__).with_name("pair.cjs")), "owner-panel-action"],
                          input=json.dumps(body), text=True, encoding="utf-8", capture_output=True,
                          timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if proc.returncode:
        raise ValueError(proc.stderr.strip().splitlines()[-1] if proc.stderr.strip() else "无法核对本机服务。")
    return json.loads(proc.stdout)


class Panel:
    def __init__(self, root, execute=command):
        self.root, self.execute = root, execute
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.data = None
        self.busy = False
        root.title("向好友分享 AI 角色")
        root.minsize(500, 350)
        frame = ttk.Frame(root, padding=20)
        frame.pack(fill="both", expand=True)
        frame.columnconfigure(0, weight=1)
        self.account, self.role, self.status, self.code = [tk.StringVar() for _ in range(4)]
        ttk.Label(frame, text="对方的完整好友号").grid(row=0, column=0, sticky="w")
        self.entry = ttk.Entry(frame, textvariable=self.account)
        self.entry.grid(row=1, column=0, sticky="ew", pady=6)
        self.search = ttk.Button(frame, text="核对好友与角色", command=self.lookup)
        self.search.grid(row=1, column=1, padx=(8, 0))
        ttk.Label(frame, text="要分享的角色").grid(row=2, column=0, sticky="w", pady=(12, 0))
        self.roles = ttk.Combobox(frame, state="readonly", textvariable=self.role)
        self.roles.grid(row=3, column=0, columnspan=2, sticky="ew", pady=6)
        self.roles.bind("<<ComboboxSelected>>", self.selected)
        ttk.Label(frame, textvariable=self.status, wraplength=450).grid(row=4, column=0, columnspan=2, sticky="w", pady=8)
        actions = ttk.Frame(frame)
        actions.grid(row=5, column=0, columnspan=2, sticky="w")
        self.issue = ttk.Button(actions, text="生成一次性配对码", command=lambda: self.confirm("issue"))
        self.issue.pack(side="left")
        self.withdraw = ttk.Button(actions, text="撤回配对授权", command=self.withdraw_current)
        self.withdraw.pack(side="left", padx=8)
        self.append = ttk.Button(actions, text="追加角色", command=self.append_role)
        ttk.Entry(frame, textvariable=self.code, state="readonly").grid(row=6, column=0, sticky="ew", pady=12)
        self.copy = ttk.Button(frame, text="复制配对码", command=self.copy_code)
        self.copy.grid(row=6, column=1, padx=(8, 0))
        self.account.trace_add("write", self.reset)
        self.reset()
        self.entry.focus()

    def reset(self, *_):
        self.data = None
        self.role.set("")
        self.roles.configure(values=[])
        self.status.set("输入已注册的好友号，核对后选择一个角色。")
        self.code.set("")
        self.controls()

    def controls(self):
        selected = self.data and self.roles.current() >= 0 and not self.busy
        self.search.configure(state="disabled" if self.busy else "normal")
        self.entry.configure(state="disabled" if self.busy else "normal")
        self.roles.configure(state="disabled" if self.busy else "readonly")
        has_code = bool(self.code.get())
        self.issue.configure(state="normal" if selected and not self.data["paired"] and not has_code else "disabled")
        self.withdraw.configure(text="撤回本次码" if has_code else "撤回配对授权",
                                state="normal" if selected and (has_code or self.data["paired"]) else "disabled")
        self.copy.configure(state="normal" if has_code and not self.busy else "disabled")
        if self.data and self.data["paired"]:
            self.append.pack(side="left")
            self.append.configure(state="disabled" if self.busy else "normal")
        else:
            self.append.pack_forget()

    def append_role(self):
        if self.busy or not self.data or not self.data["paired"]:
            return
        open_append = runpy.run_path(str(Path(__file__).with_name("owner_append.py")))["open_append"]
        open_append(self.root, self.execute, self.data["account"], on_applied=self.lookup)

    def copy_code(self):
        code = self.code.get()
        if code and not self.busy:
            self.root.clipboard_clear()
            self.root.clipboard_append(code)
            self.status.set("已复制。请切回原私聊，粘贴后亲自发送。")

    def withdraw_current(self):
        self.confirm("withdraw-code" if self.code.get() else "withdraw-role")

    def selected(self, _):
        self.code.set("")
        if self.data and not self.data["paired"]:
            self.status.set("收件人：" + self.data["recipient"] + "（" + self.data["account"] + "）")
        self.controls()

    def run(self, body, done):
        if self.busy:
            return
        self.busy = True
        self.controls()
        future = self.pool.submit(self.execute, body)

        def poll():
            if not future.done():
                self.root.after(60, poll)
                return
            self.busy = False
            try:
                done(future.result())
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                self.reset()
                self.status.set(str(exc))
            self.controls()
        self.root.after(60, poll)

    def lookup(self):
        self.reset()
        def loaded(data):
            self.data = data
            self.roles.configure(values=[r["name"] + "  ·  " + r["number"] for r in data["roles"]])
            self.status.set(data["recipient"] + "（" + data["account"] + "）" +
                            (" 已有配对，可核对是否能追加角色。" if data["paired"] else
                             "  请选择要授权的角色。" if data["roles"] else "  当前实例没有可签码的角色。"))
        self.run({"action": "list", "account": self.account.get().strip()}, loaded)

    def confirm(self, action):
        index = self.roles.current()
        if self.busy or not self.data or index < 0:
            return
        role = self.data["roles"][index]
        body = {key: self.data[key] for key in ("account", "instance", "recipient")}
        body.update(role, action=action)
        if action == "withdraw-code":
            body["code"] = self.code.get()
        title = {"issue": "确认生成配对码", "withdraw-code": "确认撤回本次配对码",
                 "withdraw-role": "确认撤回角色授权"}[action]
        detail = f'好友：{body["recipient"]}（{body["account"]}）\n角色：{body["name"]}\n{body["number"]}'
        if not messagebox.askokcancel(title, detail, parent=self.root, default="cancel"):
            return
        def finished(result):
            if action == "issue":
                self.code.set(result["code"])
                self.status.set("配对码已生成，5 分钟内可用一次。请复制后自行交给 " + body["account"] + "。")
            else:
                self.reset()
                self.status.set("已撤回配对码。" if result["withdrawn"] == "code" else "已撤回此角色的本机配对授权。")
        self.run(body, finished)


if __name__ == "__main__":
    root = tk.Tk()
    Panel(root)
    root.mainloop()
